import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { scrapeCompetitorStore } from "../modules/scraper.js";
import {
  generateShopifySettings,
  generateProductCopy,
} from "../modules/ai.js";
import {
  pullSettingsFromShopify,
  pushSettingsToShopify,
  createProduct,
  enforceLocaleCTAs,
} from "../modules/shopify.js";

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
      "Starting 6-step pipeline",
    );

    // ── Step 1: Scrape competitor store ──────────────────────────────────────
    let scrapedData;
    try {
      req.log.info({ competitorUrl }, "Step 1/6: Scraping competitor store");
      scrapedData = await scrapeCompetitorStore(competitorUrl);
      req.log.info(
        { storeName: scrapedData.storeName, colors: scrapedData.colors },
        "Step 1 complete",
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

    // ── Step 2: Pull settings + Generate product copy (parallel) ─────────────
    req.log.info(
      "Step 2/6: Pulling theme settings + generating product copy (parallel)",
    );
    let pullResult;
    let productCopy;
    try {
      [pullResult, productCopy] = await Promise.all([
        pullSettingsFromShopify(targetShopifyUrl, themeId),
        generateProductCopy(scrapedData),
      ]);
      req.log.info(
        {
          schemaByteLength: pullResult.settingsJson.length,
          productTitle: productCopy.title,
          productPrice: productCopy.price,
        },
        "Step 2 complete",
      );
    } catch (err) {
      req.log.error({ err }, "Step 2 failed (pull + product copy)");
      res.status(502).json({
        error: "Failed during theme pull or product copy generation",
        details: err instanceof Error ? err.message : String(err),
        step: "pull_and_copy",
      });
      return;
    }

    // ── Step 3: AI rewrite theme settings (schema-locked) ────────────────────
    let modifiedSettings;
    try {
      req.log.info(
        "Step 3/6: Rewriting theme settings with Gemini (schema-locked)",
      );
      modifiedSettings = await generateShopifySettings(
        scrapedData,
        pullResult.settingsJson,
      );
      req.log.info("Step 3 complete");
    } catch (err) {
      req.log.error({ err }, "AI settings rewrite failed");
      res.status(502).json({
        error: "Failed to generate modified settings with Gemini AI",
        details: err instanceof Error ? err.message : String(err),
        step: "ai_settings",
        scrapedData,
      });
      return;
    }

    // ── Steps 4, 5, 6: Push settings + Create product + Enforce locale CTAs ──
    // All three are independent writes — run in parallel.
    req.log.info(
      "Steps 4-6/6: Pushing settings, creating product, enforcing locale CTAs (parallel)",
    );
    let pushResult;
    let createdProduct;
    let localeResult;
    try {
      [pushResult, createdProduct, localeResult] = await Promise.all([
        pushSettingsToShopify(targetShopifyUrl, themeId, modifiedSettings),
        createProduct(targetShopifyUrl, productCopy),
        enforceLocaleCTAs(targetShopifyUrl, themeId),
      ]);
      req.log.info(
        {
          themeId,
          productId: createdProduct.id,
          productUrl: createdProduct.storefrontUrl,
        },
        "Steps 4-6 complete — pipeline done",
      );
    } catch (err) {
      req.log.error({ err }, "Final parallel steps failed");
      res.status(502).json({
        error:
          "Failed during settings push, product creation, or locale enforcement",
        details: err instanceof Error ? err.message : String(err),
        step: "push_create_locale",
        modifiedSettings,
        productCopy,
      });
      return;
    }

    res.status(200).json({
      success: true,
      message:
        "Pipeline complete: theme updated, product created, CTAs enforced",
      pipeline: {
        step1_scrape: {
          storeName: scrapedData.storeName,
          colors: scrapedData.colors,
        },
        step2_pull_and_copy: {
          schemaByteLength: pullResult.settingsJson.length,
          themeId: pullResult.themeId,
          productCopyTitle: productCopy.title,
          productCopyPrice: productCopy.price,
        },
        step3_ai_settings: {
          topLevelKeys: Object.keys(modifiedSettings),
        },
        step4_push_settings: {
          success: pushResult.success,
          themeId: pushResult.themeId,
        },
        step5_create_product: {
          id: createdProduct.id,
          title: createdProduct.title,
          handle: createdProduct.handle,
          adminUrl: createdProduct.adminUrl,
          storefrontUrl: createdProduct.storefrontUrl,
        },
        step6_locale_ctas: {
          success: localeResult.success,
          enforced: {
            "products.product.add_to_cart": "instant Donwload pdf",
            "products.product.buy_it_now": "instant Donwload pdf",
          },
        },
      },
      modifiedSettings,
      productCopy,
    });
  },
);

export default router;
