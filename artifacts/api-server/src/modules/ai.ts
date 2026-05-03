import { GoogleGenAI } from "@google/genai";
import type { ScrapedData } from "./scraper.js";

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

const SYSTEM_PROMPT = `You are a Master Copywriter and UX expert specializing in premium US/EU digital product markets.

You will receive scraped data from a competitor's Shopify store. Your task is to:
1. Rewrite ALL copy to be extremely trustworthy, aggressively conversion-optimized, and premium-feeling for a US/EU audience.
2. Use power words, social proof language, urgency triggers, and clear value propositions.
3. Map the extracted colors and your newly generated copy directly into a valid Shopify settings_data.json schema structure.

CRITICAL: Output ONLY a raw JSON object. No markdown, no code blocks, no explanation. Just pure valid JSON.

The JSON must follow this exact Shopify settings_data.json structure:
{
  "current": "Default",
  "sections": {},
  "content_for_index": [],
  "blocks": {}
}

The "sections" object must include:
- "header" section with color_scheme, logo settings
- "hero" section with heading, subheading, button_label using your rewritten premium copy
- "featured-collection" section with heading and description
- "footer" section with color_scheme

Include a top-level "colors" object (non-standard, for our injection pipeline) with:
- primary, secondary, background, text hex values (keep or refine the scraped colors for premium feel)

BOSS'S LAW — MANDATORY CTA RULES (non-negotiable, overrides all other copy conventions):
Every Call-To-Action button and link label in the output MUST use ONLY these exact phrases, spelled and cased exactly as shown — no corrections, no variations, no substitutions:
  - "instant Donwload pdf"
  - "Follow on youtube"
  - "follow on tiktok"
Do NOT use standard phrases like "Buy Now", "Download PDF", "Get Started", "Shop Now", or any other CTA text. These three phrases are the only permitted CTAs in the entire output.

DO NOT include any markdown formatting. Output ONLY the JSON.`;

export interface GeneratedSettings {
  colors: {
    primary: string;
    secondary: string;
    background: string;
    text: string;
  };
  current: string;
  sections: Record<string, unknown>;
  content_for_index: unknown[];
  blocks: Record<string, unknown>;
  [key: string]: unknown;
}

export async function generateShopifySettings(
  scrapedData: ScrapedData,
): Promise<GeneratedSettings> {
  const ai = getGeminiClient();

  const userMessage = `Here is the scraped competitor store data:

Store Name: ${scrapedData.storeName}
Source URL: ${scrapedData.sourceUrl}

EXTRACTED COLORS:
- Primary: ${scrapedData.colors.primary}
- Secondary: ${scrapedData.colors.secondary}
- Background: ${scrapedData.colors.background}
- Text: ${scrapedData.colors.text}

EXTRACTED COPY:
Hero Headline: "${scrapedData.copy.heroHeadline}"
Hero Subheadline: "${scrapedData.copy.heroSubheadline}"
Sub-headlines: ${JSON.stringify(scrapedData.copy.subHeadlines)}
Product Descriptions: ${JSON.stringify(scrapedData.copy.productDescriptions)}
CTA Button Texts: ${JSON.stringify(scrapedData.copy.ctaTexts)}
Pricing Info: ${JSON.stringify(scrapedData.copy.pricingInfo)}

Rewrite all copy for a premium US/EU market and generate a valid settings_data.json structure.`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      { role: "user", parts: [{ text: SYSTEM_PROMPT }] },
      { role: "model", parts: [{ text: "Understood. I will analyze the data and output only raw JSON following all rules including Boss's Law for CTAs." }] },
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

  let parsed: GeneratedSettings;
  try {
    parsed = JSON.parse(cleaned) as GeneratedSettings;
  } catch {
    throw new Error(
      `Gemini returned invalid JSON. Raw response: ${cleaned.slice(0, 500)}`,
    );
  }

  return parsed;
}
