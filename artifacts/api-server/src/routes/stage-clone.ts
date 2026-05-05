import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { scrapeCompetitorStore } from "../modules/scraper.js";
import {
  generateShopifySettings,
  generateProductCopy,
} from "../modules/ai.js";
import { pullSettingsFromShopify } from "../modules/shopify.js";

const router: IRouter = Router();

const StageCloneBody = z.object({
  competitorUrl: z.string().url("competitorUrl must be a valid URL"),
  targetShopifyUrl: z
    .string()
    .min(1, "targetShopifyUrl is required")
    .describe("e.g. mystore.myshopify.com"),
  themeId: z.string().min(1, "themeId is required"),
});

/**
 * POST /api/stage-clone
 *
 * Runs deep scraping + AI generation only.
 * Does NOT touch the Shopify Admin API.
 * Returns a staged payload (including scraped images) for the user to review and approve.
 */
router.post(
  "/stage-clone",
  async (req: Request, res: Response): Promise<void> => {
    const parsed = StageCloneBody.safeParse(req.body);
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
      "Stage-clone: starting deep scrape + AI pipeline (no Shopify writes)",
    );

    // ── Step 1: Deep scrape competitor store ─────────────────────────────────
    let scrapedData;
    try {
      req.log.info({ competitorUrl }, "Stage 1/3: Deep-scraping competitor store (images + full HTML)");
      scrapedData = await scrapeCompetitorStore(competitorUrl);
      req.log.info(
        {
          storeName: scrapedData.storeName,
          imageCount: scrapedData.images.length,
          sectionsCount: scrapedData.copy.allSections.length,
          hasFullBodyHtml: scrapedData.copy.fullBodyHtml.length > 0,
        },
        "Stage 1 complete",
      );
    } catch (err) {
      req.log.error({ err }, "Scraping failed");
      res.status(502).json({
        error: "Failed to scrape competitor store",
        details: err instanceof Error ? err.message : String(err),
        step: "scrape",
      });
      return;
    }

    // ── Step 2: Pull settings + Generate product copy (parallel) ─────────────
    let pullResult;
    let productCopy;
    try {
      req.log.info(
        "Stage 2/3: Pulling theme settings + generating product copy (parallel)",
      );
      [pullResult, productCopy] = await Promise.all([
        pullSettingsFromShopify(targetShopifyUrl, themeId),
        generateProductCopy(scrapedData),
      ]);
      req.log.info(
        {
          schemaByteLength: pullResult.settingsJson.length,
          productTitle: productCopy.title,
        },
        "Stage 2 complete",
      );
    } catch (err) {
      req.log.error({ err }, "Stage 2 failed");
      res.status(502).json({
        error: "Failed during theme pull or product copy generation",
        details: err instanceof Error ? err.message : String(err),
        step: "pull_and_copy",
      });
      return;
    }

    // ── Step 3: AI rewrite theme settings ────────────────────────────────────
    let modifiedSettings;
    try {
      req.log.info(
        "Stage 3/3: Rewriting theme settings with Gemini (schema-locked)",
      );
      modifiedSettings = await generateShopifySettings(
        scrapedData,
        pullResult.settingsJson,
      );
      req.log.info("Stage 3 complete — staged payload ready for review");
    } catch (err) {
      req.log.error({ err }, "AI settings rewrite failed");
      res.status(502).json({
        error: "Failed to generate modified settings with Gemini AI",
        details: err instanceof Error ? err.message : String(err),
        step: "ai_settings",
      });
      return;
    }

    res.status(200).json({
      success: true,
      message: "Staged — review and approve before pushing to Shopify",
      staged: {
        competitorUrl,
        targetShopifyUrl,
        themeId,
        scrapedData,
        productCopy,
        modifiedSettings,
        imageUrls: scrapedData.images,
        localeCTAs: {
          "products.product.add_to_cart": "instant Donwload pdf",
          "products.product.buy_it_now": "instant Donwload pdf",
        },
      },
    });
  },
);

export default router;
