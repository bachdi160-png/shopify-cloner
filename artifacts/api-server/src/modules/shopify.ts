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

function shopifyAdminFetch(
  host: string,
  path: string,
  options: RequestInit = {},
): Promise<Response> {
  const token = process.env["SHOPIFY_ACCESS_TOKEN"];
  if (!token) throw new Error("SHOPIFY_ACCESS_TOKEN is not set");
  return fetch(`https://${host}/admin/api/2024-01${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": token,
      ...(options.headers as Record<string, string> | undefined),
    },
  });
}

// ── Settings pull / push (via Shopify CLI) ────────────────────────────────────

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
        "shopify", "theme", "pull",
        "--store", host,
        "--theme", themeId,
        "--only", "config/settings_data.json",
        "--path", tmpThemeDir,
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

    const strippedJson = settingsJson
      .replace(/^\/\*[\s\S]*?\*\/\s*/m, "")
      .trim();

    let settings: Record<string, unknown>;
    try {
      settings = JSON.parse(strippedJson) as Record<string, unknown>;
    } catch {
      throw new Error(
        `Pulled settings_data.json is not valid JSON: ${strippedJson.slice(0, 300)}`,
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
        "shopify", "theme", "push",
        "--store", host,
        "--theme", themeId,
        "--only", "config/settings_data.json",
        "--path", tmpThemeDir,
        "--no-color",
      ],
      { cwd: tmpThemeDir },
    );

    return { success: true, output, themeId, storeUrl: host };
  } finally {
    await rm(tmpThemeDir, { recursive: true, force: true });
  }
}

// ── Theme asset pull / push via Admin REST API ────────────────────────────────

export async function pullThemeAsset(
  storeUrl: string,
  themeId: string,
  assetKey: string,
): Promise<string> {
  const host = storeHost(storeUrl);
  const encoded = encodeURIComponent(assetKey);
  const res = await shopifyAdminFetch(
    host,
    `/themes/${themeId}/assets.json?asset[key]=${encoded}`,
    { method: "GET" },
  );

  if (!res.ok) {
    const body = await res.text();
    throw new Error(
      `Failed to pull theme asset '${assetKey}': HTTP ${res.status} — ${body.slice(0, 200)}`,
    );
  }

  const json = (await res.json()) as { asset: { value?: string; attachment?: string } };
  return json.asset.value ?? Buffer.from(json.asset.attachment ?? "", "base64").toString("utf-8");
}

export async function pushThemeAsset(
  storeUrl: string,
  themeId: string,
  assetKey: string,
  content: string,
): Promise<void> {
  const host = storeHost(storeUrl);
  const res = await shopifyAdminFetch(
    host,
    `/themes/${themeId}/assets.json`,
    {
      method: "PUT",
      body: JSON.stringify({ asset: { key: assetKey, value: content } }),
    },
  );

  if (!res.ok) {
    const body = await res.text();
    throw new Error(
      `Failed to push theme asset '${assetKey}': HTTP ${res.status} — ${body.slice(0, 200)}`,
    );
  }
}

// ── Full CSS injection into theme ─────────────────────────────────────────────

/**
 * Pushes a clone-override.css file into the theme's assets and ensures
 * theme.liquid references it so it loads on every page.
 */
export async function injectCSSIntoTheme(
  storeUrl: string,
  themeId: string,
  cssContent: string,
): Promise<{ cssAsset: string; themePatched: boolean }> {
  const CSS_KEY = "assets/clone-override.css";
  const LIQUID_KEY = "layout/theme.liquid";
  const LINK_TAG = `{{ 'clone-override.css' | asset_url | stylesheet_tag }}`;

  // 1. Push the CSS asset
  await pushThemeAsset(storeUrl, themeId, CSS_KEY, cssContent);

  // 2. Patch theme.liquid to load it
  let themePatched = false;
  try {
    let themeLiquid = await pullThemeAsset(storeUrl, themeId, LIQUID_KEY);

    if (!themeLiquid.includes("clone-override.css")) {
      // Inject right before </head>
      themeLiquid = themeLiquid.replace(
        /(<\/head>)/i,
        `  ${LINK_TAG}\n$1`,
      );
      await pushThemeAsset(storeUrl, themeId, LIQUID_KEY, themeLiquid);
      themePatched = true;
    } else {
      // Already injected — just refresh the CSS file (already done above)
      themePatched = true;
    }
  } catch {
    // Non-fatal: CSS file is pushed; theme.liquid patch failed
    themePatched = false;
  }

  return { cssAsset: CSS_KEY, themePatched };
}

// ── Pull base CSS for analysis ────────────────────────────────────────────────

export async function pullBaseCss(
  storeUrl: string,
  themeId: string,
): Promise<string> {
  // Try common Shopify theme CSS asset names
  const candidates = [
    "assets/base.css",
    "assets/theme.css",
    "assets/application.css",
    "assets/global.css",
    "assets/main.css",
  ];

  for (const key of candidates) {
    try {
      const css = await pullThemeAsset(storeUrl, themeId, key);
      if (css && css.length > 100) return css;
    } catch {
      continue;
    }
  }

  return "";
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
        "shopify", "theme", "pull",
        "--store", host,
        "--theme", themeId,
        "--only", "locales/en.default.json",
        "--path", tmpThemeDir,
        "--no-color",
      ],
      { cwd: tmpThemeDir },
    );

    const localePath = join(localesDir, "en.default.json");
    let localeRaw: string;
    try {
      localeRaw = await readFile(localePath, "utf-8");
    } catch {
      throw new Error("locales/en.default.json was not written by CLI pull");
    }

    const stripped = localeRaw.replace(/^\/\*[\s\S]*?\*\/\s*/m, "").trim();

    let locale: Record<string, unknown>;
    try {
      locale = JSON.parse(stripped) as Record<string, unknown>;
    } catch {
      throw new Error(`locales/en.default.json invalid JSON: ${stripped.slice(0, 300)}`);
    }

    const products = locale["products"] as Record<string, unknown> | undefined;
    if (products) {
      const product = products["product"] as Record<string, unknown> | undefined;
      if (product) {
        product["add_to_cart"] = BOSS_LAW_CTA;
        product["buy_it_now"] = BOSS_LAW_CTA;
      } else {
        products["product"] = { add_to_cart: BOSS_LAW_CTA, buy_it_now: BOSS_LAW_CTA };
      }
    } else {
      locale["products"] = {
        product: { add_to_cart: BOSS_LAW_CTA, buy_it_now: BOSS_LAW_CTA },
      };
    }

    await writeFile(localePath, JSON.stringify(locale, null, 2), "utf-8");

    const output = await runCommand(
      "npx",
      [
        "shopify", "theme", "push",
        "--store", host,
        "--theme", themeId,
        "--only", "locales/en.default.json",
        "--path", tmpThemeDir,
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
  product: { title: string; body_html: string; price: string },
): Promise<CreateProductResult> {
  const host = storeHost(storeUrl);

  const res = await shopifyAdminFetch(host, "/products.json", {
    method: "POST",
    body: JSON.stringify({
      product: {
        title: product.title,
        body_html: product.body_html,
        status: "active",
        variants: [{ price: product.price, inventory_management: null }],
      },
    }),
  });

  const body = await res.text();
  if (!res.ok) {
    throw new Error(`Shopify Admin API HTTP ${res.status} for product creation: ${body.slice(0, 400)}`);
  }

  let json: { product: { id: number; title: string; handle: string } };
  try {
    json = JSON.parse(body) as typeof json;
  } catch {
    throw new Error(`Shopify Admin API non-JSON response: ${body.slice(0, 300)}`);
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

export async function uploadProductImages(
  storeUrl: string,
  productId: string,
  imageUrls: string[],
): Promise<UploadImagesResult> {
  const host = storeHost(storeUrl);
  const uploadUrl = `/products/${productId}/images.json`;

  let uploaded = 0;
  let failed = 0;
  const successUrls: string[] = [];

  for (let i = 0; i < imageUrls.length; i++) {
    const src = imageUrls[i]!;
    try {
      const res = await shopifyAdminFetch(host, uploadUrl, {
        method: "POST",
        body: JSON.stringify({ image: { src, position: i + 1 } }),
      });

      if (res.ok) {
        const data = (await res.json()) as { image: { src: string } };
        successUrls.push(data.image.src);
        uploaded++;
      } else {
        await res.text();
        failed++;
      }
    } catch {
      failed++;
    }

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
      env: { ...process.env, SHOPIFY_CLI_NO_ANALYTICS: "1", CI: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
    proc.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });

    proc.on("close", (code) => {
      if (code === 0) {
        resolve(stdout + stderr);
      } else {
        reject(new Error(`shopify CLI exited with code ${code}.\n${stderr || stdout}`));
      }
    });

    proc.on("error", (err) => {
      reject(new Error(`Failed to run npx shopify: ${err.message}`));
    });
  });
}
