import { GoogleGenAI } from "@google/genai";
import type { FullSiteScrape } from "./site-scraper.js";

export interface GeneratedThemeFiles {
  "layout/theme.liquid": string;
  "assets/competitor-clone.css": string;
  "sections/clone-home-hero.liquid": string;
  "sections/clone-home-features.liquid": string;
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

// theme.liquid is ALWAYS hardcoded — AI consistently truncates HTML mid-tag.
// The fallback is higher quality: scraped nav, colors, announcement, valid structure.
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

  const result = await askGemini(
    ai,
    prompt,
    scrape.homePage.screenshot,
  );

  if (result.length > 100) return result;

  // Fallback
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

// ── 3. Home hero section ──────────────────────────────────────────────────────

async function generateHomeHero(ai: GoogleGenAI, scrape: FullSiteScrape): Promise<string> {
  const prompt = `I'm showing you a screenshot of the competitor store's home page.

Home page HERO HTML (first/main section):
${stripScripts(scrape.homePage.heroHtml).slice(0, 4000)}

Competitor announcement: "${scrape.homePage.announcement}"
Colors: primary=${scrape.homePage.colors.primary}, bg=${scrape.homePage.colors.background}
Store images found: ${scrape.homePage.images.slice(0, 3).join(", ")}

Generate a Shopify LIQUID SECTION file for the home page hero that:
1. Reproduces the competitor's hero EXACTLY — same layout, colors, text, visual design
2. Uses the competitor's actual hero HTML as the base (adapt it)
3. Replaces text with actual competitor copy (NOT generic placeholders)
4. Includes all styles inline (<style> tag at the top of the section)
5. Links the main CTA button to the product collection
6. If there are images in the hero, reference the first product image or use competitor image URLs
7. Must include a valid {% schema %} block at the bottom:
{% schema %} { "name": "Clone Home Hero", "settings": [], "presets": [{"name": "Clone Home Hero"}] } {% endschema %}

Output ONLY the raw .liquid section code. No explanation. No markdown fences.`;

  const result = await askGemini(ai, prompt, scrape.homePage.screenshot);
  
  if (result.length > 100 && result.includes("{%")) return result;
  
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
   - {% for image in product.images %} for image gallery
   - {% form 'product', product %}...{% endform %} for the add-to-cart form
   - Inside form: <input type="hidden" name="id" value="{{ product.selected_or_first_available_variant.id }}">
   - Submit button text: "instant Donwload pdf" (exact spelling — Boss's Law)
3. Reproduces the bundle items list using real competitor content
4. Includes all CSS inline in a <style> tag — colors, fonts, layout
5. Has a valid {% schema %} at the bottom:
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
      "clone-home-hero": { type: "clone-home-hero", disabled: false, settings: {} },
      "clone-home-features": { type: "clone-home-features", disabled: false, settings: {} },
    },
    order: ["clone-home-hero", "clone-home-features"],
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

function buildFallbackThemeLiquid(scrape: FullSiteScrape): string {
  // Determine accent color — if primary looks like white/light, use dark navy
  const rawPrimary = scrape.homePage.colors.primary;
  const accent = (rawPrimary === "#ffffff" || rawPrimary === "#fff" || rawPrimary === "#f8f9fa") ? "#dd1d1d" : rawPrimary;
  const announcement = scrape.homePage.announcement || scrape.productPage.announcement || "🎉 FESTIVAL SALE DAY | Get 80% OFF Now";

  // Deduplicate nav links, skip footer/social links
  const seen = new Set<string>();
  const navLinks = scrape.homePage.navLinks.filter((l) => {
    const key = l.text.toLowerCase().trim();
    if (seen.has(key) || !l.text || l.text.length > 30) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);

  const navHtml = navLinks
    .map((l) => `<a href="${l.href}" class="clone-nav-link">${l.text}</a>`)
    .join("");

  // Footer links (first 4 unique)
  const footerLinks = navLinks.slice(0, 4)
    .map((l) => `<a href="${l.href}" style="color:rgba(255,255,255,0.7);text-decoration:none;font-size:13px;">${l.text}</a>`)
    .join(" &middot; ");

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
    .clone-announcement { background: #001D39; color: #fff; text-align: center; padding: 10px 20px; font-weight: 700; font-size: 14px; letter-spacing: 0.3px; }
    .clone-header { background: #fff; border-bottom: 1px solid #e8e8e8; padding: 0 40px; display: flex; align-items: center; justify-content: space-between; min-height: 70px; position: sticky; top: 0; z-index: 100; box-shadow: 0 2px 12px rgba(0,0,0,0.06); }
    .clone-logo { color: #001D39; font-size: 22px; font-weight: 900; text-decoration: none; letter-spacing: -0.5px; display: flex; align-items: center; gap: 10px; }
    .clone-logo img { height: 44px; width: auto; }
    .clone-nav { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
    .clone-nav-link { color: #001D39; padding: 8px 14px; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 6px; transition: background 0.15s, color 0.15s; }
    .clone-nav-link:hover { background: #f0f4ff; color: ${accent}; }
    .clone-header-actions { display: flex; align-items: center; gap: 16px; }
    .clone-header-actions a { color: #001D39; text-decoration: none; font-size: 22px; transition: color 0.15s; }
    .clone-header-actions a:hover { color: ${accent}; }
    .clone-cart-count { font-size: 12px; font-weight: 700; background: ${accent}; color: #fff; border-radius: 50%; width: 18px; height: 18px; display: inline-flex; align-items: center; justify-content: center; margin-left: -6px; vertical-align: top; }
    #MainContent { min-height: 60vh; }
    .clone-footer { background: #001D39; color: #fff; padding: 48px 40px 32px; margin-top: 0; }
    .clone-footer-inner { max-width: 1200px; margin: 0 auto; display: grid; grid-template-columns: 1fr 1fr; gap: 32px; align-items: start; }
    .clone-footer-brand { font-size: 20px; font-weight: 900; margin-bottom: 10px; }
    .clone-footer-desc { font-size: 13px; opacity: 0.7; line-height: 1.6; max-width: 320px; }
    .clone-footer-links { display: flex; flex-direction: column; gap: 10px; }
    .clone-footer-bottom { border-top: 1px solid rgba(255,255,255,0.1); margin-top: 32px; padding-top: 20px; text-align: center; font-size: 12px; opacity: 0.5; }
    @media (max-width: 768px) {
      .clone-header { padding: 0 16px; flex-wrap: wrap; gap: 8px; }
      .clone-nav { display: none; }
      .clone-footer-inner { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>

<div class="clone-announcement">${announcement}</div>

<header class="clone-header">
  <a href="/" class="clone-logo">
    {%- if settings.logo != blank -%}
      <img src="{{ settings.logo | image_url: height: 44 }}" alt="{{ shop.name }}" width="auto" height="44">
    {%- else -%}
      {{ shop.name }}
    {%- endif -%}
  </a>
  <nav class="clone-nav">${navHtml}</nav>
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
    {%- section 'clone-home-features' -%}
  {%- else -%}
    {{ content_for_layout }}
  {%- endif -%}
</main>

<footer class="clone-footer">
  <div class="clone-footer-inner">
    <div>
      <div class="clone-footer-brand">{{ shop.name }}</div>
      <p class="clone-footer-desc">India's most trusted medical learning platform. Study smarter for MBBS, NEET-PG, USMLE, PLAB &amp; more.</p>
    </div>
    <div class="clone-footer-links">${footerLinks}</div>
  </div>
  <div class="clone-footer-bottom">&copy; {{ 'now' | date: '%Y' }} {{ shop.name }}. All rights reserved.</div>
</footer>

</body>
</html>`;
}

function buildFallbackHomeHero(scrape: FullSiteScrape): string {
  const rawPrimary = scrape.homePage.colors.primary;
  const accent = (rawPrimary === "#ffffff" || rawPrimary === "#fff" || rawPrimary === "#f8f9fa") ? "#dd1d1d" : rawPrimary;
  // Use the best product image (prefer product-specific ones)
  const img = scrape.productPage.productImages[0] || scrape.homePage.images.find((u) => u.includes("product") || u.includes("medical") || u.includes("note")) || scrape.homePage.images[0] || "";
  // Skip nav-like section headings (single words or UI/CSS-looking strings)
  const NAV_HEADINGS = new Set([
    "menu", "home", "cart", "search", "login", "account", "nav", "navigation",
    "close", "open", "back", "next", "prev", "shop", "store", "blog", "contact",
    "about", "faq", "faqs", "catalog", "collection",
  ]);
  const looksLikeCSSOrNav = (s: string): boolean => {
    const lower = s.toLowerCase().trim();
    if (NAV_HEADINGS.has(lower)) return true;               // exact nav match
    if (/[{};]/.test(s) || /\bpx\b/.test(s)) return true;  // CSS syntax
    if (s.split(/\s+/).length < 2) return true;             // single word
    if (/^(header|footer|nav|div|span|img|ul|li|a)\b/i.test(s)) return true; // HTML tag-like
    return false;
  };
  const heroSection = scrape.homePage.sections.find((s) => !looksLikeCSSOrNav(s.heading));
  // Title: prefer heroSection, then productTitle, then page title
  const rawTitle = heroSection?.heading || scrape.productPage.productTitle || scrape.homePage.title?.replace(/[-|–].*/,"").trim() || "";
  const title = looksLikeCSSOrNav(rawTitle) || !rawTitle
    ? "India's Most Trusted Medical Learning Platform"
    : rawTitle;
  // Sanitize subtitle — use heroSection html, strip all style/script/tags, reject CSS
  const cleanHtml = (html: string) => html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const rawSubtitle = cleanHtml(heroSection?.html ?? scrape.homePage.sections[1]?.html ?? "").slice(0, 300);
  const looksLikeCSS = /[{};]/.test(rawSubtitle) || /\bpx\b/.test(rawSubtitle) || rawSubtitle.length < 20 || looksLikeCSSOrNav(rawSubtitle.split(/\s+/).slice(0,3).join(" "));
  const subtitle = looksLikeCSS
    ? "Professionally written, exam-focused notes covering all MBBS subjects. Clear concepts, high-yield facts, and structured content."
    : rawSubtitle.slice(0, 180);

  return `<style>
.clone-hero { background: linear-gradient(160deg, #001D39 0%, #002952 60%, #001D39 100%); color: #fff; padding: 72px 40px 80px; text-align: center; position: relative; overflow: hidden; }
.clone-hero::before { content: ''; position: absolute; inset: 0; background: radial-gradient(ellipse at 70% 50%, rgba(221,29,29,0.08) 0%, transparent 60%); pointer-events: none; }
.clone-hero-inner { max-width: 820px; margin: 0 auto; position: relative; }
.clone-hero-badge { display: inline-block; background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.25); color: #fff; border-radius: 50px; padding: 8px 24px; font-weight: 700; font-size: 0.88rem; letter-spacing: 0.5px; margin-bottom: 28px; }
.clone-hero h1 { font-size: clamp(2.2rem, 5.5vw, 3.8rem); font-weight: 900; margin: 0 0 20px; line-height: 1.1; letter-spacing: -1px; }
.clone-hero p { font-size: 1.15rem; opacity: 0.88; margin: 0 auto 36px; max-width: 600px; line-height: 1.65; }
.clone-hero-cta { display: inline-flex; align-items: center; gap: 10px; background: ${accent}; color: #fff; padding: 18px 48px; border-radius: 14px; font-size: 1.05rem; font-weight: 800; text-decoration: none; transition: transform 0.2s, box-shadow 0.2s; box-shadow: 0 8px 32px rgba(0,0,0,0.3); }
.clone-hero-cta:hover { transform: translateY(-3px); box-shadow: 0 14px 40px rgba(0,0,0,0.4); }
.clone-hero-img-wrap { margin: 48px auto 0; max-width: 560px; }
.clone-hero-img { width: 100%; border-radius: 20px; box-shadow: 0 40px 100px rgba(0,0,0,0.5); transform: perspective(1000px) rotateX(2deg); }
.clone-hero-trust { margin-top: 32px; font-size: 0.85rem; opacity: 0.65; }
@media (max-width: 640px) { .clone-hero { padding: 48px 20px 56px; } }
</style>

<section class="clone-hero">
  <div class="clone-hero-inner">
    <div class="clone-hero-badge">Must have for All Medical / MBBS | FMGE | NEXT | USMLE | PLAB | NEET-PG</div>
    <h1>${title}</h1>
    <p>${subtitle}</p>
    <a href="/collections/all" class="clone-hero-cta">instant Donwload pdf &#8594;</a>
    ${img ? `<div class="clone-hero-img-wrap"><img src="${img}" alt="Medical Notes" class="clone-hero-img" loading="lazy"></div>` : ""}
    <p class="clone-hero-trust">Trusted by 50,000+ medical students worldwide &bull; ${scrape.productPage.bundleItems.length || 21} subjects included</p>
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

function buildFallbackHomeFeatures(scrape: FullSiteScrape): string {
  const primary = scrape.homePage.colors.primary;
  const sections = scrape.homePage.sections.slice(1, 4);

  return `<style>
.clone-features { padding: 60px 40px; background: #fff; }
.clone-features h2 { text-align: center; font-size: 2.2rem; font-weight: 900; color: #001D39; margin-bottom: 40px; }
.clone-features-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 24px; max-width: 1100px; margin: 0 auto; }
.clone-feature-card { background: #f8f9fa; border-radius: 16px; padding: 32px 24px; border-left: 4px solid ${primary}; }
.clone-feature-card h3 { font-size: 1.1rem; font-weight: 800; color: #001D39; margin: 0 0 10px; }
.clone-feature-card p { font-size: 0.95rem; color: #555; margin: 0; line-height: 1.6; }
</style>

<section class="clone-features">
  <h2>Everything You Need in ONE BUNDLE</h2>
  <div class="clone-features-grid">
    ${sections.length > 0 ? sections.map((s) => `
    <div class="clone-feature-card">
      <h3>${s.heading}</h3>
      <p>${s.html.replace(/<[^>]+>/g, "").slice(0, 120)}</p>
    </div>`).join("") : `
    <div class="clone-feature-card"><h3>📚 All 21 Subjects</h3><p>Complete coverage of every medical subject in your curriculum.</p></div>
    <div class="clone-feature-card"><h3>⚡ Instant Download</h3><p>Get access immediately after purchase — no waiting.</p></div>
    <div class="clone-feature-card"><h3>🏆 Exam Ready</h3><p>Tailored for MBBS, NEXT, USMLE, PLAB and more.</p></div>`}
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

function buildFallbackProductSection(scrape: FullSiteScrape): string {
  const primary = scrape.homePage.colors.primary;
  const images = scrape.productPage.productImages.slice(0, 3);
  const bundleItems = scrape.productPage.bundleItems.slice(0, 20);

  const imgGallery = images.length > 0
    ? `<div class="clone-product-images">
        ${images.map((src, i) => `<img src="${src}" alt="Product ${i + 1}" class="clone-product-img${i > 0 ? " clone-thumb" : " clone-main-img"}" loading="lazy">`).join("")}
      </div>`
    : `{% if product.images.size > 0 %}
      <div class="clone-product-images">
        {% for image in product.images limit:4 %}
          <img src="{{ image.src | img_url: 'master' }}" alt="{{ image.alt | escape }}" class="clone-product-img{% if forloop.first %} clone-main-img{% else %} clone-thumb{% endif %}" loading="lazy">
        {% endfor %}
      </div>
      {% endif %}`;

  const bundleHtml = bundleItems.length > 0
    ? `<ul class="clone-bundle-list">${bundleItems.map((item) => `<li>✅ ${item}</li>`).join("")}</ul>`
    : "";

  return `<style>
.clone-product-wrap { max-width: 1100px; margin: 0 auto; padding: 40px 24px; display: grid; grid-template-columns: 1fr 1fr; gap: 48px; align-items: start; }
@media (max-width: 768px) { .clone-product-wrap { grid-template-columns: 1fr; } }
.clone-product-images { display: flex; flex-direction: column; gap: 12px; }
.clone-main-img { width: 100%; border-radius: 16px; box-shadow: 0 8px 40px rgba(0,0,0,0.12); }
.clone-thumb { width: 80px; height: 80px; object-fit: cover; border-radius: 8px; cursor: pointer; border: 2px solid transparent; }
.clone-thumb:hover { border-color: ${primary}; }
.clone-product-info {}
.clone-product-title { font-size: clamp(1.5rem, 3vw, 2.2rem); font-weight: 900; color: #001D39; line-height: 1.2; margin: 0 0 16px; }
.clone-price-block { display: flex; align-items: center; gap: 16px; margin-bottom: 20px; }
.clone-price-sale { font-size: 2rem; font-weight: 900; color: ${primary}; }
.clone-price-orig { font-size: 1.2rem; color: #999; text-decoration: line-through; }
.clone-badge-sale { background: ${primary}; color: #fff; font-size: 0.85rem; font-weight: 800; padding: 4px 12px; border-radius: 50px; }
.clone-bundle-list { list-style: none; margin: 0 0 24px; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.clone-bundle-list li { font-size: 0.9rem; color: #333; padding: 4px 0; }
.clone-add-to-cart { display: block; width: 100%; padding: 18px; background: #001D39; color: #fff; font-size: 1.1rem; font-weight: 800; border: none; border-radius: 12px; cursor: pointer; text-align: center; transition: background 0.2s, transform 0.2s; }
.clone-add-to-cart:hover { background: ${primary}; transform: translateY(-1px); }
.clone-download-note { background: #f0fdf4; border: 1px solid #86efac; border-radius: 10px; padding: 14px 18px; margin-top: 16px; font-size: 0.9rem; color: #166534; }
.clone-sticky-bar { position: sticky; top: 0; z-index: 10; background: #fff; box-shadow: 0 2px 12px rgba(0,0,0,0.1); padding: 12px 24px; display: flex; align-items: center; justify-content: space-between; }
</style>

<div class="clone-product-wrap">
  <div class="clone-left">
    ${imgGallery}
  </div>
  <div class="clone-product-info">
    <h1 class="clone-product-title">{{ product.title }}</h1>
    <div class="clone-price-block">
      <span class="clone-price-sale">{{ product.price | money }}</span>
      {% if product.compare_at_price > product.price %}
        <span class="clone-price-orig">{{ product.compare_at_price | money }}</span>
        <span class="clone-badge-sale">{% assign discount = product.compare_at_price | minus: product.price | times: 100 | divided_by: product.compare_at_price %}{{ discount }}% OFF</span>
      {% endif %}
    </div>

    {% form 'product', product %}
      <input type="hidden" name="id" value="{{ product.selected_or_first_available_variant.id }}">
      <button type="submit" class="clone-add-to-cart" name="add">instant Donwload pdf</button>
    {% endform %}

    <div class="clone-download-note">
      📧 As soon as your payment is completed, you'll receive an <strong>instant download link</strong> on your email. Access all PDFs immediately — no waiting.
    </div>

    ${bundleHtml || `{% if product.description != blank %}<div class="clone-product-desc" style="margin-top:24px;">{{ product.description }}</div>{% endif %}`}
  </div>
</div>

{% schema %}
{
  "name": "Clone Product Main",
  "settings": [],
  "presets": [{"name": "Clone Product Main"}]
}
{% endschema %}`;
}

// ── Main export ───────────────────────────────────────────────────────────────

// Boss's Law: locale file with CTA overrides — bundled in initial push so no
// separate CLI locale-push call is needed (which was hanging on the live-theme prompt).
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
      general: {
        title: "Your Cart",
        checkout: "Checkout",
      },
    },
  }, null, 2);
}

export async function generateThemeFiles(scrape: FullSiteScrape): Promise<GeneratedThemeFiles> {
  const ai = getGemini();

  // Run AI generation in parallel (5 concurrent calls)
  const [themeLiquid, css, homeHero, homeFeatures, productMain] = await Promise.all([
    generateThemeLiquid(ai, scrape),
    generateCSS(ai, scrape),
    generateHomeHero(ai, scrape),
    generateHomeFeatures(ai, scrape),
    generateProductMain(ai, scrape),
  ]);

  return {
    "layout/theme.liquid": themeLiquid,
    "assets/competitor-clone.css": css,
    "sections/clone-home-hero.liquid": homeHero,
    "sections/clone-home-features.liquid": homeFeatures,
    "sections/clone-product-main.liquid": productMain,
    "templates/index.json": buildIndexJson(),
    "templates/product.json": buildProductJson(),
    "locales/en.default.json": buildLocaleJson(),
  };
}
