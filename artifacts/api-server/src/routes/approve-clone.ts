import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import {
  pushSettingsToShopify,
  createProduct,
  enforceLocaleCTAs,
  uploadProductImages,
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
});

/**
 * POST /api/approve-clone
 *
 * Takes the approved staged payload and executes all Shopify writes:
 *  1. Push modified settings_data.json to theme
 *  2. Create the new product via Admin REST API
 *  3. Enforce Boss's Law CTAs in locales/en.default.json
 *  4. Upload competitor product images to the new product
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

    const { targetShopifyUrl, themeId, modifiedSettings, productCopy, imageUrls } =
      parsed.data;

    req.log.info(
      { targetShopifyUrl, themeId, imageCount: imageUrls.length },
      "Approve-clone: executing Shopify writes (push settings + create product + locale CTAs + images)",
    );

    let pushResult;
    let createdProduct;
    let localeResult;

    try {
      // Run settings push, product creation, and locale CTA enforcement in parallel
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
        "Approve-clone: product created and theme pushed",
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

    // Upload images to the newly created product (non-blocking — don't fail the whole request)
    let imagesResult = { uploaded: 0, failed: 0, imageUrls: [] as string[] };
    if (imageUrls.length > 0) {
      req.log.info(
        { productId: createdProduct.id, imageCount: imageUrls.length },
        "Approve-clone: uploading product images",
      );
      try {
        imagesResult = await uploadProductImages(
          targetShopifyUrl,
          createdProduct.id,
          imageUrls,
        );
        req.log.info(
          { uploaded: imagesResult.uploaded, failed: imagesResult.failed },
          "Approve-clone: image upload complete",
        );
      } catch (err) {
        req.log.warn({ err }, "Image upload failed (non-fatal)");
      }
    }

    res.status(200).json({
      success: true,
      message: "Clone pushed live to Shopify",
      result: {
        themeUpdate: {
          success: pushResult.success,
          themeId: pushResult.themeId,
          storeUrl: pushResult.storeUrl,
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
