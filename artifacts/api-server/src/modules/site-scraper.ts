import puppeteer, { type Browser, type Page } from "puppeteer";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface PageCapture {
  url: string;
  screenshot: string; // base64 JPEG (full page, max 1200px wide)
  fullHtml: string;
  headHtml: string; // everything inside <head>
  headerHtml: string; // nav + announcement bar
  footerHtml: string;
  mainHtml: string; // <main> or body minus header/footer
  heroHtml: string; // first big section
  images: string[]; // absolute CDN URLs, deduped
  colors: { primary: string; secondary: string; background: string; text: string };
  fonts: string[]; // font-family names
  navLinks: Array<{ text: string; href: string }>;
  sections: Array<{ heading: string; html: string }>;
  announcement: string;
  title: string;
  cssVariables: string; // raw :root { --var: val; } blob
  computedBodyCss: string; // body computed styles
  reviews: Array<{ author: string; text: string; rating: number }>;
  faqs: Array<{ q: string; a: string }>;
  socialLinks: { youtube: string; tiktok: string; instagram: string; facebook: string };
  brandName: string; // extracted brand/store name
}

export interface ProductPageCapture extends PageCapture {
  productTitle: string;
  productDescription: string;
  productPrice: string;
  originalPrice: string;
  bundleItems: string[];
  ctaTexts: string[];
  productImages: string[];
  reviewCount: string;
  avgRating: string;
}

export interface FullSiteScrape {
  storeName: string;
  homeUrl: string;
  productUrl: string;
  homePage: PageCapture;
  productPage: ProductPageCapture;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function absoluteUrl(base: string, src: string): string {
  try {
    return new URL(src, base).href;
  } catch {
    return src;
  }
}

function fullResImage(src: string): string {
  return src
    .replace(
      /_(pico|icon|thumb|small|compact|medium|large|grande|1024x1024|2048x2048|\d+x\d*)(\.[a-z]+)(\?.*)?$/i,
      "$2",
    )
    .split("?")[0]!;
}

const PUPPETEER_ARGS = [
  "--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage",
  "--disable-accelerated-2d-canvas", "--no-first-run", "--no-zygote",
  "--disable-gpu", "--single-process",
];

async function launchBrowser(): Promise<Browser> {
  const executablePath = process.env["PUPPETEER_EXECUTABLE_PATH"];
  return puppeteer.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: PUPPETEER_ARGS,
  });
}

async function setPageDefaults(page: Page) {
  await page.setViewport({ width: 1280, height: 900 });
  await page.setUserAgent(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  );
  await page.setExtraHTTPHeaders({
    "Accept-Language": "en-US,en;q=0.9",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
  });
}

// ── Core page capture ─────────────────────────────────────────────────────────

async function capturePage(page: Page, url: string): Promise<PageCapture> {
  await page.goto(url, { waitUntil: "networkidle2", timeout: 45000 });

  // Small wait for lazy-loaded content
  await new Promise((r) => setTimeout(r, 2000));

  // Full-page screenshot
  const screenshotBuffer = await page.screenshot({ fullPage: true, type: "jpeg", quality: 60 });
  const screenshot = Buffer.from(screenshotBuffer).toString("base64");

  // Extract all data in page context
  const extracted = await page.evaluate((pageUrl: string) => {
    // ── Colors ──
    function rgbToHex(rgb: string): string {
      const m = rgb.match(/\d+/g);
      if (!m || m.length < 3) return "#000000";
      return "#" + [m[0], m[1], m[2]]
        .map((x) => parseInt(x!).toString(16).padStart(2, "0"))
        .join("");
    }

    const bodyStyle = getComputedStyle(document.body);
    const bgColor = bodyStyle.backgroundColor;
    const textColor = bodyStyle.color;

    // Scan for dominant colors from key elements
    let primary = "#000000";
    let secondary = "#333333";
    const colorCandidates: string[] = [];
    document.querySelectorAll<HTMLElement>("button, .btn, [class*='btn'], h1, h2, a").forEach((el) => {
      const cs = getComputedStyle(el);
      if (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent") {
        colorCandidates.push(rgbToHex(cs.backgroundColor));
      }
    });
    if (colorCandidates.length > 0) primary = colorCandidates[0]!;
    if (colorCandidates.length > 1) secondary = colorCandidates[1]!;

    // ── CSS variables ──
    let cssVars = "";
    try {
      const sheets = Array.from(document.styleSheets);
      for (const sheet of sheets) {
        try {
          const rules = Array.from(sheet.cssRules || []);
          for (const rule of rules) {
            if (rule instanceof CSSStyleRule && rule.selectorText === ":root") {
              cssVars += rule.cssText + "\n";
            }
          }
        } catch { /* cross-origin sheet */ }
      }
    } catch { /* ignore */ }

    // ── Fonts ──
    const fonts = new Set<string>();
    document.querySelectorAll<HTMLElement>("body, h1, h2, p, button").forEach((el) => {
      const ff = getComputedStyle(el).fontFamily;
      if (ff) ff.split(",").forEach((f) => fonts.add(f.trim().replace(/['"]/g, "")));
    });

    // ── Navigation ──
    const navLinks: Array<{ text: string; href: string }> = [];
    document.querySelectorAll("nav a, header a, .header a, .nav a").forEach((el) => {
      const a = el as HTMLAnchorElement;
      const text = (a.textContent || "").trim();
      if (text && text.length < 60 && a.href && !a.href.startsWith("javascript")) {
        navLinks.push({ text, href: a.href });
      }
    });

    // ── Announcement bar ──
    const announcementEl = document.querySelector<HTMLElement>(
      ".announcement-bar, .announcement-bar__message, [class*='announcement'], [class*='banner-top'], [class*='promo-bar']"
    );
    let announcement = "";
    if (announcementEl) {
      const clone = announcementEl.cloneNode(true) as HTMLElement;
      clone.querySelectorAll("script, style, noscript").forEach((s) => s.remove());
      announcement = (clone.innerText || "").replace(/\s+/g, " ").trim().slice(0, 300);
    }

    // ── Brand name ──
    let brandName = "";
    const logoEl = document.querySelector<HTMLElement>(
      ".logo, .site-logo, [class*='logo'], header .brand, [class*='brand-name'], [class*='store-name']"
    );
    if (logoEl) {
      const img = logoEl.querySelector("img");
      brandName = img?.getAttribute("alt") || logoEl.textContent?.trim() || "";
    }
    if (!brandName) {
      const titleMatch = document.title.match(/^([^–\-|]+)/);
      brandName = titleMatch?.[1]?.trim() || "";
    }
    brandName = brandName.slice(0, 50);

    // ── Reviews / Testimonials ──
    const reviews: Array<{ author: string; text: string; rating: number }> = [];
    document.querySelectorAll<HTMLElement>(
      "[class*='review'], [class*='testimonial'], [class*='rating-item'], [class*='comment']"
    ).forEach((el) => {
      const textEl = el.querySelector<HTMLElement>("[class*='text'], [class*='content'], [class*='body'], p, blockquote");
      const authorEl = el.querySelector<HTMLElement>("[class*='author'], [class*='name'], [class*='customer'], cite, strong");
      const text = textEl?.textContent?.trim() || el.textContent?.trim() || "";
      const author = authorEl?.textContent?.trim() || "Verified Customer";
      const filledStars = el.querySelectorAll("[class*='star'][class*='fill'], [class*='star'][class*='active'], [class*='star-full']").length;
      const rating = filledStars || 5;
      if (text.length > 20 && text.length < 500) {
        reviews.push({ author: author.slice(0, 60), text: text.slice(0, 300), rating });
      }
    });

    // ── FAQ ──
    const faqs: Array<{ q: string; a: string }> = [];
    document.querySelectorAll<HTMLElement>(
      "[class*='faq'], [class*='accordion'], details, [class*='collapse']"
    ).forEach((el) => {
      const qEl = el.querySelector<HTMLElement>(
        "[class*='question'], [class*='title'], [class*='trigger'], summary, button, h3, h4"
      );
      const aEl = el.querySelector<HTMLElement>(
        "[class*='answer'], [class*='content'], [class*='body'], [class*='panel'], p"
      );
      const q = qEl?.textContent?.trim() || "";
      const a = aEl?.textContent?.trim() || "";
      if (q.length > 10 && q.length < 200 && a.length > 10) {
        faqs.push({ q: q.slice(0, 180), a: a.slice(0, 400) });
      }
    });

    // ── Social media links ──
    const socialLinks = { youtube: "", tiktok: "", instagram: "", facebook: "" };
    document.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((a) => {
      const href = a.href || "";
      if (href.includes("youtube.com") || href.includes("youtu.be")) socialLinks.youtube = href;
      else if (href.includes("tiktok.com")) socialLinks.tiktok = href;
      else if (href.includes("instagram.com")) socialLinks.instagram = href;
      else if (href.includes("facebook.com")) socialLinks.facebook = href;
    });

    // ── Header HTML ──
    const headerEl = document.querySelector<HTMLElement>(
      "header, .header, .site-header, [role='banner'], nav"
    );
    const headerHtml = headerEl?.outerHTML ?? "";

    // ── Footer HTML ──
    const footerEl = document.querySelector<HTMLElement>("footer, .footer, .site-footer");
    const footerHtml = footerEl?.outerHTML ?? "";

    // ── Hero HTML ──
    const heroEl = document.querySelector<HTMLElement>(
      "[class*='hero'], [class*='banner'], [class*='slideshow'], .product-hero, main > section:first-child, .page-width:first-child"
    );
    const heroHtml = heroEl?.outerHTML?.slice(0, 8000) ?? "";

    // ── Main HTML ──
    const mainEl = document.querySelector<HTMLElement>("main, #main, .main, #content, .content");
    const mainHtml = mainEl?.innerHTML?.slice(0, 20000) ?? document.body?.innerHTML?.slice(0, 20000) ?? "";

    // ── Sections ──
    const sections: Array<{ heading: string; html: string }> = [];
    document.querySelectorAll<HTMLElement>(
      "section, .section, [class*='section'], .shopify-section"
    ).forEach((s) => {
      const heading = s.querySelector("h1, h2, h3")?.textContent?.trim() ?? "";
      if (heading) {
        sections.push({ heading: heading.slice(0, 100), html: s.outerHTML.slice(0, 3000) });
      }
    });

    // ── Images ──
    const images: string[] = [];
    document.querySelectorAll<HTMLImageElement>("img").forEach((img) => {
      const src = img.dataset["src"] || img.dataset["lazySrc"] || img.src || img.getAttribute("srcset")?.split(" ")[0] || "";
      if (src && !src.includes("data:") && src.startsWith("http")) {
        images.push(src);
      }
    });
    // Also check background images in CSS
    document.querySelectorAll<HTMLElement>("[style*='background']").forEach((el) => {
      const m = el.style.backgroundImage?.match(/url\(['"]?(https?[^'"]+)['"]?\)/);
      if (m?.[1]) images.push(m[1]);
    });

    // ── Full HTML ──
    const fullHtml = document.documentElement.outerHTML.slice(0, 50000);
    const headHtml = document.head.innerHTML.slice(0, 5000);

    return {
      fullHtml,
      headHtml,
      headerHtml: headerHtml.slice(0, 5000),
      footerHtml: footerHtml.slice(0, 3000),
      heroHtml: heroHtml.slice(0, 6000),
      mainHtml: mainHtml.slice(0, 20000),
      title: document.title,
      images: [...new Set(images)],
      colors: {
        primary,
        secondary,
        background: rgbToHex(bgColor),
        text: rgbToHex(textColor),
      },
      fonts: [...fonts].slice(0, 5),
      navLinks: navLinks.slice(0, 20),
      sections: sections.slice(0, 15),
      announcement,
      cssVariables: cssVars.slice(0, 3000),
      computedBodyCss: JSON.stringify({
        backgroundColor: bodyStyle.backgroundColor,
        color: bodyStyle.color,
        fontFamily: bodyStyle.fontFamily,
        fontSize: bodyStyle.fontSize,
      }),
      reviews: reviews.slice(0, 8),
      faqs: faqs.slice(0, 8),
      socialLinks,
      brandName,
    };
  }, url);

  // Make images absolute
  const origin = new URL(url).origin;
  const images = extracted.images
    .map((src) => absoluteUrl(origin, fullResImage(src)))
    .filter((u) => u.startsWith("http"))
    .filter((u, i, arr) => arr.indexOf(u) === i)
    .slice(0, 20);

  return {
    url,
    screenshot,
    fullHtml: extracted.fullHtml,
    headHtml: extracted.headHtml,
    headerHtml: extracted.headerHtml,
    footerHtml: extracted.footerHtml,
    mainHtml: extracted.mainHtml,
    heroHtml: extracted.heroHtml,
    images,
    colors: extracted.colors,
    fonts: extracted.fonts,
    navLinks: extracted.navLinks,
    sections: extracted.sections,
    announcement: extracted.announcement,
    title: extracted.title,
    cssVariables: extracted.cssVariables,
    computedBodyCss: extracted.computedBodyCss,
    reviews: extracted.reviews,
    faqs: extracted.faqs,
    socialLinks: extracted.socialLinks,
    brandName: extracted.brandName,
  };
}

// ── Product page extras ───────────────────────────────────────────────────────

async function captureProductExtras(page: Page, base: PageCapture): Promise<ProductPageCapture> {
  const extras = await page.evaluate(() => {
    // Product title
    const titleEl = document.querySelector<HTMLElement>(
      ".product__title, h1.product-title, h1[class*='product'], [class*='product-title'], h1"
    );
    const productTitle = titleEl?.textContent?.trim() ?? document.title;

    // Price
    const priceEl = document.querySelector<HTMLElement>(
      ".price__regular, .price-item--regular, [class*='price']:not([class*='original']):not([class*='compare'])"
    );
    const productPrice = priceEl?.textContent?.trim().replace(/[^\d.,]/g, "") ?? "";

    const origEl = document.querySelector<HTMLElement>(
      ".price__sale s, .price-item--regular .price--compare, [class*='price-compare'], s[class*='price']"
    );
    const originalPrice = origEl?.textContent?.trim().replace(/[^\d.,]/g, "") ?? "";

    // Description
    const descEl = document.querySelector<HTMLElement>(
      ".product__description, [class*='product-description'], .description, [class*='rte']"
    );
    const productDescription = descEl?.innerHTML?.slice(0, 6000) ?? "";

    // Bundle items
    const bundleItems: string[] = [];
    document.querySelectorAll<HTMLElement>("li").forEach((li) => {
      const txt = li.textContent?.trim() ?? "";
      if (txt.length > 5 && txt.length < 200 && !bundleItems.includes(txt)) {
        bundleItems.push(txt);
      }
    });

    // CTAs
    const ctaTexts: string[] = [];
    document.querySelectorAll<HTMLElement>("button, .btn, a.button, [class*='add-to-cart'], [class*='buy']").forEach((el) => {
      const txt = el.textContent?.trim() ?? "";
      if (txt && txt.length < 60 && !ctaTexts.includes(txt)) ctaTexts.push(txt);
    });

    // Product images specifically
    const productImages: string[] = [];
    document.querySelectorAll<HTMLImageElement>(
      ".product__media img, [class*='product-image'] img, [class*='product__image'] img, .gallery img, [class*='slider'] img"
    ).forEach((img) => {
      const src = img.dataset["src"] || img.src;
      if (src && src.startsWith("http")) productImages.push(src);
    });

    // Review count and rating
    const reviewCountEl = document.querySelector<HTMLElement>(
      "[class*='review-count'], [class*='rating-count'], [class*='reviews-count']"
    );
    const reviewCount = reviewCountEl?.textContent?.trim().match(/\d+/)?.[0] || "";

    const avgRatingEl = document.querySelector<HTMLElement>(
      "[class*='rating-value'], [class*='avg-rating'], [itemprop='ratingValue']"
    );
    const avgRating = avgRatingEl?.textContent?.trim().match(/[\d.]+/)?.[0] || "4.9";

    return {
      productTitle,
      productPrice,
      originalPrice,
      productDescription,
      bundleItems: bundleItems.slice(0, 40),
      ctaTexts: ctaTexts.slice(0, 10),
      productImages: [...new Set(productImages)].slice(0, 20),
      reviewCount,
      avgRating,
    };
  });

  const origin = new URL(base.url).origin;
  const productImages = extras.productImages
    .map((s) => absoluteUrl(origin, fullResImage(s)))
    .filter((u) => u.startsWith("http"))
    .filter((u, i, arr) => arr.indexOf(u) === i);

  return {
    ...base,
    ...extras,
    productImages,
    images: [...new Set([...productImages, ...base.images])].slice(0, 20),
  };
}

// ── Main export ───────────────────────────────────────────────────────────────

export async function scrapeFullWebsite(productUrl: string): Promise<FullSiteScrape> {
  const parsedUrl = new URL(productUrl);
  const homeUrl = parsedUrl.origin;
  const storeName = parsedUrl.hostname.replace("www.", "").split(".")[0] ?? "Store";

  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await setPageDefaults(page);

    // ── Scrape home page ──────────────────────────────────────────────────────
    const homePage = await capturePage(page, homeUrl);

    // ── Scrape product page ───────────────────────────────────────────────────
    const productBase = await capturePage(page, productUrl);
    const productPage = await captureProductExtras(page, productBase);

    return { storeName, homeUrl, productUrl, homePage, productPage };
  } finally {
    await browser.close();
  }
}
