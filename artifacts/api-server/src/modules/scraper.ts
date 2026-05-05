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
    announcementBar: string;
    crossSellHtml: string;
    bundleItems: string[];
  };
  images: string[];
  animationClasses: string[];
  computedCSS: string;
  pageStructure: string;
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

function fullResUrl(src: string): string {
  return src
    .replace(
      /_(pico|icon|thumb|small|compact|medium|large|grande|1024x1024|2048x2048|\d+x\d*)(\.[a-z]+)(\?.*)?$/i,
      "$2",
    )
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

    // Scroll to trigger lazy-loaded images and animations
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

    await new Promise((r) => setTimeout(r, 2000));

    // Scroll back to top
    await page.evaluate(() => window.scrollTo(0, 0));
    await new Promise((r) => setTimeout(r, 500));

    const data = await page.evaluate(() => {
      // ── JSON-LD ────────────────────────────────────────────────────────────
      let jsonLdImages: string[] = [];
      let jsonLdDescription = "";
      let jsonLdName = "";
      let jsonLdPrice = "";

      const ldScripts = Array.from(
        document.querySelectorAll<HTMLScriptElement>(
          'script[type="application/ld+json"]',
        ),
      );
      for (const s of ldScripts) {
        try {
          const obj = JSON.parse(s.textContent || "{}") as Record<
            string,
            unknown
          >;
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
            if (offers) jsonLdPrice = String(offers["price"] || "");
            break;
          }
        } catch {}
      }

      // ── Product gallery images ─────────────────────────────────────────────
      const imageSet = new Set<string>(jsonLdImages);
      const gallerySelectors = [
        ".product__media img",
        ".product-media img",
        ".product-gallery img",
        ".product__images img",
        "[class*='product'] img",
        ".swiper-slide img",
        ".slick-slide img",
        "[class*='gallery'] img",
        "[class*='carousel'] img",
        "img[srcset]",
        "img",
      ];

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
          const srcset = img.srcset || img.getAttribute("data-srcset") || "";
          if (srcset) {
            const largest = srcset
              .split(",")
              .map((s) => s.trim().split(/\s+/))
              .filter((p) => p[0])
              .sort((a, b) => parseInt(b[1] || "0") - parseInt(a[1] || "0"))[0];
            if (largest?.[0]) srcs.push(largest[0]);
          }
          for (const s of srcs) {
            if (s && s.startsWith("http") && !s.includes("placeholder") && !s.includes("blank")) {
              imageSet.add(s);
            }
          }
        }
        if (imageSet.size >= 10) break;
      }

      // ── Full product description HTML ──────────────────────────────────────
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

      // ── Announcement bar ───────────────────────────────────────────────────
      const announcementEl = document.querySelector<HTMLElement>(
        ".announcement-bar, .announcement-bar__message, [class*='announcement'], [class*='banner-top'], .marquee",
      );
      // Clone and strip scripts/styles before extracting text
      let announcementBar = "";
      if (announcementEl) {
        const clone = announcementEl.cloneNode(true) as HTMLElement;
        clone.querySelectorAll("script, style, noscript").forEach((el) => el.remove());
        announcementBar = (clone.innerText || clone.textContent || "").replace(/\s+/g, " ").trim().slice(0, 200);
      }

      // ── Cross-sell / upsell sections ───────────────────────────────────────
      const crossSellEl = document.querySelector<HTMLElement>(
        "[class*='cross-sell'], [class*='upsell'], [class*='related'], [class*='bundle'], [class*='frequently'], [id*='bundle'], [id*='upsell']",
      );
      const crossSellHtml = crossSellEl?.innerHTML?.slice(0, 3000) || "";

      // ── Bundle items ───────────────────────────────────────────────────────
      const bundleItems: string[] = [];
      const listItems = Array.from(document.querySelectorAll<HTMLElement>("ul li, ol li"));
      for (const li of listItems) {
        const text = li.textContent?.trim() || "";
        if (text.length > 10 && text.length < 200) {
          bundleItems.push(text);
        }
      }

      // ── Sections ───────────────────────────────────────────────────────────
      const allSections: Array<{ heading: string; body: string }> = [];
      const headings = Array.from(document.querySelectorAll("h2, h3, h4")).slice(0, 25);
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

      // ── Animation class detection ──────────────────────────────────────────
      const animationSet = new Set<string>();
      const allEls = Array.from(document.querySelectorAll("[class]")).slice(0, 500);
      for (const el of allEls) {
        const classes = el.className.toString().split(/\s+/);
        for (const cls of classes) {
          if (
            /anim|fade|slide|scroll|reveal|appear|motion|transition|wow|aos|gsap/i.test(cls)
          ) {
            animationSet.add(cls);
          }
        }
      }

      // ── Page structure (top-level sections) ───────────────────────────────
      const pageStructure = Array.from(
        document.querySelectorAll<HTMLElement>(
          "section, .shopify-section, [class*='section'], [id*='section']",
        ),
      )
        .slice(0, 15)
        .map((el) => {
          const tag = el.tagName;
          const cls = el.className.toString().slice(0, 60);
          const id = el.id.slice(0, 40);
          return `<${tag} class="${cls}" id="${id}">`;
        })
        .join("\n");

      // ── Computed CSS snapshot ──────────────────────────────────────────────
      // Get CSS custom properties from :root
      const rootStyle = getComputedStyle(document.documentElement);
      const cssVarNames = [
        "--color-base-text",
        "--color-base-background-1",
        "--color-base-background-2",
        "--color-base-accent-1",
        "--color-base-accent-2",
        "--color-base-solid-button-labels",
        "--color-base-outline-button-labels",
        "--font-body-family",
        "--font-heading-family",
        "--color-primary",
        "--primary-color",
        "--color-accent",
        "--colors-primary",
      ];
      const cssVars = cssVarNames
        .map((v) => {
          const val = rootStyle.getPropertyValue(v).trim();
          return val ? `${v}: ${val};` : null;
        })
        .filter(Boolean)
        .join("\n");

      // ── Colors ─────────────────────────────────────────────────────────────
      const style = rootStyle;
      const cssVarColor = (name: string) => style.getPropertyValue(name).trim() || "";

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
        "#DD1D1D";

      const secondaryColor =
        cssVarColor("--color-secondary") ||
        cssVarColor("--secondary-color") ||
        (linkColors[0] ? rgbToHex(linkColors[0]) : "") ||
        "#E0F7FA";

      const bgColor =
        cssVarColor("--color-background") ||
        rgbToHex(getComputedStyle(document.body).backgroundColor) ||
        "#ffffff";

      const textColor =
        cssVarColor("--color-text") ||
        rgbToHex(getComputedStyle(document.body).color) ||
        "#2A2A2A";

      // ── Copy ───────────────────────────────────────────────────────────────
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
        announcementBar,
        crossSellHtml,
        bundleItems: bundleItems.slice(0, 30),
        storeName,
        images: Array.from(imageSet).slice(0, 20),
        animationClasses: Array.from(animationSet),
        computedCSS: cssVars,
        pageStructure,
      };
    });

    const normalizedImages = data.images
      .map(fullResUrl)
      .filter((u, i, arr) => arr.indexOf(u) === i)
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
        announcementBar: data.announcementBar,
        crossSellHtml: data.crossSellHtml,
        bundleItems: data.bundleItems,
      },
      images: normalizedImages,
      animationClasses: data.animationClasses,
      computedCSS: data.computedCSS,
      pageStructure: data.pageStructure,
      storeName: data.storeName,
      sourceUrl: url,
    };
  } finally {
    await browser.close();
  }
}
