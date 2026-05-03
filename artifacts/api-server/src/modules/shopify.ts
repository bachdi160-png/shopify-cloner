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

function storeHost(storeUrl: string): string {
  return storeUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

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
    const strippedJson = settingsJson.replace(/^\/\*[\s\S]*?\*\/\s*/m, "").trim();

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
