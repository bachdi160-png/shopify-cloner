import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { scrapeCompetitorStore } from "../modules/scraper.js";
import { generateShopifySettings } from "../modules/ai.js";
import { pullSettingsFromShopify, pushSettingsToShopify } from "../modules/shopify.js";

const router: IRouter = Router();

const GenerateStoreBody = z.object({
  competitorUrl: z.string().url("competitorUrl must be a valid URL"),
  targetShopifyUrl: z
    .string()
    .min(1, "targetShopifyUrl is required")
    .describe("e.g. mystore.myshopify.com"),
  themeId: z.string().min(1, "themeId is required"),
});

router.post(
  "/generate-store",
  async (req: Request, res: Response): Promise<void> => {
    const parsed = GenerateStoreBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid request body",
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const { competitorUrl, targetShopifyUrl, themeId } = parsed.data;

    req.log.info(
      { competitorUrl, targetShopifyUrl, themeId },
      "Starting Pull→Modify→Push pipeline",
    );

    // ── Step 1: Scrape competitor store ──────────────────────────────────────
    let scrapedData;
    try {
      req.log.info({ competitorUrl }, "Step 1/4: Scraping competitor store");
      scrapedData = await scrapeCompetitorStore(competitorUrl);
      req.log.info(
        { storeName: scrapedData.storeName, colors: scrapedData.colors },
        "Scraping complete",
      );
    } catch (err) {
      req.log.error({ err, competitorUrl }, "Scraping failed");
      res.status(502).json({
        error: "Failed to scrape competitor store",
        details: err instanceof Error ? err.message : String(err),
        step: "scrape",
      });
      return;
    }

    // ── Step 2: Pull existing settings_data.json from target theme ───────────
    let pullResult;
    try {
      req.log.info(
        { targetShopifyUrl, themeId },
        "Step 2/4: Pulling existing settings_data.json from Shopify theme",
      );
      pullResult = await pullSettingsFromShopify(targetShopifyUrl, themeId);
      req.log.info(
        { byteLength: pullResult.settingsJson.length },
        "Pull complete — live schema acquired",
      );
    } catch (err) {
      req.log.error({ err }, "Theme pull failed");
      res.status(502).json({
        error: "Failed to pull settings_data.json from Shopify theme",
        details: err instanceof Error ? err.message : String(err),
        step: "pull",
      });
      return;
    }

    // ── Step 3: AI rewrite — schema preserved, only text+colors changed ──────
    let modifiedSettings;
    try {
      req.log.info(
        "Step 3/4: Rewriting copy and colors with Gemini AI (schema-locked)",
      );
      modifiedSettings = await generateShopifySettings(
        scrapedData,
        pullResult.settingsJson,
      );
      req.log.info("AI rewrite complete");
    } catch (err) {
      req.log.error({ err }, "AI generation failed");
      res.status(502).json({
        error: "Failed to generate modified settings with Gemini AI",
        details: err instanceof Error ? err.message : String(err),
        step: "ai",
        scrapedData,
        pulledSettings: pullResult.settings,
      });
      return;
    }

    // ── Step 4: Push modified settings back to Shopify ───────────────────────
    let pushResult;
    try {
      req.log.info(
        { targetShopifyUrl, themeId },
        "Step 4/4: Pushing modified settings_data.json back to Shopify",
      );
      pushResult = await pushSettingsToShopify(
        targetShopifyUrl,
        themeId,
        modifiedSettings,
      );
      req.log.info({ themeId }, "Push complete — theme updated");
    } catch (err) {
      req.log.error({ err }, "Shopify theme push failed");
      res.status(502).json({
        error: "Failed to push modified settings to Shopify",
        details: err instanceof Error ? err.message : String(err),
        step: "push",
        modifiedSettings,
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Pull→Modify→Push pipeline completed successfully",
      pipeline: {
        step1_scrape: {
          storeName: scrapedData.storeName,
          colors: scrapedData.colors,
        },
        step2_pull: {
          schemaByteLength: pullResult.settingsJson.length,
          themeId: pullResult.themeId,
        },
        step3_ai: {
          topLevelKeys: Object.keys(modifiedSettings),
        },
        step4_push: pushResult,
      },
      modifiedSettings,
    });
  },
);

export default router;
