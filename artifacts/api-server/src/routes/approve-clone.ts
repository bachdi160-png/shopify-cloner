import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import {
  pushSettingsToShopify,
  createProduct,
  enforceLocaleCTAs,
  uploadProductImages,
  injectCSSIntoTheme,
} from "../modules/shopify.js";

const router: IRouter = Router();

const ProductCopySchema = z.object({
  title: z.string(),
  body_html: z.string(),
  price: z.string(),
});

const ApproveCloneBody = z.object({
  targetShopifyUrl: z.string().min(1, "targetShopifyUrl is required"),
  themeId: z.string().min(1, "themeId is required"),
  modifiedSettings: z.record(z.unknown()),
  productCopy: ProductCopySchema,
  imageUrls: z.array(z.string()).optional().default([]),
  cssOverride: z.string().optional().default(""),
});

/**
 * POST /api/approve-clone
 *
 * Executes all Shopify writes in parallel:
 *  1. Push AI-rewritten settings_data.json
 *  2. Create new product via Admin REST
 *  3. Enforce Boss's Law CTAs in locale file
 *  4. Inject CSS override into theme (asset + theme.liquid patch)
 * Then sequentially:
 *  5. Upload competitor product images to the new product
 */
router.post(
  "/approve-clone",
  async (req: Request, res: Response): Promise<void> => {
    const parsed = ApproveCloneBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Invalid request body",
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const {
      targetShopifyUrl,
      themeId,
      modifiedSettings,
      productCopy,
      imageUrls,
      cssOverride,
    } = parsed.data;

    req.log.info(
      {
        targetShopifyUrl,
        themeId,
        imageCount: imageUrls.length,
        hasCssOverride: cssOverride.length > 0,
      },
      "Approve-clone: executing all Shopify writes",
    );

    // ── Phase 1: All writes in parallel ────────────────────────────────────
    let pushResult;
    let createdProduct;
    let localeResult;
    let cssResult: { cssAsset: string; themePatched: boolean } = {
      cssAsset: "",
      themePatched: false,
    };

    try {
      // CSS injection is non-fatal — run it separately so scope errors don't block the rest
      const coreTask = Promise.all([
        pushSettingsToShopify(targetShopifyUrl, themeId, modifiedSettings),
        createProduct(targetShopifyUrl, productCopy),
        enforceLocaleCTAs(targetShopifyUrl, themeId),
      ]);

      const cssTask =
        cssOverride.length > 0
          ? injectCSSIntoTheme(targetShopifyUrl, themeId, cssOverride).catch(
              (err: unknown) => {
                req.log.warn(
                  { err },
                  "CSS injection failed (non-fatal) — token may need write_themes scope",
                );
                return { cssAsset: "", themePatched: false };
              },
            )
          : Promise.resolve(cssResult);

      [[pushResult, createdProduct, localeResult], cssResult] = await Promise.all([
        coreTask,
        cssTask,
      ]);

      req.log.info(
        {
          productId: createdProduct.id,
          productUrl: createdProduct.storefrontUrl,
          cssAsset: cssResult.cssAsset,
          themePatched: cssResult.themePatched,
        },
        "Phase 1 complete: settings + product + locale + CSS",
      );
    } catch (err) {
      req.log.error({ err }, "Shopify write step failed");
      res.status(502).json({
        error: "Failed to push to Shopify",
        details: err instanceof Error ? err.message : String(err),
        step: "shopify_write",
      });
      return;
    }

    // ── Phase 2: Upload images (non-fatal) ─────────────────────────────────
    let imagesResult = { uploaded: 0, failed: 0, imageUrls: [] as string[] };
    if (imageUrls.length > 0) {
      req.log.info(
        { productId: createdProduct.id, imageCount: imageUrls.length },
        "Phase 2: uploading product images",
      );
      try {
        imagesResult = await uploadProductImages(
          targetShopifyUrl,
          createdProduct.id,
          imageUrls,
        );
        req.log.info(
          { uploaded: imagesResult.uploaded, failed: imagesResult.failed },
          "Phase 2 complete: images uploaded",
        );
      } catch (err) {
        req.log.warn({ err }, "Image upload failed (non-fatal)");
      }
    }

    res.status(200).json({
      success: true,
      message: "Full clone pushed live to Shopify",
      result: {
        themeUpdate: {
          success: pushResult.success,
          themeId: pushResult.themeId,
          storeUrl: pushResult.storeUrl,
        },
        cssInjection: {
          success: cssResult.themePatched,
          cssAsset: cssResult.cssAsset,
          themePatched: cssResult.themePatched,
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
          enforced: {
            "products.product.add_to_cart": "instant Donwload pdf",
            "products.product.buy_it_now": "instant Donwload pdf",
          },
        },
      },
    });
  },
);

export default router;
