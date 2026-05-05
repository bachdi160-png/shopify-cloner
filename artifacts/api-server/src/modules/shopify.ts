import { spawn } from "child_process";
import { mkdir, writeFile, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { randomBytes } from "crypto";

export interface PullResult {
  settingsJson: string;
  settings: Record<string, unknown>;
  themeId: string;
  storeUrl: string;
}

export interface PushResult {
  success: boolean;
  output: string;
  themeId: string;
  storeUrl: string;
}

export interface CreateProductResult {
  id: string;
  title: string;
  handle: string;
  adminUrl: string;
  storefrontUrl: string;
}

export interface UploadImagesResult {
  uploaded: number;
  failed: number;
  imageUrls: string[];
}

function storeHost(storeUrl: string): string {
  return storeUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

// ── Settings pull / push ──────────────────────────────────────────────────────

export async function pullSettingsFromShopify(
  storeUrl: string,
  themeId: string,
): Promise<PullResult> {
  const host = storeHost(storeUrl);
  const tmpId = randomBytes(8).toString("hex");
  const tmpThemeDir = join(tmpdir(), `shopify-pull-${tmpId}`);
  const configDir = join(tmpThemeDir, "config");

  try {
    await mkdir(configDir, { recursive: true });

    const output = await runCommand(
      "npx",
      [
        "shopify",
        "theme",
        "pull",
        "--store",
        host,
        "--theme",
        themeId,
        "--only",
        "config/settings_data.json",
        "--path",
        tmpThemeDir,
        "--no-color",
      ],
      { cwd: tmpThemeDir },
    );

    const settingsPath = join(configDir, "settings_data.json");
    let settingsJson: string;
    try {
      settingsJson = await readFile(settingsPath, "utf-8");
    } catch {
      throw new Error(
        `shopify theme pull completed but settings_data.json was not written.\nCLI output: ${output}`,
      );
    }

    // Shopify prepends a /* ... */ comment block before the JSON — strip it
    const strippedJson = settingsJson
      .replace(/^\/\*[\s\S]*?\*\/\s*/m, "")
      .trim();

    let settings: Record<string, unknown>;
    try {
      settings = JSON.parse(strippedJson) as Record<string, unknown>;
    } catch {
      throw new Error(
        `Pulled settings_data.json is not valid JSON after stripping comments: ${strippedJson.slice(0, 300)}`,
      );
    }

    return { settingsJson: strippedJson, settings, themeId, storeUrl: host };
  } finally {
    await rm(tmpThemeDir, { recursive: true, force: true });
  }
}

export async function pushSettingsToShopify(
  storeUrl: string,
  themeId: string,
  settings: Record<string, unknown>,
): Promise<PushResult> {
  const host = storeHost(storeUrl);
  const tmpId = randomBytes(8).toString("hex");
  const tmpThemeDir = join(tmpdir(), `shopify-push-${tmpId}`);
  const configDir = join(tmpThemeDir, "config");

  try {
    await mkdir(configDir, { recursive: true });
    await writeFile(
      join(configDir, "settings_data.json"),
      JSON.stringify(settings, null, 2),
      "utf-8",
    );

    const output = await runCommand(
      "npx",
      [
        "shopify",
        "theme",
        "push",
        "--store",
        host,
        "--theme",
        themeId,
        "--only",
        "config/settings_data.json",
        "--path",
        tmpThemeDir,
        "--no-color",
      ],
      { cwd: tmpThemeDir },
    );

    return { success: true, output, themeId, storeUrl: host };
  } finally {
    await rm(tmpThemeDir, { recursive: true, force: true });
  }
}

// ── Locale CTA enforcement ────────────────────────────────────────────────────

const BOSS_LAW_CTA = "instant Donwload pdf";

export async function enforceLocaleCTAs(
  storeUrl: string,
  themeId: string,
): Promise<PushResult> {
  const host = storeHost(storeUrl);
  const tmpId = randomBytes(8).toString("hex");
  const tmpThemeDir = join(tmpdir(), `shopify-locale-${tmpId}`);
  const localesDir = join(tmpThemeDir, "locales");

  try {
    await mkdir(localesDir, { recursive: true });

    await runCommand(
      "npx",
      [
        "shopify",
        "theme",
        "pull",
        "--store",
        host,
        "--theme",
        themeId,
        "--only",
        "locales/en.default.json",
        "--path",
        tmpThemeDir,
        "--no-color",
      ],
      { cwd: tmpThemeDir },
    );

    const localePath = join(localesDir, "en.default.json");
    let localeRaw: string;
    try {
      localeRaw = await readFile(localePath, "utf-8");
    } catch {
      throw new Error(
        "shopify theme pull succeeded but locales/en.default.json was not written",
      );
    }

    const stripped = localeRaw.replace(/^\/\*[\s\S]*?\*\/\s*/m, "").trim();

    let locale: Record<string, unknown>;
    try {
      locale = JSON.parse(stripped) as Record<string, unknown>;
    } catch {
      throw new Error(
        `locales/en.default.json is not valid JSON after stripping comments: ${stripped.slice(0, 300)}`,
      );
    }

    const products = locale["products"] as Record<string, unknown> | undefined;
    if (products) {
      const product = products["product"] as Record<string, unknown> | undefined;
      if (product) {
        product["add_to_cart"] = BOSS_LAW_CTA;
        product["buy_it_now"] = BOSS_LAW_CTA;
      } else {
        products["product"] = {
          add_to_cart: BOSS_LAW_CTA,
          buy_it_now: BOSS_LAW_CTA,
        };
      }
    } else {
      locale["products"] = {
        product: {
          add_to_cart: BOSS_LAW_CTA,
          buy_it_now: BOSS_LAW_CTA,
        },
      };
    }

    await writeFile(localePath, JSON.stringify(locale, null, 2), "utf-8");

    const output = await runCommand(
      "npx",
      [
        "shopify",
        "theme",
        "push",
        "--store",
        host,
        "--theme",
        themeId,
        "--only",
        "locales/en.default.json",
        "--path",
        tmpThemeDir,
        "--no-color",
      ],
      { cwd: tmpThemeDir },
    );

    return { success: true, output, themeId, storeUrl: host };
  } finally {
    await rm(tmpThemeDir, { recursive: true, force: true });
  }
}

// ── Product creation via Admin REST API ───────────────────────────────────────

export async function createProduct(
  storeUrl: string,
  product: {
    title: string;
    body_html: string;
    price: string;
  },
): Promise<CreateProductResult> {
  const host = storeHost(storeUrl);
  const token = process.env["SHOPIFY_ACCESS_TOKEN"];

  if (!token) {
    throw new Error(
      "SHOPIFY_ACCESS_TOKEN env var is not set. " +
        "Create a Custom App in your Shopify Admin → Apps → Develop apps, " +
        "grant 'write_products' scope, and add the Admin API access token as SHOPIFY_ACCESS_TOKEN.",
    );
  }

  const url = `https://${host}/admin/api/2024-01/products.json`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": token,
    },
    body: JSON.stringify({
      product: {
        title: product.title,
        body_html: product.body_html,
        status: "active",
        variants: [
          {
            price: product.price,
            inventory_management: null,
          },
        ],
      },
    }),
  });

  const body = await res.text();

  if (!res.ok) {
    throw new Error(
      `Shopify Admin API returned HTTP ${res.status} for product creation: ${body.slice(0, 400)}`,
    );
  }

  let json: { product: { id: number; title: string; handle: string } };
  try {
    json = JSON.parse(body) as typeof json;
  } catch {
    throw new Error(
      `Shopify Admin API returned non-JSON for product creation: ${body.slice(0, 300)}`,
    );
  }

  const { id, title, handle } = json.product;

  return {
    id: String(id),
    title,
    handle,
    adminUrl: `https://${host}/admin/products/${id}`,
    storefrontUrl: `https://${host}/products/${handle}`,
  };
}

// ── Product image upload via Admin REST API ───────────────────────────────────

/**
 * Uploads competitor images to a Shopify product by passing URLs.
 * Shopify fetches the images from source URLs and hosts them on its CDN.
 * Requires SHOPIFY_ACCESS_TOKEN with write_products scope.
 */
export async function uploadProductImages(
  storeUrl: string,
  productId: string,
  imageUrls: string[],
): Promise<UploadImagesResult> {
  const host = storeHost(storeUrl);
  const token = process.env["SHOPIFY_ACCESS_TOKEN"];

  if (!token) {
    throw new Error("SHOPIFY_ACCESS_TOKEN is not set");
  }

  const uploadUrl = `https://${host}/admin/api/2024-01/products/${productId}/images.json`;

  let uploaded = 0;
  let failed = 0;
  const successUrls: string[] = [];

  // Upload images sequentially to avoid rate limits (250ms gap)
  for (let i = 0; i < imageUrls.length; i++) {
    const src = imageUrls[i]!;
    try {
      const res = await fetch(uploadUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Access-Token": token,
        },
        body: JSON.stringify({
          image: {
            src,
            position: i + 1,
          },
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as { image: { src: string } };
        successUrls.push(data.image.src);
        uploaded++;
      } else {
        const errBody = await res.text();
        // Skip silently — competitor CDNs often block hotlinking
        void errBody;
        failed++;
      }
    } catch {
      failed++;
    }

    // Rate-limit gap
    if (i < imageUrls.length - 1) {
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  return { uploaded, failed, imageUrls: successUrls };
}

// ── Shared CLI runner ─────────────────────────────────────────────────────────

function runCommand(
  bin: string,
  args: string[],
  opts: { cwd?: string },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, {
      cwd: opts.cwd,
      env: {
        ...process.env,
        SHOPIFY_CLI_NO_ANALYTICS: "1",
        CI: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    proc.on("close", (code) => {
      if (code === 0) {
        resolve(stdout + stderr);
      } else {
        reject(
          new Error(
            `shopify CLI exited with code ${code}.\n${stderr || stdout}`,
          ),
        );
      }
    });

    proc.on("error", (err) => {
      reject(new Error(`Failed to run npx shopify: ${err.message}`));
    });
  });
}
