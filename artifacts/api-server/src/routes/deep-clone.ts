import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { scrapeFullWebsite, type FullSiteScrape } from "../modules/site-scraper.js";
import { generateThemeFiles, type GeneratedThemeFiles } from "../modules/theme-generator.js";
import {
  pushThemeFiles,
  createProduct,
  uploadProductImages,
  enforceLocaleCTAs,
} from "../modules/shopify.js";

const router: IRouter = Router();

// ── Stage ─────────────────────────────────────────────────────────────────────

const StageBody = z.object({
  productUrl: z.string().url(),
  targetShopifyUrl: z.string().min(1),
  themeId: z.string().min(1),
});

router.post("/deep-clone-stage", async (req: Request, res: Response): Promise<void> => {
  const parsed = StageBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body", details: parsed.error.flatten().fieldErrors });
    return;
  }

  const { productUrl, targetShopifyUrl, themeId } = parsed.data;

  req.log.info({ productUrl, targetShopifyUrl, themeId }, "Deep-clone stage: starting");

  // ── Step 1: Full website scrape ───────────────────────────────────────────
  let scrape: FullSiteScrape;
  try {
    req.log.info("Step 1/2: Scraping home page + product page with screenshots");
    scrape = await scrapeFullWebsite(productUrl);
    req.log.info(
      {
        storeName: scrape.storeName,
        homeImages: scrape.homePage.images.length,
        productImages: scrape.productPage.images.length,
        homeNavLinks: scrape.homePage.navLinks.length,
        sections: scrape.homePage.sections.length,
        bundleItems: scrape.productPage.bundleItems.length,
        hasHomeSS: scrape.homePage.screenshot.length > 100,
        hasProductSS: scrape.productPage.screenshot.length > 100,
      },
      "Step 1 complete",
    );
  } catch (err) {
    req.log.error({ err }, "Scrape failed");
    res.status(502).json({
      error: "Failed to scrape competitor website",
      details: err instanceof Error ? err.message : String(err),
      step: "scrape",
    });
    return;
  }

  // ── Step 2: Generate theme files via Gemini ───────────────────────────────
  let themeFiles: GeneratedThemeFiles;
  try {
    req.log.info("Step 2/2: Generating Shopify Liquid theme files via Gemini Vision");
    themeFiles = await generateThemeFiles(scrape);
    const fileSizes = Object.fromEntries(
      Object.entries(themeFiles).map(([k, v]) => [k, `${(v.length / 1024).toFixed(1)} KB`]),
    );
    req.log.info({ fileSizes }, "Step 2 complete — theme files generated");
  } catch (err) {
    req.log.error({ err }, "Theme generation failed");
    res.status(502).json({
      error: "Failed to generate theme files",
      details: err instanceof Error ? err.message : String(err),
      step: "ai_generation",
    });
    return;
  }

  res.status(200).json({
    success: true,
    staged: {
      productUrl,
      homeUrl: scrape.homeUrl,
      targetShopifyUrl,
      themeId,
      storeName: scrape.storeName,
      scrape: {
        storeName: scrape.storeName,
        homeUrl: scrape.homeUrl,
        colors: scrape.homePage.colors,
        fonts: scrape.homePage.fonts,
        navLinks: scrape.homePage.navLinks,
        announcement: scrape.homePage.announcement || scrape.productPage.announcement,
        homeImages: scrape.homePage.images,
        productImages: scrape.productPage.productImages,
        allImages: scrape.productPage.images,
        productTitle: scrape.productPage.productTitle,
        productPrice: scrape.productPage.productPrice,
        originalPrice: scrape.productPage.originalPrice,
        bundleItems: scrape.productPage.bundleItems,
        homeSections: scrape.homePage.sections.map((s) => ({ heading: s.heading })),
      },
      themeFiles: {
        "layout/theme.liquid": themeFiles["layout/theme.liquid"].slice(0, 3000) + "...",
        "assets/competitor-clone.css": themeFiles["assets/competitor-clone.css"].slice(0, 2000) + "...",
        "sections/clone-home-hero.liquid": themeFiles["sections/clone-home-hero.liquid"].slice(0, 1500) + "...",
        "sections/clone-product-main.liquid": themeFiles["sections/clone-product-main.liquid"].slice(0, 1500) + "...",
        "templates/index.json": themeFiles["templates/index.json"],
        "templates/product.json": themeFiles["templates/product.json"],
      },
      themeFilesFullSize: Object.fromEntries(
        Object.entries(themeFiles).map(([k, v]) => [k, v.length]),
      ),
      _fullThemeFiles: themeFiles, // full content for approve step
    },
  });
});

// ── Approve ───────────────────────────────────────────────────────────────────

const ApproveBody = z.object({
  targetShopifyUrl: z.string().min(1),
  themeId: z.string().min(1),
  productTitle: z.string(),
  productPrice: z.string(),
  productImages: z.array(z.string()).default([]),
  themeFiles: z.record(z.string()),
});

router.post("/deep-clone-approve", async (req: Request, res: Response): Promise<void> => {
  const parsed = ApproveBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body", details: parsed.error.flatten().fieldErrors });
    return;
  }

  const { targetShopifyUrl, themeId, productTitle, productPrice, productImages, themeFiles } =
    parsed.data;

  req.log.info(
    {
      targetShopifyUrl,
      themeId,
      fileCount: Object.keys(themeFiles).length,
      productImages: productImages.length,
    },
    "Deep-clone approve: pushing everything to Shopify",
  );

  // ── Phase 1: Push theme files + create product (parallel) ────────────────
  let themeResult: { pushed: string[]; failed: string[] };
  let createdProduct: Awaited<ReturnType<typeof createProduct>>;
  let localeResult: Awaited<ReturnType<typeof enforceLocaleCTAs>>;

  try {
    [themeResult, createdProduct, localeResult] = await Promise.all([
      pushThemeFiles(targetShopifyUrl, themeId, themeFiles as Record<string, string>),
      createProduct(targetShopifyUrl, {
        title: productTitle || "Medical Notes Bundle — Instant Download",
        body_html: `<h2>Complete Medical Notes Bundle</h2><p>Instant download PDF. All subjects included.</p><p><strong>instant Donwload pdf</strong></p>`,
        price: productPrice || "27.00",
      }),
      enforceLocaleCTAs(targetShopifyUrl, themeId),
    ]);

    req.log.info(
      {
        pushedFiles: themeResult.pushed,
        failedFiles: themeResult.failed,
        productId: createdProduct.id,
        localeOk: localeResult.success,
      },
      "Phase 1 complete",
    );
  } catch (err) {
    req.log.error({ err }, "Phase 1 failed");
    res.status(502).json({
      error: "Failed to push theme files or create product",
      details: err instanceof Error ? err.message : String(err),
      step: "push",
    });
    return;
  }

  // ── Phase 2: Upload product images (non-fatal) ────────────────────────────
  let imagesResult = { uploaded: 0, failed: 0, imageUrls: [] as string[] };
  if (productImages.length > 0) {
    try {
      imagesResult = await uploadProductImages(targetShopifyUrl, createdProduct.id, productImages);
      req.log.info({ uploaded: imagesResult.uploaded, failed: imagesResult.failed }, "Images uploaded");
    } catch (err) {
      req.log.warn({ err }, "Image upload failed (non-fatal)");
    }
  }

  res.status(200).json({
    success: true,
    result: {
      theme: {
        pushed: themeResult.pushed,
        failed: themeResult.failed,
        fileCount: themeResult.pushed.length,
      },
      product: {
        id: createdProduct.id,
        title: createdProduct.title,
        handle: createdProduct.handle,
        adminUrl: createdProduct.adminUrl,
        storefrontUrl: createdProduct.storefrontUrl,
      },
      images: {
        uploaded: imagesResult.uploaded,
        failed: imagesResult.failed,
      },
      localeCTAs: {
        success: localeResult.success,
      },
      storeUrl: `https://${targetShopifyUrl}`,
      homeUrl: `https://${targetShopifyUrl}`,
      productUrl: createdProduct.storefrontUrl,
    },
  });
});

export default router;
