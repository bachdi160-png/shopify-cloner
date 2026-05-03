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
  };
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

    await page.goto(url, { waitUntil: "networkidle2", timeout: 30000 });

    const data = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);

      const cssVarColor = (name: string) =>
        style.getPropertyValue(name).trim() || "";

      const buttonColors = Array.from(
        document.querySelectorAll<HTMLElement>("button, .btn, [class*='button']"),
      )
        .slice(0, 5)
        .map((el) => getComputedStyle(el).backgroundColor)
        .filter(Boolean);

      const linkColors = Array.from(
        document.querySelectorAll<HTMLElement>("a"),
      )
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
            .map((n) =>
              parseInt(n).toString(16).padStart(2, "0"),
            )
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

      const h1 = document.querySelector("h1");
      const heroHeadline = h1?.textContent?.trim() || "";

      const h2s = Array.from(document.querySelectorAll("h2"))
        .map((el) => el.textContent?.trim() || "")
        .filter(Boolean)
        .slice(0, 5);

      const heroSubheadline = h2s[0] || "";
      const subHeadlines = h2s.slice(1);

      const descriptionSelectors = [
        ".product-description",
        "[class*='description']",
        ".product__description",
        "p",
      ];
      const productDescriptions: string[] = [];
      for (const sel of descriptionSelectors) {
        const els = Array.from(document.querySelectorAll<HTMLElement>(sel))
          .map((el) => el.textContent?.trim() || "")
          .filter((t) => t.length > 50);
        productDescriptions.push(...els.slice(0, 3));
        if (productDescriptions.length >= 3) break;
      }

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
        storeName,
      };
    });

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
      },
      storeName: data.storeName,
      sourceUrl: url,
    };
  } finally {
    await browser.close();
  }
}
