import puppeteer from "puppeteer";
import { GoogleGenAI } from "@google/genai";
import { pushThemeFiles } from "./shopify.js";
import { logger } from "../lib/logger.js";

// ── Types ──────────────────────────────────────────────────────────────────────

export interface CategoryScore {
  score: number;
  matched: string;
  gaps: string;
  fix: string;
}

export interface ComparisonReport {
  originalUrl: string;
  cloneUrl: string;
  overallScore: number;
  grade: "S" | "A" | "B" | "C" | "D" | "F";
  categories: {
    announcementBar: CategoryScore;
    header: CategoryScore;
    hero: CategoryScore;
    socialProof: CategoryScore;
    features: CategoryScore;
    products: CategoryScore;
    testimonials: CategoryScore;
    faq: CategoryScore;
    cta: CategoryScore;
    footer: CategoryScore;
    colors: CategoryScore;
    typography: CategoryScore;
    layout: CategoryScore;
  };
  criticalMissing: string[];
  topPriorities: string[];
  screenshotOriginal: string;
  screenshotClone: string;
  needsAutoFix: boolean;
  lowScoreCategories: string[];
  timestamp: number;
}

export interface AutoFixResult {
  fixedFiles: string[];
  patchedFiles: Record<string, string>;
  newReport?: ComparisonReport;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function getGemini(): GoogleGenAI {
  const baseUrl = process.env["AI_INTEGRATIONS_GEMINI_BASE_URL"];
  const apiKey = process.env["AI_INTEGRATIONS_GEMINI_API_KEY"];
  if (!baseUrl || !apiKey) throw new Error("Gemini env vars not set");
  return new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "", baseUrl } });
}

function scoreToGrade(score: number): ComparisonReport["grade"] {
  if (score >= 95) return "S";
  if (score >= 88) return "A";
  if (score >= 78) return "B";
  if (score >= 65) return "C";
  if (score >= 50) return "D";
  return "F";
}

async function captureViewportScreenshot(url: string): Promise<string> {
  const browser = await puppeteer.launch({
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
    ],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    );
    await page.goto(url, { waitUntil: "networkidle2", timeout: 35000 }).catch(() =>
      page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 }),
    );
    // Wait for images to load
    await new Promise((r) => setTimeout(r, 2500));
    const buf = await page.screenshot({ type: "jpeg", quality: 75, fullPage: false });
    return Buffer.from(buf).toString("base64");
  } finally {
    await browser.close();
  }
}

// ── Compare ────────────────────────────────────────────────────────────────────

export async function compareWebsites(
  originalUrl: string,
  cloneUrl: string,
): Promise<ComparisonReport> {
  // Screenshot both home pages in parallel
  const [ssOriginal, ssClone] = await Promise.all([
    captureViewportScreenshot(originalUrl),
    captureViewportScreenshot(cloneUrl),
  ]);

  const ai = getGemini();

  const prompt = `Compare IMAGE 1 (ORIGINAL site) vs IMAGE 2 (CLONE). Score each of the 13 categories 0-100.

RULES: Keep ALL text values under 12 words. No double quotes inside strings. Valid JSON only.

Return exactly this structure with your real scores and short descriptions:
{"overallScore":72,"categories":{"announcementBar":{"score":100,"matched":"Same dark bar, identical promo text","gaps":"None","fix":"None"},"header":{"score":70,"matched":"White header, same nav links","gaps":"Logo is image in original, text in clone","fix":"Replace text logo with image logo"},"hero":{"score":55,"matched":"Same dark blue background, similar headline","gaps":"Product image missing, CTA color differs","fix":"Add product image, fix CTA color"},"socialProof":{"score":50,"matched":"Both show student count stats","gaps":"Original is horizontal row, clone is vertical","fix":"Set flex-direction row on proof container"},"features":{"score":60,"matched":"Both have feature grid","gaps":"Original has colored icons, clone has none","fix":"Add colored icon badges to each feature"},"products":{"score":50,"matched":"Both show product cards","gaps":"Original shows 3 columns, clone shows 1","fix":"Set grid-template-columns repeat 3 1fr"},"testimonials":{"score":60,"matched":"Both have star review cards","gaps":"Original has reviewer photos, clone uses initials","fix":"Add reviewer avatar images"},"faq":{"score":70,"matched":"Both have accordion FAQ","gaps":"Icon style differs","fix":"Match expand icon style to original"},"cta":{"score":65,"matched":"Both have CTA button","gaps":"Original CTA is red, clone is different","fix":"Set CTA background to match original color"},"footer":{"score":70,"matched":"Both dark footer with links","gaps":"Original has 3 columns, clone has 2","fix":"Add third footer column"},"colors":{"score":75,"matched":"Both use dark navy primary","gaps":"Button accent color differs","fix":"Match button color hex to original"},"typography":{"score":70,"matched":"Both use sans-serif fonts","gaps":"Heading font-weight too light","fix":"Set h1 font-weight 900"},"layout":{"score":65,"matched":"Same general page structure","gaps":"Spacing too loose, less visual hierarchy","fix":"Tighten section padding, increase contrast"}},"criticalMissing":["product image missing in hero","social proof bar not horizontal","CTA color wrong"],"topPriorities":["Fix hero product image","Fix social proof bar layout","Match CTA color to original"]}

Analyze the actual screenshots now. Use ONLY the 13 category keys above. Keep values under 12 words each.`;

  const resp = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType: "image/jpeg", data: ssOriginal } },
          { inlineData: { mimeType: "image/jpeg", data: ssClone } },
          { text: prompt },
        ],
      },
    ],
    config: {
      maxOutputTokens: 8192,
      responseMimeType: "application/json",
    },
  });

  const raw = (resp.text ?? "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: {
    overallScore: number;
    categories: ComparisonReport["categories"];
    criticalMissing: string[];
    topPriorities: string[];
  };

  /** State-machine JSON repair: replaces unescaped inner quotes with single quotes */
  function repairJsonQuotes(s: string): string {
    let result = "";
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch !== '"') { result += ch; i++; continue; }

      // Opening quote of a key or value
      result += '"';
      i++;
      let content = "";
      while (i < s.length) {
        const c = s[i];
        if (c === "\\") {
          // Escaped char — keep as-is
          content += c + (s[i + 1] ?? "");
          i += 2;
          continue;
        }
        if (c === '"') {
          // Is this the closing quote? Check what follows (skip whitespace)
          let j = i + 1;
          while (j < s.length && (s[j] === " " || s[j] === "\t")) j++;
          const next = s[j] ?? "";
          if (next === "," || next === "}" || next === "]" || next === "\n" || next === "\r" || next === ":" || j >= s.length) {
            // This IS the closing quote
            break;
          }
          // Inner unescaped quote — replace with single quote
          content += "'";
          i++;
          continue;
        }
        content += c;
        i++;
      }
      result += content + '"';
      i++; // skip the closing quote
    }
    return result;
  }

  function tryParseJson(str: string): typeof parsed | null {
    // Attempt 1: direct parse
    try { return JSON.parse(str) as typeof parsed; } catch { /* continue */ }

    // Extract outermost {...} block
    const braceMatch = str.match(/\{[\s\S]*\}/);
    const candidate = braceMatch ? braceMatch[0] : str;

    // Attempt 2: parse extracted block
    try { return JSON.parse(candidate) as typeof parsed; } catch { /* continue */ }

    // Attempt 3: state-machine repair of inner quotes + trailing comma cleanup
    try {
      const repaired = repairJsonQuotes(candidate)
        .replace(/,(\s*[}\]])/g, "$1"); // remove trailing commas
      return JSON.parse(repaired) as typeof parsed;
    } catch (e3) {
      logger.warn({ err: e3, rawLen: str.length }, "JSON repair attempts 1-3 failed, trying regex extraction");
    }

    // Attempt 4: extract scores via regex (last resort — no text descriptions)
    const KNOWN_CATS = ["announcementBar","header","hero","socialProof","features","products","testimonials","faq","cta","footer","colors","typography","layout"];
    const cats: Record<string, CategoryScore> = {};
    for (const cat of KNOWN_CATS) {
      const pat = new RegExp(`"${cat}"\\s*:\\s*\\{[\\s\\S]{0,800}?"score"\\s*:\\s*(\\d+)`, "i");
      const m = pat.exec(str);
      if (m) {
        const score = parseInt(m[1]!, 10);
        const chunk = str.slice(m.index!, m.index! + 800);
        const getField = (field: string) => {
          const fm = new RegExp(`"${field}"\\s*:\\s*"([^"]{0,300})"`, "i").exec(chunk);
          return fm ? fm[1]! : "";
        };
        cats[cat] = { score, matched: getField("matched"), gaps: getField("gaps"), fix: getField("fix") };
      }
    }
    if (Object.keys(cats).length >= 5) {
      const overallMatch = str.match(/"overallScore"\s*:\s*(\d+)/);
      const scores = Object.values(cats).map((c) => c.score);
      return {
        overallScore: overallMatch ? parseInt(overallMatch[1]!, 10) : Math.round(scores.reduce((a, b) => a + b, 0) / scores.length),
        categories: cats as ComparisonReport["categories"],
        criticalMissing: [],
        topPriorities: [],
      } as typeof parsed;
    }

    return null;
  }

  const result = tryParseJson(raw);
  if (!result) {
    throw new Error(`Gemini comparison returned unparseable JSON. Raw: ${raw.slice(0, 400)}`);
  }
  parsed = result;

  const cats = parsed.categories;

  // Compute weighted overall if Gemini didn't
  const weights: Record<string, number> = {
    hero: 2,
    layout: 2,
    header: 1.5,
    colors: 1.5,
    hero_: 1,
  };
  let totalScore = 0;
  let totalWeight = 0;
  for (const [key, cat] of Object.entries(cats)) {
    const w = weights[key] ?? 1;
    totalScore += (cat.score ?? 0) * w;
    totalWeight += w;
  }
  const overallScore = parsed.overallScore ?? Math.round(totalScore / totalWeight);

  const lowScoreCategories = Object.entries(cats)
    .filter(([, c]) => c.score < 87)
    .sort(([, a], [, b]) => a.score - b.score)
    .map(([k]) => k);

  return {
    originalUrl,
    cloneUrl,
    overallScore,
    grade: scoreToGrade(overallScore),
    categories: cats,
    criticalMissing: parsed.criticalMissing ?? [],
    topPriorities: parsed.topPriorities ?? [],
    screenshotOriginal: ssOriginal,
    screenshotClone: ssClone,
    needsAutoFix: overallScore < 95,
    lowScoreCategories,
    timestamp: Date.now(),
  };
}

// ── Auto-Fix ───────────────────────────────────────────────────────────────────

const CATEGORY_TO_FILES: Record<string, string[]> = {
  announcementBar: ["layout/theme.liquid"],
  header: ["layout/theme.liquid"],
  footer: ["layout/theme.liquid"],
  colors: ["assets/competitor-clone.css"],
  typography: ["assets/competitor-clone.css"],
  layout: ["assets/competitor-clone.css", "layout/theme.liquid"],
  hero: ["sections/clone-home-hero.liquid"],
  socialProof: ["sections/clone-home-proof.liquid"],
  features: ["sections/clone-home-features.liquid"],
  products: ["sections/clone-home-products.liquid"],
  testimonials: ["sections/clone-home-testimonials.liquid"],
  faq: ["sections/clone-home-faq.liquid"],
  cta: ["sections/clone-home-cta.liquid"],
};

export async function autoFixFromReport(
  report: ComparisonReport,
  currentThemeFiles: Record<string, string>,
  storeUrl: string,
  themeId: string,
): Promise<AutoFixResult> {
  const ai = getGemini();

  // Collect unique files to patch for the lowest-scoring categories
  const fileFixMap = new Map<string, { cats: string[]; gaps: string[]; fixes: string[] }>();

  for (const cat of report.lowScoreCategories.slice(0, 8)) {
    const catReport = report.categories[cat as keyof ComparisonReport["categories"]];
    if (!catReport || catReport.score >= 87) continue;
    const files = CATEGORY_TO_FILES[cat] ?? [];
    for (const file of files) {
      const entry = fileFixMap.get(file) ?? { cats: [], gaps: [], fixes: [] };
      entry.cats.push(cat);
      entry.gaps.push(`[${cat}] ${catReport.gaps}`);
      entry.fixes.push(`[${cat}] ${catReport.fix}`);
      fileFixMap.set(file, entry);
    }
  }

  const patchedFiles: Record<string, string> = {};

  // Fix all files in parallel — each gets its own Gemini call simultaneously
  await Promise.all(
    Array.from(fileFixMap.entries()).map(async ([file, { cats, gaps, fixes }]) => {
      const currentContent = currentThemeFiles[file] ?? "";
      if (!currentContent) return;

      const fixPrompt = `You are an expert Shopify Liquid developer doing pixel-perfect UI matching.

TASK: Fix the Shopify theme file "${file}" so it better matches the original competitor site.

CATEGORIES BEING FIXED: ${cats.join(", ")}

GAPS (what's wrong in the current clone vs original):
${gaps.map((g, i) => `${i + 1}. ${g}`).join("\n")}

SPECIFIC FIXES NEEDED:
${fixes.map((f, i) => `${i + 1}. ${f}`).join("\n")}

CURRENT FILE CONTENT:
${currentContent.slice(0, 7000)}

STRICT RULES:
- Fix ONLY the listed gaps. Keep everything else exactly as-is.
- Boss's Law CTAs MUST be preserved: "instant Donwload pdf", "Follow on youtube", "follow on tiktok"
- All Liquid syntax must remain valid ({% %}, {{ }}, {%- -%})
- All {% schema %} blocks must remain intact and valid JSON
- Do NOT add placeholder text like [Brand Name] or [Description]
- Return the COMPLETE file — not a diff, not a snippet — the entire corrected file

Return ONLY the raw file content, no markdown fences:`;

      const fixResp = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: "image/jpeg", data: report.screenshotOriginal } },
              { text: fixPrompt },
            ],
          },
        ],
        config: { maxOutputTokens: 8192 },
      });

      const fixedContent = (fixResp.text ?? "")
        .trim()
        .replace(/^```(?:html|liquid|css|json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();

      if (fixedContent.length > 200) {
        patchedFiles[file] = fixedContent;
      }
    }),
  );

  if (Object.keys(patchedFiles).length > 0) {
    await pushThemeFiles(storeUrl, themeId, patchedFiles);
  }

  return {
    fixedFiles: Object.keys(patchedFiles),
    patchedFiles,
  };
}
