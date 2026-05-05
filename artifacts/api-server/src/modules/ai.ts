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
    httpOptions: { apiVersion: "", baseUrl },
  });
}

// ── Settings rewrite ──────────────────────────────────────────────────────────

function buildSettingsSystemPrompt(existingSettingsJson: string): string {
  return `You are a Master Copywriter and UX expert specializing in premium US/EU digital product markets.

You will receive:
1. The EXACT current settings_data.json pulled live from a Shopify theme.
2. Scraped competitor store data (copy, colors, branding).

YOUR ONLY JOB IS TO MODIFY THE PROVIDED JSON — NOT CREATE A NEW ONE.

SCHEMA PRESERVATION RULES (absolute, non-negotiable):
- Return the EXACT same JSON structure as the input below.
- Do NOT add any new keys. Do NOT remove any existing keys.
- Do NOT change data types (boolean/number/array/null stay exactly as-is).
- Do NOT change key names or the "current" value or any preset names.
- The ONLY values you may change:
  a) String values representing visible text (headings, descriptions, labels, button text).
  b) String values that are hex color codes (e.g. "#RRGGBB").

COLOR REWRITE RULES:
- Replace ALL hex color values with the competitor's brand colors.
- Primary/accent color → use the competitor's primary color.
- Background colors → use the competitor's background color.
- Text colors → use the competitor's text color.
- Be consistent and comprehensive — update every color scheme entry.

BOSS'S LAW — MANDATORY CTA RULES (non-negotiable, overrides everything):
Every CTA button label MUST use ONLY these exact phrases:
  - "instant Donwload pdf"
  - "Follow on youtube"
  - "follow on tiktok"

OUTPUT RULES:
- Output ONLY the modified JSON object. No markdown, no code fences, no explanation.
- Valid, parseable JSON only.
- Schema must be byte-for-byte identical in structure to the input.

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

  const userMessage = `Competitor store data to inspire the rewrite:

Store: ${scrapedData.storeName}
URL: ${scrapedData.sourceUrl}

BRAND COLORS (apply these to ALL color scheme entries in the settings JSON):
- Primary/Accent: ${scrapedData.colors.primary}
- Secondary: ${scrapedData.colors.secondary}
- Background: ${scrapedData.colors.background}
- Text: ${scrapedData.colors.text}

COPY:
Hero Headline: "${scrapedData.copy.heroHeadline}"
Hero Subheadline: "${scrapedData.copy.heroSubheadline}"
Sub-headlines: ${JSON.stringify(scrapedData.copy.subHeadlines)}
Descriptions: ${JSON.stringify(scrapedData.copy.productDescriptions.slice(0, 3))}
CTAs: ${JSON.stringify(scrapedData.copy.ctaTexts)}

PRODUCT SECTIONS:
${sectionsSnippet}

Return the modified settings_data.json. Same schema, same keys — only text strings and hex colors changed. Apply Boss's Law to all CTAs.`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      { role: "user", parts: [{ text: systemPrompt }] },
      {
        role: "model",
        parts: [{
          text: "Understood. Modifying ONLY text and hex color values, preserving all structure. Applying Boss's Law to CTAs. Returning modified JSON now.",
        }],
      },
      { role: "user", parts: [{ text: userMessage }] },
    ],
    config: { maxOutputTokens: 8192 },
  });

  const cleaned = (response.text ?? "")
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    throw new Error(
      `Gemini returned invalid JSON for settings. Raw (first 500 chars): ${cleaned.slice(0, 500)}`,
    );
  }

  return parsed;
}

// ── Product copy generation ───────────────────────────────────────────────────

export async function generateProductCopy(
  scrapedData: ScrapedData,
): Promise<ProductCopy> {
  const ai = getGeminiClient();

  const bodyContext = scrapedData.copy.fullBodyHtml
    ? `Full product description HTML (primary source):\n${scrapedData.copy.fullBodyHtml.slice(0, 6000)}`
    : `Product descriptions: ${JSON.stringify(scrapedData.copy.productDescriptions)}`;

  const sectionsContext = scrapedData.copy.allSections.length
    ? `\nProduct sections:\n${scrapedData.copy.allSections
        .slice(0, 10)
        .map((s) => `  [${s.heading}]: ${s.body.slice(0, 200)}`)
        .join("\n")}`
    : "";

  const prompt = `You are a Master Copywriter for premium US/EU digital product markets.

Generate a PREMIUM, conversion-optimized Shopify product listing that fully copies the structure, bundle items, and selling points of this competitor product.

Data:
- Store: ${scrapedData.storeName}
- Title: "${scrapedData.copy.heroHeadline}"
- Sub-headline: "${scrapedData.copy.heroSubheadline}"
- Sub-headlines: ${JSON.stringify(scrapedData.copy.subHeadlines)}
- CTAs: ${JSON.stringify(scrapedData.copy.ctaTexts)}
- Pricing: ${JSON.stringify(scrapedData.copy.pricingInfo)}

${bodyContext}
${sectionsContext}

BOSS'S LAW: All CTAs in body_html MUST use exactly "instant Donwload pdf".

COPY EVERYTHING: Reproduce all bundle items, features, benefits, sections. Rich and comprehensive body_html.

Return ONLY valid JSON:
{
  "title": "<punchy benefit-driven title, max 80 chars>",
  "body_html": "<Full rich HTML — use h2, h3, p, ul/li, strong — reproduce ALL sections, bundle items, features — comprehensive — CTAs say 'instant Donwload pdf'>",
  "price": "<numeric price string e.g. '29.99' — first price from data or default '27.00'>"
}

No markdown fences. Raw JSON only.`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: { maxOutputTokens: 8192 },
  });

  const raw = (response.text ?? "")
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: ProductCopy | null = null;

  // ── Attempt 1: standard JSON.parse ──────────────────────────────────────────
  try {
    parsed = JSON.parse(raw) as ProductCopy;
  } catch {
    // Attempt 2: the JSON was truncated — recover each field with regex
    try {
      const titleMatch = raw.match(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/);
      const priceMatch = raw.match(/"price"\s*:\s*"((?:[^"\\]|\\.)*)"/);

      // body_html may be HTML-entity encoded or have a truncated closing quote —
      // grab everything between the first " after "body_html": and the last " before "price"
      const bodyMatch = raw.match(/"body_html"\s*:\s*"([\s\S]*?)"\s*(?:,|\})/);
      // fallback: grab from opening quote to end of string
      const bodyFallbackMatch = raw.match(/"body_html"\s*:\s*"([\s\S]+)/);

      const title = titleMatch?.[1] ?? "";
      const price = priceMatch?.[1] ?? "27.00";
      let body = bodyMatch?.[1] ?? bodyFallbackMatch?.[1] ?? "";

      // Unescape JSON escape sequences
      body = body
        .replace(/\\n/g, "\n")
        .replace(/\\t/g, "\t")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");

      // Decode HTML entities so tags render properly in Shopify
      body = body
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");

      if (title && body.length > 50) {
        parsed = { title, body_html: body, price };
      }
    } catch {
      // ignore — will throw below
    }
  }

  if (!parsed || !parsed.title || !parsed.body_html) {
    throw new Error(
      `Gemini product copy could not be parsed. Raw (first 400): ${raw.slice(0, 400)}`,
    );
  }

  // Decode HTML entities on a clean parse too (Gemini sometimes encodes them)
  parsed.body_html = parsed.body_html
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

  return parsed;
}

// ── CSS override generation ───────────────────────────────────────────────────

export interface BrandingData {
  colors: {
    primary: string;
    secondary: string;
    accent: string;
    background: string;
    textPrimary: string;
  };
  typography: {
    fontFamilies: { primary: string; heading: string };
    fontSizes: { h1: string; h2: string; body: string };
  };
  spacing: { borderRadius: string };
  components: {
    buttonPrimary: { background: string; textColor: string; borderRadius: string };
    buttonSecondary: { background: string; textColor: string; borderRadius: string };
  };
  storeName: string;
  heroHeadline: string;
  heroSubheadline: string;
  animationClasses: string[];
  pageStructure: string;
  computedCSS: string;
}

function hexToRgb(hex: string): string {
  const clean = hex.replace(/^#/, "");
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

export async function generateCSSOverrides(
  branding: BrandingData,
  baseCss: string,
): Promise<string> {
  const ai = getGeminiClient();

  const prompt = `You are an expert Shopify theme developer and CSS engineer.

Your task: Generate a complete CSS override file that transforms a Shopify store to match the competitor's visual design EXACTLY.

COMPETITOR BRAND SYSTEM:
Colors:
  Primary (Red): ${branding.colors.primary}
  Accent (Navy): ${branding.colors.accent}
  Secondary (Light Blue): ${branding.colors.secondary}
  Background: ${branding.colors.background}
  Text: ${branding.colors.textPrimary}

Typography:
  Heading Font: "${branding.typography.fontFamilies.heading}"
  Body Font: "${branding.typography.fontFamilies.primary}"
  H1 size: ${branding.typography.fontSizes.h1}
  H2 size: ${branding.typography.fontSizes.h2}
  Body size: ${branding.typography.fontSizes.body}

Border Radius: ${branding.spacing.borderRadius}

Buttons:
  Primary: bg=${branding.components.buttonPrimary.background}, text=${branding.components.buttonPrimary.textColor}, radius=${branding.components.buttonPrimary.borderRadius}
  Secondary: bg=${branding.components.buttonSecondary.background}, text=${branding.components.buttonSecondary.textColor}

Theme Store Name: "${branding.storeName}"
Hero Headline: "${branding.heroHeadline}"
Hero Sub: "${branding.heroSubheadline}"

Animation classes detected on competitor site:
${branding.animationClasses.slice(0, 20).join(", ")}

Sample of competitor computed CSS:
${branding.computedCSS.slice(0, 2000)}

Sample of the store's current base.css (understand variable names):
${baseCss.slice(0, 3000)}

REQUIREMENTS — Generate a CSS file that:
1. Imports Open Sans from Google Fonts (the body font)
2. Overrides all Shopify Dawn/Debut CSS custom properties (--color-base-text, --color-base-background-1, etc.) with the brand colors as RGB values (e.g. "42, 42, 42" format for Dawn theme variables)
3. Sets the heading and body font families globally
4. Styles buttons to match: dark navy (#001D39) background, white text, 12px border radius for primary buttons
5. Adds a dark navy hero/announcement bar with white text
6. Adds smooth fade-in and slide-up animations: @keyframes fadeInUp + .fade-in-up { animation: fadeInUp 0.6s ease forwards }
7. Adds a pulsing "SALE" badge animation
8. Styles the product page to match: clean white background, large bold navy product title, red price
9. Adds a gradient banner for announcements (navy to dark navy)
10. Makes the header/nav dark navy (#001D39) background with white links
11. Adds hover transitions on all buttons and links
12. Targets Shopify Dawn theme selectors specifically (.shopify-section, .product, .header, etc.)

OUTPUT: Raw CSS only. No explanation, no markdown fences. Valid CSS that loads correctly in a Shopify theme.`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: { maxOutputTokens: 8192 },
  });

  let css = (response.text ?? "").trim();

  // Strip markdown fences if Gemini wrapped it
  css = css
    .replace(/^```css\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (!css || css.length < 50) {
    // Fallback: generate hardcoded override
    css = generateFallbackCSS(branding);
  }

  return css;
}

function generateFallbackCSS(branding: BrandingData): string {
  const primaryRgb = hexToRgb(branding.colors.primary);
  const accentRgb = hexToRgb(branding.colors.accent);
  const bgRgb = hexToRgb(branding.colors.background);
  const textRgb = hexToRgb(branding.colors.textPrimary);

  return `/* Clone Override — auto-generated */
@import url('https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600;700;800&display=swap');

/* CSS custom property overrides (Dawn theme format) */
:root {
  --color-base-text: ${textRgb};
  --color-base-background-1: ${bgRgb};
  --color-base-background-2: ${bgRgb};
  --color-base-solid-button-labels: 255, 255, 255;
  --color-base-outline-button-labels: ${accentRgb};
  --color-base-accent-1: ${primaryRgb};
  --color-base-accent-2: ${accentRgb};
  --font-body-family: 'Open Sans', sans-serif;
  --font-heading-family: 'Open Sans', sans-serif;
  --font-body-weight: 400;
  --font-heading-weight: 800;
  --buttons-radius: 12px;
  --inputs-radius: 6px;
}

body { font-family: 'Open Sans', sans-serif; }
h1, h2, h3, h4 { font-family: 'Open Sans', sans-serif; font-weight: 800; }

/* Header — dark navy */
.header, .site-header, header[role="banner"], .header__inner {
  background-color: ${branding.colors.accent} !important;
}
.header a, .header__heading-link, .header__menu-item {
  color: #ffffff !important;
}

/* Announcement bar */
.announcement-bar, .announcement-bar__message {
  background-color: ${branding.colors.primary} !important;
  color: #ffffff !important;
  font-weight: 700;
}

/* Buttons */
.btn, .button, .shopify-payment-button__button, .product-form__submit,
button[type="submit"], .cart__checkout-button {
  background-color: ${branding.colors.accent} !important;
  color: #ffffff !important;
  border-radius: 12px !important;
  border: none !important;
  font-family: 'Open Sans', sans-serif !important;
  font-weight: 700 !important;
  transition: background-color 0.2s ease, transform 0.2s ease !important;
}
.btn:hover, .button:hover, .product-form__submit:hover {
  background-color: ${branding.colors.primary} !important;
  transform: translateY(-1px);
}

/* Price — red */
.price, .price__regular, .price-item, .product__price {
  color: ${branding.colors.primary} !important;
  font-weight: 800 !important;
}

/* Product title */
.product__title, h1.product-title {
  color: ${branding.colors.accent} !important;
  font-weight: 800 !important;
}

/* Animations */
@keyframes fadeInUp {
  from { opacity: 0; transform: translateY(24px); }
  to   { opacity: 1; transform: translateY(0); }
}
@keyframes pulse-badge {
  0%, 100% { transform: scale(1); }
  50%       { transform: scale(1.08); }
}

.shopify-section { animation: fadeInUp 0.6s ease forwards; }

/* Sale badge */
.badge--sale, [class*="sale"], .product-badge {
  background-color: ${branding.colors.primary} !important;
  color: #ffffff !important;
  animation: pulse-badge 2s ease-in-out infinite;
  border-radius: 4px;
  font-weight: 700;
  padding: 2px 8px;
}

/* Links */
a { color: ${branding.colors.accent}; transition: color 0.2s ease; }
a:hover { color: ${branding.colors.primary}; }

/* Hero / banner sections */
.hero, [class*="hero"], .banner, .slideshow {
  background-color: ${branding.colors.accent} !important;
}
.hero h1, .hero h2, [class*="hero"] h1, [class*="hero"] h2,
.banner h1, .banner h2 {
  color: #ffffff !important;
  font-weight: 800 !important;
}
.hero p, [class*="hero"] p, .banner p {
  color: rgba(255,255,255,0.85) !important;
}
`;
}
