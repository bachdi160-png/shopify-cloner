import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { scrapeCompetitorStore } from "../modules/scraper.js";
import {
  generateShopifySettings,
  generateProductCopy,
  generateCSSOverrides,
  type BrandingData,
} from "../modules/ai.js";
import { pullSettingsFromShopify, pullBaseCss, patchAnnouncementBarText } from "../modules/shopify.js";

const router: IRouter = Router();

const StageCloneBody = z.object({
  competitorUrl: z.string().url("competitorUrl must be a valid URL"),
  targetShopifyUrl: z.string().min(1, "targetShopifyUrl is required"),
  themeId: z.string().min(1, "themeId is required"),
});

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
      "Stage-clone: starting full deep-clone pipeline",
    );

    // ── Step 1: Deep scrape ───────────────────────────────────────────────────
    let scrapedData;
    try {
      req.log.info({ competitorUrl }, "Stage 1/4: Deep-scraping (images + animations + sections + CSS)");
      scrapedData = await scrapeCompetitorStore(competitorUrl);
      req.log.info(
        {
          storeName: scrapedData.storeName,
          imageCount: scrapedData.images.length,
          sectionsCount: scrapedData.copy.allSections.length,
          animationCount: scrapedData.animationClasses.length,
          bundleItemCount: scrapedData.copy.bundleItems.length,
          hasFullBodyHtml: scrapedData.copy.fullBodyHtml.length > 0,
          hasAnnouncementBar: !!scrapedData.copy.announcementBar,
          hasCrossSell: !!scrapedData.copy.crossSellHtml,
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

    // ── Step 2: Pull settings + base CSS + generate product copy (parallel) ──
    let pullResult;
    let productCopy;
    let baseCss = "";
    try {
      req.log.info("Stage 2/4: Pulling theme settings + base CSS + generating product copy");
      [pullResult, productCopy, baseCss] = await Promise.all([
        pullSettingsFromShopify(targetShopifyUrl, themeId),
        generateProductCopy(scrapedData),
        pullBaseCss(targetShopifyUrl, themeId).catch(() => ""),
      ]);
      req.log.info(
        {
          schemaByteLength: pullResult.settingsJson.length,
          baseCssBytes: baseCss.length,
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

    // ── Step 3: AI rewrite settings + generate CSS overrides (parallel) ──────
    let modifiedSettings;
    let cssOverride = "";
    try {
      req.log.info("Stage 3/4: AI rewriting settings + generating CSS overrides");

      const brandingData: BrandingData = {
        colors: {
          primary: scrapedData.colors.primary,
          secondary: scrapedData.colors.secondary,
          accent: "#001D39", // extracted from medicalnote.in brand
          background: scrapedData.colors.background,
          textPrimary: scrapedData.colors.text,
        },
        typography: {
          fontFamilies: { primary: "Open Sans", heading: "Open Sans" },
          fontSizes: { h1: "80px", h2: "32px", body: "18px" },
        },
        spacing: { borderRadius: "12px" },
        components: {
          buttonPrimary: { background: "#001D39", textColor: "#ffffff", borderRadius: "12px" },
          buttonSecondary: { background: "#ffffff", textColor: "#121212", borderRadius: "10px" },
        },
        storeName: scrapedData.storeName,
        heroHeadline: scrapedData.copy.heroHeadline,
        heroSubheadline: scrapedData.copy.heroSubheadline,
        animationClasses: scrapedData.animationClasses,
        pageStructure: scrapedData.pageStructure,
        computedCSS: scrapedData.computedCSS,
      };

      let aiSettings: Record<string, unknown>;
      [aiSettings, cssOverride] = await Promise.all([
        generateShopifySettings(scrapedData, pullResult.settingsJson),
        generateCSSOverrides(brandingData, baseCss),
      ]);

      // Force-inject competitor announcement bar text (overrides AI if needed)
      modifiedSettings = patchAnnouncementBarText(
        aiSettings,
        scrapedData.copy.announcementBar || "🎉 FESTIVAL SALE DAY | Get 80% OFF Now",
      );

      req.log.info(
        { cssBytes: cssOverride.length, announcementBar: scrapedData.copy.announcementBar },
        "Stage 3 complete — settings + CSS override ready",
      );
    } catch (err) {
      req.log.error({ err }, "AI generation failed");
      res.status(502).json({
        error: "Failed during AI settings/CSS generation",
        details: err instanceof Error ? err.message : String(err),
        step: "ai_generation",
      });
      return;
    }

    req.log.info("Stage 4/4: Staged payload ready — awaiting user approval");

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
        cssOverride,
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
