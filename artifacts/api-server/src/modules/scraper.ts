import puppeteer from "puppeteer";

export interface ScrapedData {
  colors: {
    primary: string;
    secondary: string;
    background: string;
    text: string;
  };
  copy: {
    heroHeadline: string;
    heroSubheadline: string;
    subHeadlines: string[];
    productDescriptions: string[];
    ctaTexts: string[];
    pricingInfo: string[];
    fullBodyHtml: string;
    allSections: Array<{ heading: string; body: string }>;
  };
  images: string[];
  storeName: string;
  sourceUrl: string;
}

function normalizeHex(color: string): string {
  const hex = color.trim().replace(/^#/, "");
  if (hex.length === 3) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  }
  if (hex.length === 6) return `#${hex}`;
  return "#000000";
}

/** Strip Shopify CDN size suffixes to get full-resolution image URL */
function fullResUrl(src: string): string {
  return src
    .replace(/_(pico|icon|thumb|small|compact|medium|large|grande|1024x1024|2048x2048|\d+x\d*)(\.[a-z]+)(\?.*)?$/i, "$2")
    .split("?")[0]!;
}

export async function scrapeCompetitorStore(url: string): Promise<ScrapedData> {
  const executablePath = process.env["PUPPETEER_EXECUTABLE_PATH"];

  const browser = await puppeteer.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-accelerated-2d-canvas",
      "--no-first-run",
      "--no-zygote",
      "--disable-gpu",
      "--single-process",
    ],
  });

  try {
    const page = await browser.newPage();

    await page.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    );
    await page.setExtraHTTPHeaders({
      "Accept-Language": "en-US,en;q=0.9",
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    });

    await page.goto(url, { waitUntil: "networkidle2", timeout: 45000 });

    // Scroll to trigger lazy-loaded images
    await page.evaluate(async () => {
      await new Promise<void>((resolve) => {
        let totalHeight = 0;
        const distance = 400;
        const timer = setInterval(() => {
          window.scrollBy(0, distance);
          totalHeight += distance;
          if (totalHeight >= document.body.scrollHeight) {
            clearInterval(timer);
            resolve();
          }
        }, 150);
      });
    });

    await new Promise((r) => setTimeout(r, 1500));

    const data = await page.evaluate(() => {
      // ── JSON-LD extraction (most reliable on Shopify stores) ──────────────
      let jsonLdImages: string[] = [];
      let jsonLdDescription = "";
      let jsonLdName = "";
      let jsonLdPrice = "";

      const ldScripts = Array.from(
        document.querySelectorAll<HTMLScriptElement>('script[type="application/ld+json"]'),
      );
      for (const s of ldScripts) {
        try {
          const obj = JSON.parse(s.textContent || "{}") as Record<string, unknown>;
          const target =
            obj["@type"] === "Product"
              ? obj
              : Array.isArray(obj["@graph"])
              ? (obj["@graph"] as Record<string, unknown>[]).find(
                  (x) => x["@type"] === "Product",
                )
              : null;
          if (target) {
            jsonLdName = (target["name"] as string) || "";
            jsonLdDescription = (target["description"] as string) || "";
            const imgs = target["image"];
            if (Array.isArray(imgs)) {
              jsonLdImages = imgs.map(String);
            } else if (typeof imgs === "string") {
              jsonLdImages = [imgs];
            }
            const offers = target["offers"] as Record<string, unknown> | undefined;
            if (offers) {
              jsonLdPrice = String(offers["price"] || "");
            }
            break;
          }
        } catch {}
      }

      // ── Product gallery images ────────────────────────────────────────────
      const gallerySelectors = [
        ".product__media img",
        ".product-media img",
        ".product-gallery img",
        ".product__images img",
        "[class*='product'] img",
        ".product img",
        ".swiper-slide img",
        ".slick-slide img",
        "[class*='gallery'] img",
        "[class*='carousel'] img",
        "img[srcset]",
        "img",
      ];

      const imageSet = new Set<string>(jsonLdImages);
      for (const sel of gallerySelectors) {
        const imgs = Array.from(document.querySelectorAll<HTMLImageElement>(sel));
        for (const img of imgs) {
          const srcs = [
            img.src,
            img.getAttribute("data-src") || "",
            img.getAttribute("data-original") || "",
            img.getAttribute("data-lazy") || "",
            img.getAttribute("data-zoom-image") || "",
          ];
          // Also parse srcset for largest image
          const srcset = img.srcset || img.getAttribute("data-srcset") || "";
          if (srcset) {
            const largest = srcset
              .split(",")
              .map((s) => s.trim().split(/\s+/))
              .filter((p) => p[0])
              .sort((a, b) => {
                const wa = parseInt(a[1] || "0");
                const wb = parseInt(b[1] || "0");
                return wb - wa;
              })[0];
            if (largest?.[0]) srcs.push(largest[0]);
          }
          for (const s of srcs) {
            if (s && s.startsWith("http") && !s.includes("placeholder") && !s.includes("blank")) {
              imageSet.add(s);
            }
          }
        }
        if (imageSet.size >= 8) break;
      }

      // ── Full product description HTML ─────────────────────────────────────
      const descSelectors = [
        ".product__description",
        ".product-description",
        "[class*='product-description']",
        "[class*='product__description']",
        ".description",
        "#product-description",
        "[data-product-description]",
        ".rte",
        ".product__info",
      ];
      let fullBodyHtml = "";
      for (const sel of descSelectors) {
        const el = document.querySelector<HTMLElement>(sel);
        if (el && (el.textContent?.length || 0) > 100) {
          fullBodyHtml = el.innerHTML;
          break;
        }
      }

      // ── Sections: heading + body pairs ───────────────────────────────────
      const allSections: Array<{ heading: string; body: string }> = [];
      const headings = Array.from(document.querySelectorAll("h2, h3, h4")).slice(0, 20);
      for (const h of headings) {
        const heading = h.textContent?.trim() || "";
        if (!heading || heading.length > 200) continue;
        let body = "";
        let sib = h.nextElementSibling;
        while (sib && !["H2", "H3", "H4"].includes(sib.tagName)) {
          body += (sib.textContent?.trim() || "") + " ";
          sib = sib.nextElementSibling;
        }
        if (body.trim().length > 20) {
          allSections.push({ heading, body: body.trim() });
        }
      }

      // ── Colors ────────────────────────────────────────────────────────────
      const style = getComputedStyle(document.documentElement);
      const cssVarColor = (name: string) =>
        style.getPropertyValue(name).trim() || "";

      const buttonColors = Array.from(
        document.querySelectorAll<HTMLElement>("button, .btn, [class*='button']"),
      )
        .slice(0, 5)
        .map((el) => getComputedStyle(el).backgroundColor)
        .filter(Boolean);

      const linkColors = Array.from(document.querySelectorAll<HTMLElement>("a"))
        .slice(0, 10)
        .map((el) => getComputedStyle(el).color)
        .filter(Boolean);

      function rgbToHex(rgb: string): string {
        const match = rgb.match(/\d+/g);
        if (!match || match.length < 3) return "";
        return (
          "#" +
          match
            .slice(0, 3)
            .map((n) => parseInt(n).toString(16).padStart(2, "0"))
            .join("")
        );
      }

      const primaryColor =
        cssVarColor("--color-primary") ||
        cssVarColor("--primary-color") ||
        cssVarColor("--brand-color") ||
        (buttonColors[0] ? rgbToHex(buttonColors[0]) : "") ||
        "#1a1a1a";

      const secondaryColor =
        cssVarColor("--color-secondary") ||
        cssVarColor("--secondary-color") ||
        (linkColors[0] ? rgbToHex(linkColors[0]) : "") ||
        "#4a4a4a";

      const bgColor =
        cssVarColor("--color-background") ||
        cssVarColor("--background-color") ||
        rgbToHex(getComputedStyle(document.body).backgroundColor) ||
        "#ffffff";

      const textColor =
        cssVarColor("--color-text") ||
        cssVarColor("--text-color") ||
        rgbToHex(getComputedStyle(document.body).color) ||
        "#1a1a1a";

      // ── Copy ──────────────────────────────────────────────────────────────
      const h1 = document.querySelector("h1");
      const heroHeadline = jsonLdName || h1?.textContent?.trim() || "";

      const h2s = Array.from(document.querySelectorAll("h2"))
        .map((el) => el.textContent?.trim() || "")
        .filter(Boolean)
        .slice(0, 6);

      const heroSubheadline = h2s[0] || "";
      const subHeadlines = h2s.slice(1);

      const productDescriptions: string[] = [];
      if (jsonLdDescription) productDescriptions.push(jsonLdDescription);
      const paragraphs = Array.from(document.querySelectorAll<HTMLElement>("p"))
        .map((el) => el.textContent?.trim() || "")
        .filter((t) => t.length > 60)
        .slice(0, 5);
      productDescriptions.push(...paragraphs);

      const ctaTexts = Array.from(
        document.querySelectorAll<HTMLElement>(
          "button, .btn, [class*='button'], [class*='cta'], a[class*='button']",
        ),
      )
        .map((el) => el.textContent?.trim() || "")
        .filter((t) => t.length > 0 && t.length < 80)
        .slice(0, 8);

      const pricingInfo = Array.from(
        document.querySelectorAll<HTMLElement>(
          "[class*='price'], .price, .money, [class*='cost']",
        ),
      )
        .map((el) => el.textContent?.trim() || "")
        .filter(Boolean)
        .slice(0, 5);
      if (jsonLdPrice) pricingInfo.unshift(jsonLdPrice);

      const storeName =
        document.querySelector("title")?.textContent?.split("|")[0]?.trim() ||
        document.querySelector(".logo, .site-name, .brand")?.textContent?.trim() ||
        "";

      return {
        primaryColor,
        secondaryColor,
        bgColor,
        textColor,
        heroHeadline,
        heroSubheadline,
        subHeadlines,
        productDescriptions,
        ctaTexts,
        pricingInfo,
        fullBodyHtml,
        allSections,
        storeName,
        images: Array.from(imageSet).slice(0, 20),
      };
    });

    // Normalize image URLs to full-resolution
    const normalizedImages = data.images
      .map(fullResUrl)
      .filter((u, i, arr) => arr.indexOf(u) === i) // deduplicate
      .slice(0, 15);

    return {
      colors: {
        primary: normalizeHex(data.primaryColor),
        secondary: normalizeHex(data.secondaryColor),
        background: normalizeHex(data.bgColor),
        text: normalizeHex(data.textColor),
      },
      copy: {
        heroHeadline: data.heroHeadline,
        heroSubheadline: data.heroSubheadline,
        subHeadlines: data.subHeadlines,
        productDescriptions: data.productDescriptions,
        ctaTexts: data.ctaTexts,
        pricingInfo: data.pricingInfo,
        fullBodyHtml: data.fullBodyHtml,
        allSections: data.allSections,
      },
      images: normalizedImages,
      storeName: data.storeName,
      sourceUrl: url,
    };
  } finally {
    await browser.close();
  }
}
