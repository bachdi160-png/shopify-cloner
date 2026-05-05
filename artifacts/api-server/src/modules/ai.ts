import { GoogleGenAI } from "@google/genai";
import type { ScrapedData } from "./scraper.js";

export interface ProductCopy {
  title: string;
  body_html: string;
  price: string;
}

function getGeminiClient() {
  const baseUrl = process.env["AI_INTEGRATIONS_GEMINI_BASE_URL"];
  const apiKey = process.env["AI_INTEGRATIONS_GEMINI_API_KEY"];

  if (!baseUrl || !apiKey) {
    throw new Error(
      "AI_INTEGRATIONS_GEMINI_BASE_URL and AI_INTEGRATIONS_GEMINI_API_KEY must be set.",
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: "",
      baseUrl,
    },
  });
}

function buildSettingsSystemPrompt(existingSettingsJson: string): string {
  return `You are a Master Copywriter and UX expert specializing in premium US/EU digital product markets.

You will receive:
1. The EXACT current settings_data.json pulled live from a Shopify theme.
2. Scraped competitor store data (copy and colors).

YOUR ONLY JOB IS TO MODIFY THE PROVIDED JSON — NOT CREATE A NEW ONE.

SCHEMA PRESERVATION RULES (absolute, non-negotiable):
- You MUST return the EXACT same JSON structure as the input below.
- You MUST NOT add any new keys.
- You MUST NOT remove any existing keys.
- You MUST NOT change any data types (if a value is a boolean, number, array, or null — leave it exactly as-is).
- You MUST NOT change any key names.
- You MUST NOT change the "current" value or any preset names.
- The ONLY values you are allowed to change are:
  a) String values that represent visible text (headings, descriptions, labels, button text).
  b) String values that are hex color codes (e.g. "#RRGGBB" or "#RGB").

REWRITING RULES for text strings:
- Rewrite text to be extremely trustworthy, aggressively conversion-optimized, and premium for a US/EU audience.
- Use power words, social proof language, urgency triggers, and clear value propositions.
- Keep text concise and punchy.

BOSS'S LAW — MANDATORY CTA RULES (non-negotiable, overrides everything):
Every Call-To-Action button label or link text MUST use ONLY these exact phrases, spelled and cased exactly as shown:
  - "instant Donwload pdf"
  - "Follow on youtube"
  - "follow on tiktok"
Do NOT use "Buy Now", "Download PDF", "Get Started", "Shop Now", or any other CTA variant.

OUTPUT RULES:
- Output ONLY the modified JSON object. No markdown, no code fences, no explanation, no extra keys.
- The output must be valid, parseable JSON.
- The output structure must be byte-for-byte identical in schema to the input JSON below.

EXISTING settings_data.json TO MODIFY:
\`\`\`json
${existingSettingsJson}
\`\`\``;
}

export async function generateShopifySettings(
  scrapedData: ScrapedData,
  existingSettingsJson: string,
): Promise<Record<string, unknown>> {
  const ai = getGeminiClient();

  const systemPrompt = buildSettingsSystemPrompt(existingSettingsJson);

  const sectionsSnippet = scrapedData.copy.allSections
    .slice(0, 8)
    .map((s) => `  • ${s.heading}: ${s.body.slice(0, 120)}`)
    .join("\n");

  const userMessage = `Here is the scraped competitor store data to inspire the rewrite:

Store Name: ${scrapedData.storeName}
Source URL: ${scrapedData.sourceUrl}

EXTRACTED COLORS (use these to replace existing hex color values):
- Primary: ${scrapedData.colors.primary}
- Secondary: ${scrapedData.colors.secondary}
- Background: ${scrapedData.colors.background}
- Text: ${scrapedData.colors.text}

EXTRACTED COPY (use this as inspiration for rewriting text strings):
Hero Headline: "${scrapedData.copy.heroHeadline}"
Hero Subheadline: "${scrapedData.copy.heroSubheadline}"
Sub-headlines: ${JSON.stringify(scrapedData.copy.subHeadlines)}
Product Descriptions: ${JSON.stringify(scrapedData.copy.productDescriptions.slice(0, 3))}
CTA Button Texts: ${JSON.stringify(scrapedData.copy.ctaTexts)}
Pricing Info: ${JSON.stringify(scrapedData.copy.pricingInfo)}

PRODUCT SECTIONS:
${sectionsSnippet}

Now return the modified settings_data.json. Remember: same schema, same keys, same structure — only text strings and hex colors changed. Apply Boss's Law to all CTAs.`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      { role: "user", parts: [{ text: systemPrompt }] },
      {
        role: "model",
        parts: [
          {
            text: "Understood. I will modify ONLY the text and color string values in the provided JSON, preserving every key, data type, and structural element exactly. I will apply Boss's Law to all CTAs. Returning the modified JSON now.",
          },
        ],
      },
      { role: "user", parts: [{ text: userMessage }] },
    ],
    config: {
      maxOutputTokens: 8192,
    },
  });

  const responseText = (response.text ?? "").trim();

  const cleaned = responseText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    throw new Error(
      `Gemini returned invalid JSON. Raw response (first 500 chars): ${cleaned.slice(0, 500)}`,
    );
  }

  return parsed;
}

export async function generateProductCopy(
  scrapedData: ScrapedData,
): Promise<ProductCopy> {
  const ai = getGeminiClient();

  // Use the full scraped HTML body if available, otherwise fall back to text snippets
  const bodyContext = scrapedData.copy.fullBodyHtml
    ? `Full product description HTML (use this as the primary source):\n${scrapedData.copy.fullBodyHtml.slice(0, 6000)}`
    : `Product descriptions: ${JSON.stringify(scrapedData.copy.productDescriptions)}`;

  const sectionsContext = scrapedData.copy.allSections.length
    ? `\nProduct sections:\n${scrapedData.copy.allSections
        .slice(0, 10)
        .map((s) => `  [${s.heading}]: ${s.body.slice(0, 200)}`)
        .join("\n")}`
    : "";

  const prompt = `You are a Master Copywriter for premium US/EU digital product markets.

Using the following scraped competitor product data, generate a PREMIUM, conversion-optimized Shopify product listing that copies the full essence, structure, and selling points of the competitor product.

Scraped Data:
- Store: ${scrapedData.storeName}
- URL: ${scrapedData.sourceUrl}
- Main Title: "${scrapedData.copy.heroHeadline}"
- Sub-headline: "${scrapedData.copy.heroSubheadline}"
- Sub-headlines: ${JSON.stringify(scrapedData.copy.subHeadlines)}
- CTA Texts: ${JSON.stringify(scrapedData.copy.ctaTexts)}
- Price info: ${JSON.stringify(scrapedData.copy.pricingInfo)}

${bodyContext}
${sectionsContext}

BOSS'S LAW — MANDATORY: All CTAs in the body_html MUST use exactly "instant Donwload pdf". Never use "Buy Now", "Add to Cart", "Download", or any other phrasing.

COPY ALL CONTENT: Reproduce the full product offering — all bundle items, features, benefits, sections, and selling points — rewritten in premium conversion-optimized English. The body_html should be comprehensive and rich.

Return ONLY a valid JSON object with exactly these three keys:
{
  "title": "<rewritten product title — punchy, benefit-driven, max 80 chars, no quotes inside>",
  "body_html": "<Full rich HTML description — use <h2>, <h3>, <p>, <ul><li>, <strong> tags — reproduce ALL sections, bundle items, features, and selling points from the competitor — comprehensive is better — any CTA links must say 'instant Donwload pdf'>",
  "price": "<numeric price string only, e.g. '29.99' — extract the first numeric price from pricing info, or default to '27.00' if none found>"
}

No markdown fences. No explanation. Raw JSON object only.`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: { maxOutputTokens: 8192 },
  });

  const text = (response.text ?? "")
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: ProductCopy;
  try {
    parsed = JSON.parse(text) as ProductCopy;
  } catch {
    throw new Error(
      `Gemini returned invalid JSON for product copy. Raw (first 400 chars): ${text.slice(0, 400)}`,
    );
  }

  if (!parsed.title || !parsed.body_html || !parsed.price) {
    throw new Error(
      `Gemini product copy is missing required fields. Got: ${JSON.stringify(parsed).slice(0, 300)}`,
    );
  }

  return parsed;
}
