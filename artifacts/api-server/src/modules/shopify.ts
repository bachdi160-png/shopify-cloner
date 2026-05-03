import { spawn } from "child_process";
import { mkdir, writeFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { randomBytes } from "crypto";
import type { GeneratedSettings } from "./ai.js";

export interface ShopifyPushOptions {
  storeUrl: string;
  themeId: string;
  settings: GeneratedSettings;
}

export interface ShopifyPushResult {
  success: boolean;
  output: string;
  themeId: string;
  storeUrl: string;
}

export async function pushSettingsToShopify(
  options: ShopifyPushOptions,
): Promise<ShopifyPushResult> {
  const { storeUrl, themeId, settings } = options;

  const storeHost = storeUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");

  const { colors: _colors, ...themeSettings } = settings;

  const settingsData = {
    ...themeSettings,
    current: themeSettings["current"] ?? "Default",
    sections: themeSettings["sections"] ?? {},
    content_for_index: themeSettings["content_for_index"] ?? [],
    blocks: themeSettings["blocks"] ?? {},
  };

  const tmpId = randomBytes(8).toString("hex");
  const tmpThemeDir = join(tmpdir(), `shopify-inject-${tmpId}`);
  const configDir = join(tmpThemeDir, "config");

  try {
    await mkdir(configDir, { recursive: true });
    await writeFile(
      join(configDir, "settings_data.json"),
      JSON.stringify(settingsData, null, 2),
      "utf-8",
    );

    const output = await runCommand(
      "npx",
      [
        "shopify",
        "theme",
        "push",
        "--store",
        storeHost,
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

    return {
      success: true,
      output,
      themeId,
      storeUrl: storeHost,
    };
  } finally {
    await rm(tmpThemeDir, { recursive: true, force: true });
  }
}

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
            `shopify theme push exited with code ${code}.\n${stderr || stdout}`,
          ),
        );
      }
    });

    proc.on("error", (err) => {
      reject(new Error(`Failed to run npx shopify: ${err.message}`));
    });
  });
}
