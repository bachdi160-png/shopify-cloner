import { GoogleGenAI } from "@google/genai";
import type { FullSiteScrape } from "./site-scraper.js";

export interface GeneratedThemeFiles {
  "layout/theme.liquid": string;
  "assets/competitor-clone.css": string;
  "sections/clone-home-hero.liquid": string;
  "sections/clone-home-proof.liquid": string;
  "sections/clone-home-features.liquid": string;
  "sections/clone-home-products.liquid": string;
  "sections/clone-home-testimonials.liquid": string;
  "sections/clone-home-faq.liquid": string;
  "sections/clone-home-cta.liquid": string;
  "sections/clone-product-main.liquid": string;
  "templates/index.json": string;
  "templates/product.json": string;
  "locales/en.default.json": string;
}

function getGemini() {
  const baseUrl = process.env["AI_INTEGRATIONS_GEMINI_BASE_URL"];
  const apiKey = process.env["AI_INTEGRATIONS_GEMINI_API_KEY"];
  if (!baseUrl || !apiKey) throw new Error("Gemini env vars not set");
  return new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "", baseUrl } });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function stripScripts(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, "");
}

/** Remap a competitor nav href to an internal store path */
function remapHref(href: string, competitorOrigin: string): string {
  try {
    const url = new URL(href);
    const comp = new URL(competitorOrigin);
    const sameHost =
      url.hostname === comp.hostname ||
      url.hostname === "www." + comp.hostname ||
      comp.hostname === "www." + url.hostname;
    if (sameHost) return url.pathname + (url.search || "") + (url.hash || "") || "/";
  } catch { /* not a URL */ }
  return "/";
}

async function askGemini(
  ai: GoogleGenAI,
  prompt: string,
  screenshot?: string,
): Promise<string> {
  const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
  if (screenshot) {
    parts.push({ inlineData: { mimeType: "image/jpeg", data: screenshot } });
  }
  parts.push({ text: prompt });

  const resp = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [{ role: "user", parts }],
    config: { maxOutputTokens: 8192 },
  });

  return (resp.text ?? "")
    .trim()
    .replace(/^```(?:html|liquid|json|css)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

// ── 1. Layout: theme.liquid ───────────────────────────────────────────────────

async function generateThemeLiquid(_ai: GoogleGenAI, scrape: FullSiteScrape): Promise<string> {
  return buildFallbackThemeLiquid(scrape);
}

// ── 2. CSS ────────────────────────────────────────────────────────────────────

async function generateCSS(ai: GoogleGenAI, scrape: FullSiteScrape): Promise<string> {
  const prompt = `I'm showing you a screenshot of the competitor store's pages (home + product).

Competitor's CSS variables found:
${scrape.homePage.cssVariables.slice(0, 1500)}

Colors: primary=${scrape.homePage.colors.primary}, secondary=${scrape.homePage.colors.secondary}, bg=${scrape.homePage.colors.background}, text=${scrape.homePage.colors.text}
Fonts detected: ${scrape.homePage.fonts.join(", ")}

Generate a comprehensive CSS file that:
1. @import the Google Fonts for: ${scrape.homePage.fonts.filter((f) => f !== "sans-serif" && f !== "serif").slice(0, 2).join(", ") || "Open Sans"}
2. Override Shopify Dawn/Debut CSS custom properties:
   :root { --color-base-text: R,G,B; --color-base-background-1: R,G,B; --color-base-accent-1: R,G,B; etc }
3. Style the header/nav to match competitor (dark navy background if they use it, logo size, nav link colors)
4. Style buttons to match competitor (background, border-radius, hover states)
5. Style the product page (price color, title font/size, layout)
6. Style the announcement bar to match
7. Add animations: fadeInUp, slideIn for sections
8. Use !important where needed to override existing Shopify theme CSS
9. Be comprehensive — target all major Shopify Dawn selectors (.shopify-section, .product, .header, .price, etc.)

Output ONLY raw CSS. No markdown fences. No explanation.`;

  const result = await askGemini(ai, prompt, scrape.homePage.screenshot);
  if (result.length > 100) return result;

  const p = scrape.homePage.colors.primary;
  const a = "#001D39";
  return `@import url('https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600;700;800&display=swap');
:root { --color-base-text: 10,10,10; --color-base-background-1: 255,255,255; --color-base-accent-1: 221,29,29; --color-base-accent-2: 0,29,57; --font-body-family: 'Open Sans',sans-serif; --font-heading-family: 'Open Sans',sans-serif; --buttons-radius: 12px; }
body { font-family: 'Open Sans', sans-serif; }
.header, header[role="banner"] { background-color: ${a} !important; }
.header a, .header__menu-item { color: #fff !important; }
.announcement-bar { background-color: ${p} !important; color: #fff !important; font-weight: 700; }
button[type="submit"], .product-form__submit, .btn, .button { background-color: ${a} !important; color: #fff !important; border-radius: 12px !important; font-weight: 700 !important; }
.price, .price__regular, .price-item { color: ${p} !important; font-weight: 800 !important; }
.product__title, h1.product-title { color: ${a} !important; font-weight: 800 !important; }
@keyframes fadeInUp { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
.shopify-section { animation: fadeInUp 0.5s ease forwards; }`;
}

// ── Hero quality validation ───────────────────────────────────────────────────

const BAD_HERO_WORDS = new Set([
  "menu","home","cart","nav","navigation","close","open","back","header","footer",
  "search","logo","account","login","signup","register","signin",
]);
function geminiHeroHasQualityIssues(liquid: string): boolean {
  const h1Match = liquid.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1Match) {
    const text = h1Match[1].replace(/<[^>]+>/g, "").replace(/{{[^}]+}}/g, "").trim().toLowerCase();
    if (BAD_HERO_WORDS.has(text)) return true;
    if (/[{};]/.test(text) || /\bpx\b/.test(text)) return true;
    if (text.split(/\s+/).length < 2) return true;
  }
  // CSS leaking into rendered content (not inside style tags)
  const bodyWithoutStyle = liquid.replace(/<style[\s\S]*?<\/style>/gi, "");
  if (/\.(header|drawer|heading-link)[^{]*\{[\s\S]{0,200}(justify-self|margin-left|width)\s*:/.test(bodyWithoutStyle)) return true;
  return false;
}

// ── 3. Home hero section ──────────────────────────────────────────────────────

async function generateHomeHero(ai: GoogleGenAI, scrape: FullSiteScrape): Promise<string> {
  const productTitle = scrape.productPage.productTitle && scrape.productPage.productTitle !== "Page not found"
    ? scrape.productPage.productTitle : "";
  const heroHeading = productTitle || scrape.homePage.title?.replace(/[-|–].*/,"").trim() || "India's Most Trusted Medical Learning Platform";

  const prompt = `I'm showing you a screenshot of the competitor store's home page.

The main PRODUCT being sold is: "${heroHeading}"
The hero <h1> MUST use this exact text: "${heroHeading}"
DO NOT use "Menu", "Home", "Nav" or any navigation text as the h1.
DO NOT include raw CSS code (like .header-drawer { ... }) in any visible text.

Home page HERO HTML (first/main section — skip any nav/header):
${stripScripts(scrape.homePage.heroHtml).slice(0, 3000)}

Colors: primary=${scrape.homePage.colors.primary}, bg=${scrape.homePage.colors.background}
Store images: ${scrape.homePage.images.slice(0, 3).join(", ")}

Generate a Shopify LIQUID SECTION file for the home page hero that:
1. Uses <h1>${heroHeading}</h1> — do not change this text
2. Reproduces the competitor's hero layout and colors exactly
3. Includes all styles in a <style> tag at the top
4. CTA button links to /collections/all with text "instant Donwload pdf"
5. Uses the first product image if available
6. Must include valid {% schema %} at the bottom:
{% schema %} { "name": "Clone Home Hero", "settings": [], "presets": [{"name": "Clone Home Hero"}] } {% endschema %}

Output ONLY the raw .liquid section code. No markdown fences. No explanation.`;

  const result = await askGemini(ai, prompt, scrape.homePage.screenshot);
  if (result.length > 100 && result.includes("{%") && !geminiHeroHasQualityIssues(result)) return result;
  return buildFallbackHomeHero(scrape);
}

// ── 4. Home features section ──────────────────────────────────────────────────

async function generateHomeFeatures(ai: GoogleGenAI, scrape: FullSiteScrape): Promise<string> {
  const featureSections = scrape.homePage.sections.slice(1, 4)
    .map((s) => stripScripts(s.html))
    .join("\n\n");

  const prompt = `Generate a Shopify Liquid section for the features/benefits area of a home page.

Competitor's features section HTML:
${featureSections.slice(0, 4000)}

Colors: primary=${scrape.homePage.colors.primary}

Generate a Shopify section that:
1. Reproduces the features/benefits from the competitor
2. Includes all inline styles that match the competitor design
3. Uses competitor's actual content (not placeholders)
4. Has a valid {% schema %} at the bottom:
{% schema %} { "name": "Clone Home Features", "settings": [], "presets": [{"name": "Clone Home Features"}] } {% endschema %}

Output ONLY the raw .liquid section code. No markdown fences.`;

  const result = await askGemini(ai, prompt, scrape.homePage.screenshot);
  if (result.length > 100 && result.includes("{%")) return result;
  return buildFallbackHomeFeatures(scrape);
}

// ── 5. Product main section ───────────────────────────────────────────────────

async function generateProductMain(ai: GoogleGenAI, scrape: FullSiteScrape): Promise<string> {
  const prompt = `I'm showing you a screenshot of the competitor store's product page.

Product page main HTML:
${stripScripts(scrape.productPage.mainHtml).slice(0, 5000)}

Product data from competitor:
- Title: "${scrape.productPage.productTitle}"
- Price: ${scrape.productPage.productPrice}
- Original price: ${scrape.productPage.originalPrice}
- Bundle items (first 10): ${scrape.productPage.bundleItems.slice(0, 10).join(" | ")}
- Product images: ${scrape.productPage.productImages.slice(0, 3).join(", ")}

Generate a Shopify Liquid section for the product page that:
1. Reproduces the competitor's product page layout EXACTLY — same columns, spacing, visual design
2. Uses real Shopify liquid for dynamic data:
   - {{ product.title }}
   - {{ product.price | money }}
   - {{ product.compare_at_price | money }} (crossed out original price)
   - {% for image in product.images %} for image gallery with JS thumbnail switching
   - {% form 'product', product %}...{% endform %} for the add-to-cart form
   - Inside form: <input type="hidden" name="id" value="{{ product.selected_or_first_available_variant.id }}">
   - Submit button text: "instant Donwload pdf" (exact spelling — Boss's Law)
3. Includes a sticky add-to-cart bar that appears on scroll
4. Reproduces the bundle items list using real competitor content
5. Includes all CSS inline in a <style> tag — colors, fonts, layout
6. Includes JavaScript for image gallery (thumbnail click), sticky bar, and countdown timer
7. Has a valid {% schema %} at the bottom:
{% schema %} { "name": "Clone Product Main", "settings": [], "presets": [{"name": "Clone Product Main"}] } {% endschema %}

Output ONLY the raw .liquid section code. No markdown fences.`;

  const result = await askGemini(ai, prompt, scrape.productPage.screenshot);
  if (result.length > 200 && result.includes("{%")) return result;
  return buildFallbackProductSection(scrape);
}

// ── 6. Templates (JSON) ───────────────────────────────────────────────────────

function buildIndexJson(): string {
  return JSON.stringify({
    sections: {
      "clone-home-hero":         { type: "clone-home-hero",         disabled: false, settings: {} },
      "clone-home-proof":        { type: "clone-home-proof",        disabled: false, settings: {} },
      "clone-home-features":     { type: "clone-home-features",     disabled: false, settings: {} },
      "clone-home-products":     { type: "clone-home-products",     disabled: false, settings: {} },
      "clone-home-testimonials": { type: "clone-home-testimonials", disabled: false, settings: {} },
      "clone-home-faq":          { type: "clone-home-faq",          disabled: false, settings: {} },
      "clone-home-cta":          { type: "clone-home-cta",          disabled: false, settings: {} },
    },
    order: [
      "clone-home-hero",
      "clone-home-proof",
      "clone-home-features",
      "clone-home-products",
      "clone-home-testimonials",
      "clone-home-faq",
      "clone-home-cta",
    ],
  }, null, 2);
}

function buildProductJson(): string {
  return JSON.stringify({
    sections: {
      "clone-product-main": { type: "clone-product-main", disabled: false, settings: {} },
    },
    order: ["clone-product-main"],
  }, null, 2);
}

// ── Fallbacks ─────────────────────────────────────────────────────────────────

function accentColor(scrape: FullSiteScrape): string {
  const raw = scrape.homePage.colors.primary;
  return (raw === "#ffffff" || raw === "#fff" || raw === "#f8f9fa" || raw === "#000000") ? "#dd1d1d" : raw;
}

function buildFallbackThemeLiquid(scrape: FullSiteScrape): string {
  const accent = accentColor(scrape);
  const announcement = scrape.homePage.announcement || scrape.productPage.announcement || "🎉 FESTIVAL SALE DAY | Get 80% OFF Now";
  const brandName = scrape.homePage.brandName || scrape.storeName || "";

  // Deduplicate and remap nav links to internal store paths
  const seen = new Set<string>();
  const navLinks = scrape.homePage.navLinks.filter((l) => {
    const key = l.text.toLowerCase().trim();
    if (seen.has(key) || !l.text || l.text.length > 30) return false;
    seen.add(key);
    return true;
  }).slice(0, 8).map((l) => ({
    text: l.text,
    href: remapHref(l.href, scrape.homeUrl),
  }));

  const navHtml = navLinks
    .map((l) => `<a href="${l.href}" class="clone-nav-link">${l.text}</a>`)
    .join("");

  // Footer links
  const footerLinks = navLinks.slice(0, 5)
    .map((l) => `<a href="${l.href}" class="clone-footer-link">${l.text}</a>`)
    .join("");

  // Social media links (scraped or empty)
  const yt = scrape.homePage.socialLinks?.youtube || scrape.productPage.socialLinks?.youtube || "";
  const tt = scrape.homePage.socialLinks?.tiktok || scrape.productPage.socialLinks?.tiktok || "";
  const ig = scrape.homePage.socialLinks?.instagram || scrape.productPage.socialLinks?.instagram || "";

  const socialHtml = [
    yt ? `<a href="${yt}" class="clone-social-btn clone-social-yt" target="_blank" rel="noopener">▶ Follow on YouTube</a>` : "",
    tt ? `<a href="${tt}" class="clone-social-btn clone-social-tt" target="_blank" rel="noopener">♪ Follow on TikTok</a>` : "",
    ig ? `<a href="${ig}" class="clone-social-btn clone-social-ig" target="_blank" rel="noopener">📸 Follow on Instagram</a>` : "",
  ].filter(Boolean).join("\n    ");

  return `<!doctype html>
<html class="no-js" lang="{{ request.locale.iso_code }}">
<head>
  <meta charset="utf-8">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="canonical" href="{{ canonical_url }}">
  <title>{{ page_title }}{% unless page_title contains shop.name %} &ndash; {{ shop.name }}{% endunless %}</title>
  {{ content_for_header }}
  {{ 'competitor-clone.css' | asset_url | stylesheet_tag }}
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600;700;800;900&display=swap');
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; padding: 0; font-family: 'Open Sans', sans-serif; background: #fff; color: #121212; }

    /* ── Announcement bar ── */
    .clone-announcement { background: #001D39; color: #fff; text-align: center; padding: 10px 20px; font-weight: 700; font-size: 14px; letter-spacing: 0.3px; }

    /* ── Header ── */
    .clone-header { background: #fff; border-bottom: 1px solid #e8e8e8; padding: 0 40px; display: flex; align-items: center; justify-content: space-between; min-height: 64px; position: sticky; top: 0; z-index: 200; box-shadow: 0 2px 12px rgba(0,0,0,0.06); }
    .clone-logo { color: #001D39; font-size: 20px; font-weight: 900; text-decoration: none; letter-spacing: -0.5px; display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .clone-logo img { height: 40px; width: auto; }
    .clone-nav { display: flex; align-items: center; gap: 2px; flex-wrap: wrap; }
    .clone-nav-link { color: #001D39; padding: 8px 12px; text-decoration: none; font-weight: 600; font-size: 13.5px; border-radius: 6px; transition: background 0.15s, color 0.15s; white-space: nowrap; }
    .clone-nav-link:hover { background: #f0f4ff; color: ${accent}; }
    .clone-header-actions { display: flex; align-items: center; gap: 14px; flex-shrink: 0; }
    .clone-header-actions a { color: #001D39; text-decoration: none; font-size: 20px; transition: color 0.15s; }
    .clone-header-actions a:hover { color: ${accent}; }
    .clone-cart-count { font-size: 11px; font-weight: 700; background: ${accent}; color: #fff; border-radius: 50%; width: 17px; height: 17px; display: inline-flex; align-items: center; justify-content: center; margin-left: -6px; vertical-align: top; }

    /* ── Mobile menu ── */
    .clone-menu-btn { display: none; background: none; border: none; cursor: pointer; padding: 8px; color: #001D39; font-size: 22px; }
    @media (max-width: 900px) {
      .clone-header { padding: 0 16px; }
      .clone-menu-btn { display: flex; align-items: center; }
      .clone-nav { display: none; position: absolute; top: 100%; left: 0; right: 0; background: #fff; flex-direction: column; align-items: stretch; padding: 8px 0; box-shadow: 0 8px 24px rgba(0,0,0,0.12); border-top: 1px solid #e8e8e8; z-index: 300; }
      .clone-nav.open { display: flex; }
      .clone-nav-link { padding: 14px 24px; border-radius: 0; font-size: 15px; border-bottom: 1px solid #f0f0f0; }
    }

    /* ── Main content ── */
    #MainContent { min-height: 60vh; }

    /* ── Footer ── */
    .clone-footer { background: #001D39; color: #fff; padding: 56px 40px 32px; margin-top: 0; }
    .clone-footer-inner { max-width: 1200px; margin: 0 auto; display: grid; grid-template-columns: 1.5fr 1fr 1fr; gap: 48px; align-items: start; }
    .clone-footer-brand { font-size: 22px; font-weight: 900; margin-bottom: 12px; }
    .clone-footer-desc { font-size: 13px; opacity: 0.7; line-height: 1.7; max-width: 300px; margin-bottom: 20px; }
    .clone-footer-links { display: flex; flex-direction: column; gap: 10px; }
    .clone-footer-link { color: rgba(255,255,255,0.75); text-decoration: none; font-size: 13.5px; transition: color 0.15s; }
    .clone-footer-link:hover { color: #fff; }
    .clone-footer-col-title { font-weight: 800; font-size: 13px; text-transform: uppercase; letter-spacing: 1px; opacity: 0.5; margin-bottom: 16px; }
    .clone-social-btn { display: inline-flex; align-items: center; gap: 8px; padding: 10px 18px; border-radius: 8px; font-size: 13px; font-weight: 700; text-decoration: none; margin-bottom: 10px; transition: opacity 0.15s; }
    .clone-social-btn:hover { opacity: 0.85; }
    .clone-social-yt { background: #ff0000; color: #fff; }
    .clone-social-tt { background: #000; color: #fff; }
    .clone-social-ig { background: linear-gradient(135deg,#f09433,#e6683c,#dc2743,#cc2366,#bc1888); color: #fff; }
    .clone-social-stack { display: flex; flex-direction: column; gap: 8px; }
    .clone-footer-bottom { border-top: 1px solid rgba(255,255,255,0.1); margin-top: 40px; padding-top: 24px; display: flex; align-items: center; justify-content: space-between; font-size: 12px; opacity: 0.5; flex-wrap: wrap; gap: 12px; }
    @media (max-width: 768px) {
      .clone-footer { padding: 40px 20px 24px; }
      .clone-footer-inner { grid-template-columns: 1fr; gap: 32px; }
    }
  </style>
</head>
<body>

<div class="clone-announcement">${announcement}</div>

<header class="clone-header">
  <a href="/" class="clone-logo">
    {%- if settings.logo != blank -%}
      <img src="{{ settings.logo | image_url: height: 40 }}" alt="{{ shop.name }}" width="auto" height="40">
    {%- else -%}
      ${brandName ? brandName : "{{ shop.name }}"}
    {%- endif -%}
  </a>

  <button class="clone-menu-btn" id="cloneMenuBtn" aria-label="Menu">&#9776;</button>

  <nav class="clone-nav" id="cloneNav">${navHtml}</nav>

  <div class="clone-header-actions">
    <a href="/account" title="Account">&#128100;</a>
    <a href="/cart" title="Cart" style="position:relative;">
      &#128722;{% if cart.item_count > 0 %}<span class="clone-cart-count">{{ cart.item_count }}</span>{% endif %}
    </a>
  </div>
</header>

<main id="MainContent" role="main" tabindex="-1">
  {%- if template == 'index' -%}
    {%- section 'clone-home-hero' -%}
    {%- section 'clone-home-proof' -%}
    {%- section 'clone-home-features' -%}
    {%- section 'clone-home-products' -%}
    {%- section 'clone-home-testimonials' -%}
    {%- section 'clone-home-faq' -%}
    {%- section 'clone-home-cta' -%}
  {%- else -%}
    {{ content_for_layout }}
  {%- endif -%}
</main>

<footer class="clone-footer">
  <div class="clone-footer-inner">
    <div>
      <div class="clone-footer-brand">${brandName ? brandName : "{{ shop.name }}"}</div>
      <p class="clone-footer-desc">India's most trusted medical learning platform. Study smarter for MBBS, NEET-PG, USMLE, PLAB &amp; more.</p>
      <div class="clone-social-stack">
        ${socialHtml || `<a href="#" class="clone-social-btn clone-social-yt">▶ Follow on YouTube</a>
        <a href="#" class="clone-social-btn clone-social-tt">♪ Follow on TikTok</a>`}
      </div>
    </div>
    <div>
      <div class="clone-footer-col-title">Quick Links</div>
      <div class="clone-footer-links">${footerLinks || `<a href="/" class="clone-footer-link">Home</a><a href="/collections/all" class="clone-footer-link">All Products</a>`}</div>
    </div>
    <div>
      <div class="clone-footer-col-title">Support</div>
      <div class="clone-footer-links">
        <a href="/pages/faqs" class="clone-footer-link">FAQ</a>
        <a href="/pages/contact" class="clone-footer-link">Contact Us</a>
        <a href="/policies/privacy-policy" class="clone-footer-link">Privacy Policy</a>
        <a href="/policies/refund-policy" class="clone-footer-link">Refund Policy</a>
        <a href="/policies/terms-of-service" class="clone-footer-link">Terms of Service</a>
      </div>
    </div>
  </div>
  <div class="clone-footer-bottom">
    <span>&copy; {{ 'now' | date: '%Y' }} {{ shop.name }}. All rights reserved.</span>
    <span>💳 Secure checkout · ⚡ Instant download · 🛡️ 100% Money Back Guarantee</span>
  </div>
</footer>

<script>
(function() {
  var btn = document.getElementById('cloneMenuBtn');
  var nav = document.getElementById('cloneNav');
  if (btn && nav) {
    btn.addEventListener('click', function() { nav.classList.toggle('open'); });
    document.addEventListener('click', function(e) {
      if (!btn.contains(e.target) && !nav.contains(e.target)) nav.classList.remove('open');
    });
  }
})();
</script>

</body>
</html>`;
}

// ── Fallback hero ─────────────────────────────────────────────────────────────

function buildFallbackHomeHero(scrape: FullSiteScrape): string {
  const rawPrimary = scrape.homePage.colors.primary;
  const accent = (rawPrimary === "#ffffff" || rawPrimary === "#fff" || rawPrimary === "#f8f9fa" || rawPrimary === "#000000") ? "#dd1d1d" : rawPrimary;
  const img = scrape.productPage.productImages[0] || scrape.homePage.images.find((u) => u.includes("product") || u.includes("medical") || u.includes("note") || u.includes("bundle")) || scrape.homePage.images[0] || "";

  const BAD_TITLE_WORDS = new Set([
    "menu","home","cart","search","login","account","nav","navigation","close","open",
    "back","next","prev","shop","store","blog","contact","about","faq","faqs","catalog","collection",
    "skip","skip to content","404","page not found","not found","your cart is empty",
    "cart is empty","empty cart","no products found","error","oops","loading","please wait",
    "close menu","open menu","empty","undefined","null",
  ]);
  const isBadTitle = (s: string): boolean => {
    if (!s || s.length < 5 || s.length > 150) return true;
    const lower = s.toLowerCase().trim();
    if (BAD_TITLE_WORDS.has(lower)) return true;
    if (/[{};]/.test(s) || /\bpx\b/.test(s)) return true;
    if (s.split(/\s+/).length < 2) return true;
    if (/^(header|footer|nav|div|span|img|ul|li|a)\b/i.test(s)) return true;
    // catch "cart is empty", "not found", "page not found" sub-phrases
    if (/\b(cart|empty|not found|404|page not found|error)\b/i.test(lower) && s.split(/\s+/).length < 6) return true;
    return false;
  };
  const heroSection = scrape.homePage.sections.find((s) => !isBadTitle(s.heading));
  // Priority: scraped section heading → product title → page title → hardcoded default
  const titleCandidates = [
    heroSection?.heading,
    scrape.productPage.productTitle,
    scrape.homePage.title?.replace(/[-–|].*/,"").trim(),
  ];
  const title = titleCandidates.find((t) => t && !isBadTitle(t)) || "India's Most Trusted Medical Learning Platform";

  const cleanHtml = (html: string) => html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const rawSubtitle = cleanHtml(heroSection?.html ?? scrape.homePage.sections[1]?.html ?? "").slice(0, 300);
  const looksLikeCSS = /[{};]/.test(rawSubtitle) || /\bpx\b/.test(rawSubtitle) || rawSubtitle.length < 20 || isBadTitle(rawSubtitle.split(/\s+/).slice(0, 4).join(" "));
  const subtitle = looksLikeCSS
    ? "Professionally written, exam-focused notes covering all MBBS subjects. Clear concepts, high-yield facts, and structured content."
    : rawSubtitle.slice(0, 180);

  return `<style>
.clone-hero { background: linear-gradient(160deg, #001D39 0%, #002952 60%, #001D39 100%); color: #fff; padding: 80px 40px 90px; text-align: center; position: relative; overflow: hidden; }
.clone-hero::before { content: ''; position: absolute; inset: 0; background: radial-gradient(ellipse at 70% 50%, rgba(221,29,29,0.1) 0%, transparent 60%); pointer-events: none; }
.clone-hero-inner { max-width: 860px; margin: 0 auto; position: relative; }
.clone-hero-badge { display: inline-block; background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.3); color: #fff; border-radius: 50px; padding: 8px 24px; font-weight: 700; font-size: 0.82rem; letter-spacing: 0.6px; margin-bottom: 28px; text-transform: uppercase; }
.clone-hero h1 { font-size: clamp(2rem, 5.5vw, 3.8rem); font-weight: 900; margin: 0 0 20px; line-height: 1.1; letter-spacing: -1.5px; }
.clone-hero p { font-size: 1.1rem; opacity: 0.85; margin: 0 auto 36px; max-width: 600px; line-height: 1.7; }
.clone-hero-cta { display: inline-flex; align-items: center; gap: 10px; background: ${accent}; color: #fff; padding: 18px 52px; border-radius: 14px; font-size: 1.05rem; font-weight: 800; text-decoration: none; transition: transform 0.2s, box-shadow 0.2s; box-shadow: 0 8px 32px rgba(0,0,0,0.3); }
.clone-hero-cta:hover { transform: translateY(-3px); box-shadow: 0 16px 48px rgba(0,0,0,0.4); }
.clone-hero-img-wrap { margin: 52px auto 0; max-width: 580px; }
.clone-hero-img { width: 100%; border-radius: 20px; box-shadow: 0 48px 100px rgba(0,0,0,0.5); transform: perspective(1200px) rotateX(2deg); transition: transform 0.4s; }
.clone-hero-img:hover { transform: perspective(1200px) rotateX(0deg) scale(1.01); }
.clone-hero-trust { margin-top: 28px; font-size: 0.82rem; opacity: 0.6; letter-spacing: 0.3px; }
.clone-hero-stars { font-size: 1rem; color: #FFD700; margin-right: 6px; }
@media (max-width: 640px) { .clone-hero { padding: 56px 20px 64px; } .clone-hero h1 { letter-spacing: -0.5px; } }
</style>

<section class="clone-hero">
  <div class="clone-hero-inner">
    <div class="clone-hero-badge">Must have for All Medical / MBBS | FMGE | NEXT | USMLE | PLAB | NEET-PG</div>
    <h1>${title}</h1>
    <p>${subtitle}</p>
    <a href="/collections/all" class="clone-hero-cta">instant Donwload pdf &#8594;</a>
    ${img ? `<div class="clone-hero-img-wrap"><img src="${img}" alt="Medical Notes Bundle" class="clone-hero-img" loading="eager"></div>` : ""}
    <p class="clone-hero-trust"><span class="clone-hero-stars">★★★★★</span> Trusted by 50,000+ medical students worldwide &bull; ${scrape.productPage.bundleItems.length > 5 ? scrape.productPage.bundleItems.length : 21} subjects included</p>
  </div>
</section>

{% schema %}
{
  "name": "Clone Home Hero",
  "settings": [],
  "presets": [{"name": "Clone Home Hero"}]
}
{% endschema %}`;
}

// ── Social proof bar ──────────────────────────────────────────────────────────

function buildSocialProofSection(scrape: FullSiteScrape): string {
  const accent = accentColor(scrape);
  const bundleCount = scrape.productPage.bundleItems.length > 5 ? scrape.productPage.bundleItems.length : 21;
  return `<style>
.clone-proof { background: #f8f9fa; border-top: 1px solid #e8e8e8; border-bottom: 1px solid #e8e8e8; padding: 20px 40px; }
.clone-proof-inner { max-width: 1100px; margin: 0 auto; display: flex; align-items: center; justify-content: center; gap: 48px; flex-wrap: wrap; }
.clone-proof-item { display: flex; align-items: center; gap: 12px; }
.clone-proof-icon { font-size: 28px; }
.clone-proof-text strong { display: block; font-size: 1.3rem; font-weight: 900; color: #001D39; }
.clone-proof-text span { font-size: 12px; color: #666; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }
.clone-proof-divider { width: 1px; height: 40px; background: #ddd; }
.clone-proof-stars { color: #FFD700; font-size: 1rem; letter-spacing: 2px; }
@media (max-width: 640px) { .clone-proof { padding: 20px; } .clone-proof-inner { gap: 24px; } .clone-proof-divider { display: none; } }
</style>

<div class="clone-proof">
  <div class="clone-proof-inner">
    <div class="clone-proof-item">
      <div class="clone-proof-icon">👨‍⚕️</div>
      <div class="clone-proof-text"><strong>50,000+</strong><span>Medical Students</span></div>
    </div>
    <div class="clone-proof-divider"></div>
    <div class="clone-proof-item">
      <div class="clone-proof-icon">⭐</div>
      <div class="clone-proof-text">
        <strong><span class="clone-proof-stars">★★★★★</span> 4.9/5</strong>
        <span>Average Rating</span>
      </div>
    </div>
    <div class="clone-proof-divider"></div>
    <div class="clone-proof-item">
      <div class="clone-proof-icon">📚</div>
      <div class="clone-proof-text"><strong>${bundleCount} Subjects</strong><span>Complete Coverage</span></div>
    </div>
    <div class="clone-proof-divider"></div>
    <div class="clone-proof-item">
      <div class="clone-proof-icon">⚡</div>
      <div class="clone-proof-text"><strong>Instant Access</strong><span>Download in Seconds</span></div>
    </div>
    <div class="clone-proof-divider"></div>
    <div class="clone-proof-item">
      <div class="clone-proof-icon">🛡️</div>
      <div class="clone-proof-text"><strong>100% Guaranteed</strong><span>Money Back</span></div>
    </div>
  </div>
</div>

{% schema %}
{
  "name": "Clone Home Proof",
  "settings": [],
  "presets": [{"name": "Clone Home Proof"}]
}
{% endschema %}`;
}

// ── Features section ──────────────────────────────────────────────────────────

function buildFallbackHomeFeatures(scrape: FullSiteScrape): string {
  const accent = accentColor(scrape);

  const NAV_HEADINGS = new Set(["menu","home","cart","search","login","account","nav","navigation","close","open","back","next","prev","shop","store","blog"]);
  const cleanSections = scrape.homePage.sections.filter((s) => {
    const h = s.heading.toLowerCase().trim();
    return !NAV_HEADINGS.has(h) && s.heading.split(/\s+/).length > 1 && !/[{};]/.test(s.heading);
  }).slice(1, 5);

  const defaultFeatures = [
    { icon: "📚", title: "All 21 MBBS Subjects", body: "Complete curriculum coverage including Anatomy, Physiology, Pathology, Pharmacology, Microbiology, Medicine, Surgery and more." },
    { icon: "⚡", title: "Instant PDF Download", body: "Get immediate access after payment. No shipping, no waiting — download all PDFs directly to any device." },
    { icon: "🏆", title: "Exam-Ready Content", body: "High-yield facts structured for MBBS, NEXT, USMLE, PLAB and more. Written by doctors who've passed the exams." },
    { icon: "🔄", title: "Lifetime Access", body: "Buy once, access forever. Free updates whenever we add new content or improve existing notes." },
  ];

  const featureCards = cleanSections.length >= 3
    ? cleanSections.map((s) => {
        const text = s.html.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
        return `<div class="clone-feature-card"><h3>${s.heading}</h3><p>${text || "Premium quality content tailored for medical students."}</p></div>`;
      }).join("")
    : defaultFeatures.map((f) => `<div class="clone-feature-card"><div class="clone-feature-icon">${f.icon}</div><h3>${f.title}</h3><p>${f.body}</p></div>`).join("");

  return `<style>
.clone-features { padding: 80px 40px; background: #fff; }
.clone-features-header { text-align: center; margin-bottom: 56px; }
.clone-features-header h2 { font-size: clamp(1.8rem, 4vw, 2.8rem); font-weight: 900; color: #001D39; margin: 0 0 16px; letter-spacing: -1px; }
.clone-features-header p { font-size: 1.05rem; color: #666; max-width: 560px; margin: 0 auto; line-height: 1.7; }
.clone-features-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 24px; max-width: 1100px; margin: 0 auto; }
.clone-feature-card { background: #f8f9fa; border-radius: 20px; padding: 36px 28px; border-top: 4px solid ${accent}; transition: transform 0.2s, box-shadow 0.2s; }
.clone-feature-card:hover { transform: translateY(-4px); box-shadow: 0 16px 48px rgba(0,0,0,0.08); }
.clone-feature-icon { font-size: 2.2rem; margin-bottom: 16px; }
.clone-feature-card h3 { font-size: 1.1rem; font-weight: 800; color: #001D39; margin: 0 0 10px; }
.clone-feature-card p { font-size: 0.9rem; color: #555; margin: 0; line-height: 1.65; }
@media (max-width: 640px) { .clone-features { padding: 56px 20px; } }
</style>

<section class="clone-features">
  <div class="clone-features-header">
    <h2>Everything You Need in ONE BUNDLE</h2>
    <p>Comprehensive, structured notes designed by doctors for doctors-in-training.</p>
  </div>
  <div class="clone-features-grid">
    ${featureCards}
  </div>
</section>

{% schema %}
{
  "name": "Clone Home Features",
  "settings": [],
  "presets": [{"name": "Clone Home Features"}]
}
{% endschema %}`;
}

// ── Products grid ─────────────────────────────────────────────────────────────

function buildProductsGridSection(scrape: FullSiteScrape): string {
  const accent = accentColor(scrape);
  return `<style>
.clone-products { padding: 80px 40px; background: #f8f9fa; }
.clone-products-header { text-align: center; margin-bottom: 48px; }
.clone-products-header h2 { font-size: clamp(1.8rem, 4vw, 2.6rem); font-weight: 900; color: #001D39; margin: 0 0 12px; letter-spacing: -1px; }
.clone-products-header p { font-size: 1rem; color: #666; max-width: 500px; margin: 0 auto; }
.clone-products-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 24px; max-width: 1100px; margin: 0 auto 40px; }
.clone-product-card { background: #fff; border-radius: 18px; overflow: hidden; box-shadow: 0 2px 16px rgba(0,0,0,0.06); transition: transform 0.2s, box-shadow 0.2s; }
.clone-product-card:hover { transform: translateY(-4px); box-shadow: 0 16px 48px rgba(0,0,0,0.12); }
.clone-product-card-img-wrap { position: relative; aspect-ratio: 4/3; overflow: hidden; }
.clone-product-card-img { width: 100%; height: 100%; object-fit: cover; transition: transform 0.4s; }
.clone-product-card:hover .clone-product-card-img { transform: scale(1.04); }
.clone-product-card-badge { position: absolute; top: 12px; left: 12px; background: ${accent}; color: #fff; font-size: 11px; font-weight: 800; padding: 4px 10px; border-radius: 50px; }
.clone-product-card-body { padding: 20px; }
.clone-product-card-title { font-size: 0.95rem; font-weight: 800; color: #001D39; margin: 0 0 10px; line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.clone-product-card-title a { color: inherit; text-decoration: none; }
.clone-product-card-price { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
.clone-card-price { font-size: 1.15rem; font-weight: 900; color: ${accent}; }
.clone-card-orig { font-size: 0.9rem; color: #aaa; text-decoration: line-through; }
.clone-card-btn { display: block; width: 100%; padding: 12px; background: #001D39; color: #fff; font-size: 0.88rem; font-weight: 700; border: none; border-radius: 10px; cursor: pointer; text-align: center; text-decoration: none; transition: background 0.2s; }
.clone-card-btn:hover { background: ${accent}; }
.clone-products-cta { text-align: center; }
.clone-products-cta a { display: inline-flex; align-items: center; gap: 8px; color: #001D39; font-weight: 700; font-size: 0.95rem; text-decoration: none; border-bottom: 2px solid #001D39; padding-bottom: 2px; transition: color 0.15s, border-color 0.15s; }
.clone-products-cta a:hover { color: ${accent}; border-color: ${accent}; }
@media (max-width: 640px) { .clone-products { padding: 56px 20px; } }
</style>

<section class="clone-products">
  <div class="clone-products-header">
    <h2>Our Medical Study Resources</h2>
    <p>Choose the bundle that fits your exam goals and learning style.</p>
  </div>
  <div class="clone-products-grid">
    {%- assign src_collection = collections['all'] -%}
    {%- for product in src_collection.products limit: 4 -%}
    <div class="clone-product-card">
      <div class="clone-product-card-img-wrap">
        {%- if product.featured_image -%}
          <a href="{{ product.url }}">
            <img class="clone-product-card-img" src="{{ product.featured_image | img_url: '600x600' }}" alt="{{ product.featured_image.alt | escape }}" loading="lazy">
          </a>
        {%- endif -%}
        {%- if product.compare_at_price > product.price -%}
          {%- assign discount_pct = product.compare_at_price | minus: product.price | times: 100 | divided_by: product.compare_at_price -%}
          <div class="clone-product-card-badge">{{ discount_pct }}% OFF</div>
        {%- endif -%}
      </div>
      <div class="clone-product-card-body">
        <div class="clone-product-card-title"><a href="{{ product.url }}">{{ product.title }}</a></div>
        <div class="clone-product-card-price">
          <span class="clone-card-price">{{ product.price | money }}</span>
          {%- if product.compare_at_price > product.price -%}
            <span class="clone-card-orig">{{ product.compare_at_price | money }}</span>
          {%- endif -%}
        </div>
        <a href="{{ product.url }}" class="clone-card-btn">instant Donwload pdf &#8594;</a>
      </div>
    </div>
    {%- endfor -%}
  </div>
  <div class="clone-products-cta">
    <a href="/collections/all">View All Products &#8594;</a>
  </div>
</section>

{% schema %}
{
  "name": "Clone Home Products",
  "settings": [],
  "presets": [{"name": "Clone Home Products"}]
}
{% endschema %}`;
}

// ── Testimonials section ──────────────────────────────────────────────────────

function buildTestimonialsSection(scrape: FullSiteScrape): string {
  const accent = accentColor(scrape);

  const defaultReviews = [
    { author: "Priya S.", text: "These notes saved my NEET-PG prep completely. Incredibly detailed yet easy to understand. Every subject is covered perfectly.", rating: 5 },
    { author: "Rahul M.", text: "Best investment I made for MBBS. The PDFs are beautifully structured and the instant download worked perfectly within seconds.", rating: 5 },
    { author: "Dr. Anjali K.", text: "I used these notes for USMLE Step 1 alongside First Aid. The high-yield facts and diagrams are outstanding. Highly recommend!", rating: 5 },
    { author: "Vikram T.", text: "Passed PLAB 2 with flying colors. The clinical notes are exactly what you need — concise, accurate, and exam-focused.", rating: 5 },
    { author: "Shreya P.", text: "21 subjects in one bundle at this price? Unbelievable value. The pharmacology and pathology sections alone are worth it.", rating: 5 },
    { author: "Arjun N.", text: "Downloaded in seconds, printed perfectly, and the content quality is top notch. My whole class uses these now!", rating: 5 },
  ];

  const reviews = (scrape.homePage.reviews?.length >= 3 ? scrape.homePage.reviews : scrape.productPage.reviews?.length >= 3 ? scrape.productPage.reviews : []).length >= 3
    ? (scrape.homePage.reviews?.length >= 3 ? scrape.homePage.reviews : scrape.productPage.reviews).slice(0, 6)
    : defaultReviews;

  const reviewCards = reviews.map((r) => {
    const stars = "★".repeat(r.rating) + "☆".repeat(Math.max(0, 5 - r.rating));
    return `<div class="clone-review-card">
      <div class="clone-review-stars">${stars}</div>
      <p class="clone-review-text">"${r.text}"</p>
      <div class="clone-review-author">— ${r.author}</div>
    </div>`;
  }).join("");

  return `<style>
.clone-testimonials { padding: 80px 40px; background: #001D39; color: #fff; }
.clone-testimonials-header { text-align: center; margin-bottom: 56px; }
.clone-testimonials-header h2 { font-size: clamp(1.8rem, 4vw, 2.6rem); font-weight: 900; margin: 0 0 12px; letter-spacing: -1px; }
.clone-testimonials-header p { font-size: 1rem; opacity: 0.7; max-width: 500px; margin: 0 auto; }
.clone-testimonials-header .clone-overall { margin-top: 16px; font-size: 0.9rem; opacity: 0.9; }
.clone-testimonials-header .clone-overall-stars { color: #FFD700; font-size: 1.3rem; letter-spacing: 3px; }
.clone-reviews-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 24px; max-width: 1100px; margin: 0 auto; }
.clone-review-card { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.12); border-radius: 16px; padding: 28px; transition: background 0.2s; }
.clone-review-card:hover { background: rgba(255,255,255,0.12); }
.clone-review-stars { color: #FFD700; font-size: 1rem; letter-spacing: 2px; margin-bottom: 14px; }
.clone-review-text { font-size: 0.92rem; line-height: 1.7; opacity: 0.9; margin: 0 0 16px; font-style: italic; }
.clone-review-author { font-size: 0.85rem; font-weight: 700; opacity: 0.7; }
@media (max-width: 640px) { .clone-testimonials { padding: 56px 20px; } }
</style>

<section class="clone-testimonials">
  <div class="clone-testimonials-header">
    <h2>What Our Students Say</h2>
    <p>Join thousands of medical students who've already transformed their studies.</p>
    <div class="clone-overall"><span class="clone-overall-stars">★★★★★</span> 4.9/5 from 2,000+ verified reviews</div>
  </div>
  <div class="clone-reviews-grid">
    ${reviewCards}
  </div>
</section>

{% schema %}
{
  "name": "Clone Home Testimonials",
  "settings": [],
  "presets": [{"name": "Clone Home Testimonials"}]
}
{% endschema %}`;
}

// ── FAQ section ───────────────────────────────────────────────────────────────

function buildFAQSection(scrape: FullSiteScrape): string {
  const defaultFaqs = [
    { q: "How do I receive my notes after purchase?", a: "As soon as your payment is confirmed, you'll receive an automated email with your instant download link. You can download all PDFs immediately — no waiting, no shipping." },
    { q: "What devices can I use to read the notes?", a: "Our PDFs work on any device — smartphone, tablet, laptop, or desktop. You can also print them for offline study." },
    { q: "Are these notes suitable for USMLE and PLAB?", a: "Yes! Our notes are designed for international medical exams including USMLE Step 1 & 2, PLAB 1 & 2, FMGE, NEXT, and all major MBBS university exams." },
    { q: "What subjects are covered?", a: `All ${scrape.productPage.bundleItems.length > 5 ? scrape.productPage.bundleItems.length : 21} core medical subjects are covered including Anatomy, Physiology, Biochemistry, Pathology, Pharmacology, Microbiology, Forensic Medicine, ENT, Ophthalmology, Medicine, Surgery, Obstetrics, Gynaecology, Paediatrics, and more.` },
    { q: "Do you offer a money-back guarantee?", a: "Yes! We offer a 100% money-back guarantee. If you're not satisfied with the quality of our notes for any reason, contact us within 30 days for a full refund — no questions asked." },
    { q: "Can I share the notes with classmates?", a: "The license is for individual use only. However, the low price makes it affordable for every student. Please purchase separate copies for classmates." },
  ];

  const scrapedFaqs = (scrape.homePage.faqs?.length || 0) >= 3 ? scrape.homePage.faqs : (scrape.productPage.faqs?.length || 0) >= 3 ? scrape.productPage.faqs : [];
  const faqs = (scrapedFaqs.length >= 3 ? scrapedFaqs : defaultFaqs).slice(0, 8);

  const faqItems = faqs.map((f, i) => `
    <div class="clone-faq-item" id="faq-${i}">
      <button class="clone-faq-question" onclick="cloneFAQToggle(${i})">
        <span>${f.q}</span>
        <span class="clone-faq-icon">+</span>
      </button>
      <div class="clone-faq-answer">
        <div class="clone-faq-answer-inner">${f.a}</div>
      </div>
    </div>`).join("");

  return `<style>
.clone-faq { padding: 80px 40px; background: #fff; }
.clone-faq-header { text-align: center; margin-bottom: 48px; }
.clone-faq-header h2 { font-size: clamp(1.8rem, 4vw, 2.6rem); font-weight: 900; color: #001D39; margin: 0 0 12px; letter-spacing: -1px; }
.clone-faq-header p { font-size: 1rem; color: #666; max-width: 500px; margin: 0 auto; }
.clone-faq-list { max-width: 760px; margin: 0 auto; }
.clone-faq-item { border: 1px solid #e8e8e8; border-radius: 12px; margin-bottom: 12px; overflow: hidden; transition: box-shadow 0.2s; }
.clone-faq-item.open { box-shadow: 0 4px 24px rgba(0,0,0,0.08); }
.clone-faq-question { display: flex; align-items: center; justify-content: space-between; gap: 16px; width: 100%; background: none; border: none; padding: 20px 24px; text-align: left; font-size: 0.97rem; font-weight: 700; color: #001D39; cursor: pointer; font-family: inherit; transition: background 0.15s; }
.clone-faq-question:hover { background: #f8f9fa; }
.clone-faq-icon { font-size: 1.4rem; font-weight: 300; flex-shrink: 0; transition: transform 0.25s; color: #001D39; }
.clone-faq-item.open .clone-faq-icon { transform: rotate(45deg); }
.clone-faq-answer { max-height: 0; overflow: hidden; transition: max-height 0.3s ease; }
.clone-faq-item.open .clone-faq-answer { max-height: 300px; }
.clone-faq-answer-inner { padding: 0 24px 20px; font-size: 0.92rem; line-height: 1.75; color: #555; }
@media (max-width: 640px) { .clone-faq { padding: 56px 20px; } .clone-faq-question { padding: 16px 18px; } }
</style>

<section class="clone-faq">
  <div class="clone-faq-header">
    <h2>Frequently Asked Questions</h2>
    <p>Everything you need to know before purchasing.</p>
  </div>
  <div class="clone-faq-list">
    ${faqItems}
  </div>
</section>

<script>
function cloneFAQToggle(idx) {
  var item = document.getElementById('faq-' + idx);
  if (!item) return;
  var isOpen = item.classList.contains('open');
  document.querySelectorAll('.clone-faq-item').forEach(function(i) { i.classList.remove('open'); });
  if (!isOpen) item.classList.add('open');
}
</script>

{% schema %}
{
  "name": "Clone Home FAQ",
  "settings": [],
  "presets": [{"name": "Clone Home FAQ"}]
}
{% endschema %}`;
}

// ── CTA Banner — Boss's Law ───────────────────────────────────────────────────

function buildCTABannerSection(scrape: FullSiteScrape): string {
  const accent = accentColor(scrape);
  const yt = scrape.homePage.socialLinks?.youtube || scrape.productPage.socialLinks?.youtube || "#";
  const tt = scrape.homePage.socialLinks?.tiktok || scrape.productPage.socialLinks?.tiktok || "#";

  return `<style>
.clone-cta-banner { background: linear-gradient(135deg, #001D39 0%, #00326e 100%); color: #fff; padding: 80px 40px; text-align: center; }
.clone-cta-inner { max-width: 800px; margin: 0 auto; }
.clone-cta-banner h2 { font-size: clamp(1.8rem, 4vw, 2.8rem); font-weight: 900; margin: 0 0 16px; letter-spacing: -1px; }
.clone-cta-banner p { font-size: 1.05rem; opacity: 0.8; margin: 0 auto 40px; max-width: 560px; line-height: 1.7; }
.clone-cta-buttons { display: flex; align-items: center; justify-content: center; gap: 16px; flex-wrap: wrap; margin-bottom: 40px; }
.clone-cta-main { display: inline-flex; align-items: center; gap: 10px; background: ${accent}; color: #fff; padding: 18px 48px; border-radius: 14px; font-size: 1.05rem; font-weight: 800; text-decoration: none; transition: transform 0.2s, box-shadow 0.2s; box-shadow: 0 8px 32px rgba(0,0,0,0.3); }
.clone-cta-main:hover { transform: translateY(-3px); box-shadow: 0 16px 48px rgba(0,0,0,0.4); }
.clone-cta-social { display: flex; align-items: center; justify-content: center; gap: 12px; flex-wrap: wrap; }
.clone-cta-social-btn { display: inline-flex; align-items: center; gap: 8px; padding: 12px 24px; border-radius: 10px; font-size: 0.92rem; font-weight: 700; text-decoration: none; transition: transform 0.15s, opacity 0.15s; }
.clone-cta-social-btn:hover { transform: translateY(-2px); opacity: 0.9; }
.clone-cta-yt { background: #ff0000; color: #fff; }
.clone-cta-tt { background: #000; color: #fff; }
.clone-cta-divider { font-size: 0.8rem; opacity: 0.5; margin-top: 24px; }
@media (max-width: 640px) { .clone-cta-banner { padding: 56px 20px; } .clone-cta-main { width: 100%; justify-content: center; } }
</style>

<section class="clone-cta-banner">
  <div class="clone-cta-inner">
    <h2>Ready to Ace Your Medical Exams?</h2>
    <p>Join 50,000+ medical students who study smarter with our comprehensive notes. Get instant access today.</p>
    <div class="clone-cta-buttons">
      <a href="/collections/all" class="clone-cta-main">instant Donwload pdf &#8594;</a>
    </div>
    <div class="clone-cta-social">
      <a href="${yt}" class="clone-cta-social-btn clone-cta-yt" target="_blank" rel="noopener">▶ Follow on YouTube</a>
      <a href="${tt}" class="clone-cta-social-btn clone-cta-tt" target="_blank" rel="noopener">♪ Follow on TikTok</a>
    </div>
    <div class="clone-cta-divider">⭐⭐⭐⭐⭐ Rated 4.9/5 by 2,000+ students &bull; 100% Money Back Guarantee</div>
  </div>
</section>

{% schema %}
{
  "name": "Clone Home CTA",
  "settings": [],
  "presets": [{"name": "Clone Home CTA"}]
}
{% endschema %}`;
}

// ── Product main section (upgraded) ──────────────────────────────────────────

function buildFallbackProductSection(scrape: FullSiteScrape): string {
  const accent = accentColor(scrape);
  const bundleItems = scrape.productPage.bundleItems.slice(0, 30);

  const bundleHtml = bundleItems.length > 0
    ? `<ul class="clone-bundle-list">${bundleItems.map((item) => `<li>✅ ${item}</li>`).join("")}</ul>`
    : "";

  return `<style>
.clone-product-wrap { max-width: 1120px; margin: 0 auto; padding: 48px 24px; display: grid; grid-template-columns: 1fr 1fr; gap: 56px; align-items: start; }
@media (max-width: 768px) { .clone-product-wrap { grid-template-columns: 1fr; gap: 32px; padding: 24px 16px; } }

/* Gallery */
.clone-gallery { position: sticky; top: 80px; }
.clone-main-img-wrap { border-radius: 20px; overflow: hidden; background: #f8f9fa; margin-bottom: 12px; aspect-ratio: 4/3; display: flex; align-items: center; justify-content: center; }
.clone-main-img { width: 100%; height: 100%; object-fit: contain; transition: opacity 0.25s; }
.clone-thumbs { display: flex; gap: 10px; flex-wrap: wrap; }
.clone-thumb { width: 72px; height: 72px; object-fit: cover; border-radius: 10px; cursor: pointer; border: 2px solid transparent; transition: border-color 0.15s, transform 0.15s; }
.clone-thumb:hover { transform: scale(1.05); }
.clone-thumb.clone-thumb-active { border-color: ${accent}; }

/* Product info */
.clone-product-info {}
.clone-product-title { font-size: clamp(1.5rem, 2.8vw, 2.1rem); font-weight: 900; color: #001D39; line-height: 1.2; margin: 0 0 12px; }
.clone-stars-row { display: flex; align-items: center; gap: 10px; margin-bottom: 16px; }
.clone-stars { color: #FFD700; font-size: 1.05rem; letter-spacing: 1px; }
.clone-rating-text { font-size: 0.85rem; color: #666; }
.clone-price-block { display: flex; align-items: center; gap: 14px; margin-bottom: 20px; flex-wrap: wrap; }
.clone-price-sale { font-size: 2rem; font-weight: 900; color: ${accent}; }
.clone-price-orig { font-size: 1.2rem; color: #aaa; text-decoration: line-through; }
.clone-badge-sale { background: ${accent}; color: #fff; font-size: 0.8rem; font-weight: 800; padding: 5px 14px; border-radius: 50px; }

/* Urgency */
.clone-urgency { background: #fff8e1; border: 1px solid #ffe082; border-radius: 10px; padding: 12px 18px; margin-bottom: 20px; font-size: 0.88rem; color: #856404; display: flex; align-items: center; gap: 10px; }
.clone-countdown { font-weight: 900; font-size: 1.1rem; font-variant-numeric: tabular-nums; letter-spacing: 2px; }

/* Add to cart */
.clone-add-to-cart-wrap { margin-bottom: 16px; }
.clone-add-to-cart { display: block; width: 100%; padding: 18px; background: #001D39; color: #fff; font-size: 1.1rem; font-weight: 800; border: none; border-radius: 12px; cursor: pointer; text-align: center; transition: background 0.2s, transform 0.1s; font-family: inherit; }
.clone-add-to-cart:hover { background: ${accent}; transform: translateY(-1px); }
.clone-add-to-cart:active { transform: translateY(0); }

/* Download note */
.clone-download-note { background: #f0fdf4; border: 1px solid #86efac; border-radius: 10px; padding: 14px 18px; margin-bottom: 20px; font-size: 0.88rem; color: #166534; line-height: 1.6; }

/* Badges */
.clone-trust-badges { display: flex; align-items: center; justify-content: center; gap: 20px; margin-bottom: 24px; flex-wrap: wrap; }
.clone-trust-badge { display: flex; align-items: center; gap: 6px; font-size: 0.8rem; color: #555; font-weight: 600; }
.clone-trust-badge-icon { font-size: 1.1rem; }

/* Bundle list */
.clone-bundle-list { list-style: none; margin: 0 0 24px; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 5px 12px; }
.clone-bundle-list li { font-size: 0.85rem; color: #333; padding: 3px 0; }
@media (max-width: 480px) { .clone-bundle-list { grid-template-columns: 1fr; } }

/* Sticky CTA bar */
.clone-sticky-cta { position: fixed; bottom: 0; left: 0; right: 0; background: #001D39; color: #fff; padding: 14px 24px; display: none; align-items: center; justify-content: space-between; gap: 16px; z-index: 999; box-shadow: 0 -4px 24px rgba(0,0,0,0.2); }
.clone-sticky-cta-title { font-size: 0.9rem; font-weight: 700; flex: 1; }
.clone-sticky-cta-price { font-size: 1.1rem; font-weight: 900; color: ${accent}; white-space: nowrap; }
.clone-sticky-cta-btn { background: ${accent}; color: #fff; border: none; border-radius: 10px; padding: 12px 28px; font-size: 0.9rem; font-weight: 800; cursor: pointer; white-space: nowrap; font-family: inherit; }
@media (max-width: 640px) { .clone-sticky-cta { flex-wrap: wrap; } .clone-sticky-cta-title { display: none; } }
</style>

<!-- Sticky CTA bar -->
<div class="clone-sticky-cta" id="cloneStickyBar">
  <div class="clone-sticky-cta-title">{{ product.title }}</div>
  <div class="clone-sticky-cta-price">{{ product.price | money }}</div>
  <button class="clone-sticky-cta-btn" onclick="document.querySelector('.clone-add-to-cart').click()">instant Donwload pdf</button>
</div>

<div class="clone-product-wrap">
  <!-- Left: Gallery -->
  <div class="clone-gallery">
    <div class="clone-main-img-wrap">
      {%- if product.images.size > 0 -%}
        <img id="cloneMainImg" class="clone-main-img" src="{{ product.images[0] | img_url: 'master' }}" alt="{{ product.images[0].alt | escape }}" loading="eager">
      {%- endif -%}
    </div>
    <div class="clone-thumbs">
      {%- for image in product.images limit: 8 -%}
        <img class="clone-thumb{% if forloop.first %} clone-thumb-active{% endif %}"
          src="{{ image | img_url: '160x160' }}"
          data-full="{{ image | img_url: 'master' }}"
          alt="{{ image.alt | escape }}"
          loading="lazy"
          onclick="cloneThumb(this)">
      {%- endfor -%}
    </div>
  </div>

  <!-- Right: Info -->
  <div class="clone-product-info">
    <h1 class="clone-product-title">{{ product.title }}</h1>

    <div class="clone-stars-row">
      <span class="clone-stars">★★★★★</span>
      <span class="clone-rating-text">4.9/5 &bull; 2,000+ reviews</span>
    </div>

    <div class="clone-price-block">
      <span class="clone-price-sale">{{ product.price | money }}</span>
      {%- if product.compare_at_price > product.price -%}
        <span class="clone-price-orig">{{ product.compare_at_price | money }}</span>
        {%- assign discount = product.compare_at_price | minus: product.price | times: 100 | divided_by: product.compare_at_price -%}
        <span class="clone-badge-sale">{{ discount }}% OFF</span>
      {%- endif -%}
    </div>

    <div class="clone-urgency" id="cloneUrgency">
      ⏰ Sale ends in: <span class="clone-countdown" id="cloneCountdown">00:00:00</span>
    </div>

    <div class="clone-add-to-cart-wrap" id="cloneATCWrap">
      {% form 'product', product %}
        <input type="hidden" name="id" value="{{ product.selected_or_first_available_variant.id }}">
        <button type="submit" class="clone-add-to-cart" name="add">instant Donwload pdf</button>
      {% endform %}
    </div>

    <div class="clone-download-note">
      📧 As soon as your payment is completed, you'll receive an <strong>instant download link</strong> on your email. Access all PDFs immediately — no waiting.
    </div>

    <div class="clone-trust-badges">
      <div class="clone-trust-badge"><span class="clone-trust-badge-icon">🛡️</span> 100% Money Back</div>
      <div class="clone-trust-badge"><span class="clone-trust-badge-icon">🔒</span> Secure Checkout</div>
      <div class="clone-trust-badge"><span class="clone-trust-badge-icon">⚡</span> Instant Download</div>
      <div class="clone-trust-badge"><span class="clone-trust-badge-icon">📱</span> Any Device</div>
    </div>

    ${bundleHtml || `{% if product.description != blank %}<div style="margin-top:16px;font-size:0.9rem;color:#444;line-height:1.7;">{{ product.description }}</div>{% endif %}`}
  </div>
</div>

<script>
// Image gallery
function cloneThumb(thumb) {
  var main = document.getElementById('cloneMainImg');
  if (main) { main.style.opacity = '0.6'; setTimeout(function() { main.src = thumb.getAttribute('data-full'); main.style.opacity = '1'; }, 150); }
  document.querySelectorAll('.clone-thumb').forEach(function(t) { t.classList.remove('clone-thumb-active'); });
  thumb.classList.add('clone-thumb-active');
}

// Countdown timer (resets daily at midnight)
(function() {
  function update() {
    var now = new Date(), midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    var diff = midnight - now;
    var h = Math.floor(diff / 3600000), m = Math.floor((diff % 3600000) / 60000), s = Math.floor((diff % 60000) / 1000);
    var el = document.getElementById('cloneCountdown');
    if (el) el.textContent = (h<10?'0':'') + h + ':' + (m<10?'0':'') + m + ':' + (s<10?'0':'') + s;
  }
  update(); setInterval(update, 1000);
})();

// Sticky add-to-cart bar
(function() {
  var atc = document.getElementById('cloneATCWrap');
  var bar = document.getElementById('cloneStickyBar');
  if (!atc || !bar) return;
  window.addEventListener('scroll', function() {
    var rect = atc.getBoundingClientRect();
    bar.style.display = rect.bottom < 0 ? 'flex' : 'none';
  }, { passive: true });
})();
</script>

{% schema %}
{
  "name": "Clone Product Main",
  "settings": [],
  "presets": [{"name": "Clone Product Main"}]
}
{% endschema %}`;
}

// ── Locale file — Boss's Law CTA overrides ────────────────────────────────────

function buildLocaleJson(): string {
  return JSON.stringify({
    general: { title_tag: "{{ page_title }} – {{ shop.name }}" },
    products: {
      product: {
        add_to_cart: "instant Donwload pdf",
        buy_it_now: "instant Donwload pdf",
        sold_out: "Sold Out",
        unavailable: "Unavailable",
      },
    },
    cart: {
      general: { title: "Your Cart", checkout: "Checkout" },
    },
  }, null, 2);
}

// ── Main export ───────────────────────────────────────────────────────────────

export async function generateThemeFiles(scrape: FullSiteScrape): Promise<GeneratedThemeFiles> {
  const ai = getGemini();

  // Run AI generation in parallel (5 concurrent Gemini calls)
  const [themeLiquid, css, homeHero, homeFeatures, productMain] = await Promise.all([
    generateThemeLiquid(ai, scrape),
    generateCSS(ai, scrape),
    generateHomeHero(ai, scrape),
    generateHomeFeatures(ai, scrape),
    generateProductMain(ai, scrape),
  ]);

  // Hardcoded sections (no AI needed — scraped data or rich defaults)
  const socialProof     = buildSocialProofSection(scrape);
  const productsGrid    = buildProductsGridSection(scrape);
  const testimonials    = buildTestimonialsSection(scrape);
  const faq             = buildFAQSection(scrape);
  const ctaBanner       = buildCTABannerSection(scrape);

  return {
    "layout/theme.liquid":                themeLiquid,
    "assets/competitor-clone.css":        css,
    "sections/clone-home-hero.liquid":    homeHero,
    "sections/clone-home-proof.liquid":   socialProof,
    "sections/clone-home-features.liquid": homeFeatures,
    "sections/clone-home-products.liquid": productsGrid,
    "sections/clone-home-testimonials.liquid": testimonials,
    "sections/clone-home-faq.liquid":     faq,
    "sections/clone-home-cta.liquid":     ctaBanner,
    "sections/clone-product-main.liquid": productMain,
    "templates/index.json":               buildIndexJson(),
    "templates/product.json":             buildProductJson(),
    "locales/en.default.json":            buildLocaleJson(),
  };
}
