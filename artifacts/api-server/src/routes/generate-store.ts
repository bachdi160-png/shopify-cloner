import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { scrapeCompetitorStore } from "../modules/scraper.js";
import { generateShopifySettings } from "../modules/ai.js";
import { pushSettingsToShopify } from "../modules/shopify.js";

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

    req.log.info({ competitorUrl, targetShopifyUrl, themeId }, "Starting store generation pipeline");

    let scrapedData;
    try {
      req.log.info({ competitorUrl }, "Step 1/3: Scraping competitor store");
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

    let generatedSettings;
    try {
      req.log.info("Step 2/3: Generating premium copy with Gemini AI");
      generatedSettings = await generateShopifySettings(scrapedData);
      req.log.info("AI generation complete");
    } catch (err) {
      req.log.error({ err }, "AI generation failed");
      res.status(502).json({
        error: "Failed to generate settings with Gemini AI",
        details: err instanceof Error ? err.message : String(err),
        step: "ai",
        scrapedData,
      });
      return;
    }

    let pushResult;
    try {
      req.log.info(
        { targetShopifyUrl, themeId },
        "Step 3/3: Pushing settings to Shopify theme via CLI",
      );
      pushResult = await pushSettingsToShopify({
        storeUrl: targetShopifyUrl,
        themeId,
        settings: generatedSettings,
      });
      req.log.info({ themeId }, "Theme push complete");
    } catch (err) {
      req.log.error({ err }, "Shopify theme push failed");
      res.status(502).json({
        error: "Failed to push theme to Shopify via CLI",
        details: err instanceof Error ? err.message : String(err),
        step: "shopify",
        generatedSettings,
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Store generation pipeline completed successfully",
      scrapedData,
      generatedSettings,
      pushResult,
    });
  },
);

export default router;
