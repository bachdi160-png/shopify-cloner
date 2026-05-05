import { useState, useRef } from "react";

// ── Types ────────────────────────────────────────────────────────────────────

interface ScrapedColors {
  primary: string;
  secondary: string;
  background: string;
  text: string;
}

interface ProductCopy {
  title: string;
  body_html: string;
  price: string;
}

interface StagedPayload {
  competitorUrl: string;
  targetShopifyUrl: string;
  themeId: string;
  scrapedData: {
    storeName: string;
    colors: ScrapedColors;
    images: string[];
    animationClasses: string[];
    pageStructure: string;
    copy: {
      heroHeadline: string;
      heroSubheadline: string;
      subHeadlines: string[];
      allSections: Array<{ heading: string; body: string }>;
      announcementBar: string;
      bundleItems: string[];
    };
  };
  productCopy: ProductCopy;
  modifiedSettings: Record<string, unknown>;
  cssOverride: string;
  imageUrls: string[];
  localeCTAs: Record<string, string>;
}

interface ApproveResult {
  product: { title: string; adminUrl: string; storefrontUrl: string };
  themeUpdate: { success: boolean };
  cssInjection: { success: boolean; cssAsset: string; themePatched: boolean };
  localeCTAs: { success: boolean };
  images: { uploaded: number; failed: number };
}

type Phase = "idle" | "analyzing" | "staged" | "approving" | "done" | "error";

// ── Toast ────────────────────────────────────────────────────────────────────

interface ToastItem {
  id: number;
  message: string;
  type: "success" | "error" | "info";
}

function useToast() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);
  const push = (message: string, type: ToastItem["type"] = "info") => {
    const id = ++counter.current;
    setToasts((t) => [...t, { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  };
  return { toasts, push };
}

function ToastContainer({ toasts }: { toasts: ToastItem[] }) {
  return (
    <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`fade-in flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium shadow-xl border ${
            t.type === "success"
              ? "bg-emerald-900/90 border-emerald-700 text-emerald-100"
              : t.type === "error"
              ? "bg-red-900/90 border-red-700 text-red-100"
              : "bg-blue-900/90 border-blue-700 text-blue-100"
          }`}
        >
          <span>{t.type === "success" ? "✅" : t.type === "error" ? "❌" : "ℹ️"}</span>
          {t.message}
        </div>
      ))}
    </div>
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function ColorSwatch({ hex, label }: { hex: string; label: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div
        className="w-12 h-12 rounded-full border-2 border-white/10 shadow-md"
        style={{ backgroundColor: hex }}
      />
      <span className="text-xs text-muted-foreground font-mono">{hex}</span>
      <span className="text-xs text-muted-foreground capitalize">{label}</span>
    </div>
  );
}

function Spinner({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const sz =
    size === "sm" ? "w-4 h-4 border-2" : size === "lg" ? "w-8 h-8 border-[3px]" : "w-5 h-5 border-2";
  return <div className={`${sz} rounded-full border-border border-t-primary animate-spin inline-block`} />;
}

function Card({
  title,
  badge,
  children,
}: {
  title: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-card border border-border rounded-xl p-5">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-semibold text-foreground text-sm uppercase tracking-wider">{title}</h3>
        {badge}
      </div>
      {children}
    </div>
  );
}

// ── Image Gallery ─────────────────────────────────────────────────────────────

function ImageGallery({ images }: { images: string[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [errors, setErrors] = useState<Set<string>>(new Set());
  const valid = images.filter((u) => !errors.has(u));

  if (valid.length === 0) {
    return (
      <p className="text-xs text-muted-foreground italic">
        No accessible images found — competitor CDN may block hotlinking. Images will still be uploaded to Shopify via URL.
      </p>
    );
  }

  return (
    <>
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
        {images.map((url) => {
          if (errors.has(url)) return null;
          return (
            <button
              key={url}
              onClick={() => setSelected(url)}
              className="aspect-square rounded-lg overflow-hidden border border-border hover:border-primary/60 transition-all bg-background"
            >
              <img
                src={url}
                alt=""
                className="w-full h-full object-cover"
                loading="lazy"
                onError={() => setErrors((s) => new Set([...s, url]))}
              />
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground mt-2">
        {valid.length} image{valid.length !== 1 ? "s" : ""} scraped — all uploaded to your Shopify product
      </p>
      {selected && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6"
          onClick={() => setSelected(null)}
        >
          <img
            src={selected}
            alt=""
            className="max-w-full max-h-full rounded-xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
          <button
            onClick={() => setSelected(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white text-xl"
          >
            ✕
          </button>
        </div>
      )}
    </>
  );
}

// ── CSS Preview ───────────────────────────────────────────────────────────────

function CSSPreview({ css }: { css: string }) {
  const [expanded, setExpanded] = useState(false);
  const lines = css.split("\n").length;

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs text-muted-foreground">
          {lines} lines · {(css.length / 1024).toFixed(1)} KB
        </span>
        <button
          onClick={() => setExpanded((e) => !e)}
          className="text-xs text-primary hover:underline"
        >
          {expanded ? "Collapse" : "Expand CSS"}
        </button>
      </div>
      <pre
        className={`text-xs text-muted-foreground bg-background border border-border rounded-lg p-4 overflow-x-auto ${
          expanded ? "" : "max-h-32 overflow-y-hidden"
        } transition-all`}
      >
        {css}
      </pre>
      {!expanded && (
        <div className="h-8 bg-gradient-to-t from-card to-transparent -mt-8 relative pointer-events-none rounded-b-lg" />
      )}
    </div>
  );
}

// ── Main Dashboard ────────────────────────────────────────────────────────────

export default function Dashboard() {
  const { toasts, push } = useToast();

  const [phase, setPhase] = useState<Phase>("idle");
  const [competitorUrl, setCompetitorUrl] = useState("");
  const [targetShopifyUrl] = useState("az2fjs-ch.myshopify.com");
  const [themeId] = useState("158775902441");
  const [staged, setStaged] = useState<StagedPayload | null>(null);
  const [result, setResult] = useState<ApproveResult | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  async function handleAnalyze() {
    if (!competitorUrl.trim()) {
      push("Please enter a competitor product URL", "error");
      return;
    }
    setPhase("analyzing");
    setStaged(null);
    setErrorMsg("");

    try {
      const res = await fetch("/api/stage-clone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ competitorUrl, targetShopifyUrl, themeId }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        staged?: StagedPayload;
        error?: string;
      };

      if (!res.ok || !data.success || !data.staged) {
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }

      setStaged(data.staged);
      setPhase("staged");
      const imgCount = data.staged.imageUrls?.length ?? 0;
      const animCount = data.staged.scrapedData.animationClasses?.length ?? 0;
      push(
        `Deep scan complete — ${imgCount} images, ${animCount} animation classes, CSS override generated`,
        "success",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setPhase("error");
      push(`Analysis failed: ${msg.slice(0, 80)}`, "error");
    }
  }

  async function handleApprove() {
    if (!staged) return;
    setPhase("approving");

    try {
      const res = await fetch("/api/approve-clone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetShopifyUrl: staged.targetShopifyUrl,
          themeId: staged.themeId,
          modifiedSettings: staged.modifiedSettings,
          productCopy: staged.productCopy,
          imageUrls: staged.imageUrls ?? [],
          cssOverride: staged.cssOverride ?? "",
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        result?: ApproveResult;
        error?: string;
      };

      if (!res.ok || !data.success || !data.result) {
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }

      setResult(data.result);
      setPhase("done");
      const uploaded = data.result.images?.uploaded ?? 0;
      const cssOk = data.result.cssInjection?.themePatched;
      push(
        `Full clone live! ${uploaded} images uploaded. CSS ${cssOk ? "injected ✓" : "queued"}.`,
        "success",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setPhase("error");
      push(`Push failed: ${msg.slice(0, 80)}`, "error");
    }
  }

  function handleDeny() {
    setStaged(null);
    setPhase("idle");
    push("Staged clone discarded", "info");
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <ToastContainer toasts={toasts} />

      {/* Header */}
      <header className="border-b border-border bg-card/50 backdrop-blur-sm sticky top-0 z-40">
        <div className="max-w-4xl mx-auto px-6 py-4 flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-primary/20 border border-primary/30 flex items-center justify-center text-lg">
            ⚡
          </div>
          <div>
            <h1 className="text-base font-bold text-foreground leading-none">Shopify Auto-Injector</h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              Deep Scan → AI Rewrite → CSS Inject → Approve → Push Live
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
            {targetShopifyUrl}
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-8 space-y-6">
        {/* URL Input */}
        <div className="bg-card border border-border rounded-xl p-6">
          <label className="block text-sm font-semibold text-foreground mb-2">
            Competitor Product URL
          </label>
          <p className="text-xs text-muted-foreground mb-4">
            Paste any Shopify product URL. The bot will deep-scan everything — all images, animations,
            sections, bundle content, colors, fonts — then inject a full CSS override into your store's
            theme and create a cloned product.
          </p>
          <div className="flex gap-3">
            <input
              type="url"
              className="flex-1 bg-background border border-border rounded-lg px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 transition"
              placeholder="https://competitor-store.com/products/their-product"
              value={competitorUrl}
              onChange={(e) => setCompetitorUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && phase === "idle") void handleAnalyze(); }}
              disabled={phase === "analyzing" || phase === "approving"}
            />
            <button
              onClick={() => void handleAnalyze()}
              disabled={phase === "analyzing" || phase === "approving"}
              className="flex items-center gap-2 px-5 py-2.5 bg-primary hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed text-primary-foreground font-semibold text-sm rounded-lg transition-all"
            >
              {phase === "analyzing" ? (
                <><Spinner size="sm" /> Scanning…</>
              ) : (
                <><span>🔍</span> Deep Scan &amp; Clone</>
              )}
            </button>
          </div>
        </div>

        {/* Analyzing progress */}
        {phase === "analyzing" && (
          <div className="fade-in bg-card border border-border rounded-xl p-8 flex flex-col items-center gap-4 text-center">
            <Spinner size="lg" />
            <div>
              <p className="font-semibold text-foreground">Full deep-clone in progress…</p>
              <p className="text-sm text-muted-foreground mt-1">
                Scraping all images, animations, bundles, sections, CSS → Pulling theme → AI rewriting
                everything + generating CSS override stylesheet
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 w-full mt-2">
              {[
                { icon: "🖼️", label: "Scraping Images" },
                { icon: "✨", label: "Detecting Animations" },
                { icon: "📦", label: "Extracting Bundles" },
                { icon: "🎨", label: "Generating CSS" },
              ].map((s, i) => (
                <div
                  key={i}
                  className="flex flex-col items-center gap-2 bg-background border border-border rounded-lg p-3"
                >
                  <span className="text-xl">{s.icon}</span>
                  <div className="flex items-center gap-1.5">
                    <Spinner size="sm" />
                    <span className="text-xs text-muted-foreground">{s.label}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Staging Area */}
        {(phase === "staged" || phase === "approving") && staged && (
          <div className="fade-in space-y-4">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-lg">🧪</span>
              <h2 className="text-base font-bold text-foreground">Full Clone Preview</h2>
              <span className="ml-auto text-xs bg-amber-900/40 border border-amber-700/50 text-amber-300 px-2.5 py-1 rounded-full font-medium">
                NOT yet live — awaiting approval
              </span>
            </div>

            {/* Stats bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { icon: "🖼️", label: "Images", value: String(staged.imageUrls?.length ?? 0) },
                { icon: "✨", label: "Animations", value: String(staged.scrapedData.animationClasses?.length ?? 0) },
                { icon: "📦", label: "Bundle Items", value: String(staged.scrapedData.copy.bundleItems?.length ?? 0) },
                { icon: "🎨", label: "CSS Size", value: `${((staged.cssOverride?.length ?? 0) / 1024).toFixed(1)} KB` },
              ].map((s, i) => (
                <div key={i} className="bg-card border border-border rounded-xl p-4 text-center">
                  <p className="text-2xl mb-1">{s.icon}</p>
                  <p className="text-xs text-muted-foreground mb-0.5">{s.label}</p>
                  <p className="text-sm font-bold text-foreground">{s.value}</p>
                </div>
              ))}
            </div>

            {/* Announcement bar */}
            {staged.scrapedData.copy.announcementBar && (
              <div className="bg-red-900/30 border border-red-700/40 rounded-xl px-5 py-3 flex items-center gap-3">
                <span className="text-sm">📢</span>
                <div>
                  <p className="text-xs font-semibold text-red-300 mb-0.5">Announcement Bar Scraped</p>
                  <p className="text-xs text-muted-foreground">{staged.scrapedData.copy.announcementBar}</p>
                </div>
              </div>
            )}

            {/* Images */}
            <Card
              title="Scraped Product Images"
              badge={
                <span className="text-xs font-mono bg-blue-900/40 border border-blue-700/40 text-blue-300 px-2 py-0.5 rounded">
                  {staged.imageUrls?.length ?? 0} found
                </span>
              }
            >
              <ImageGallery images={staged.imageUrls ?? []} />
            </Card>

            {/* Color Palette */}
            <Card title="Extracted Color Palette">
              <div className="flex gap-6 flex-wrap">
                {Object.entries(staged.scrapedData.colors).map(([label, hex]) => (
                  <ColorSwatch key={label} hex={hex} label={label} />
                ))}
                {/* Hard brand colors */}
                <ColorSwatch hex="#DD1D1D" label="brand primary" />
                <ColorSwatch hex="#001D39" label="brand accent" />
              </div>
            </Card>

            {/* CSS Override */}
            <Card
              title="Generated CSS Override"
              badge={
                <span className="text-xs bg-purple-900/40 border border-purple-700/40 text-purple-300 px-2 py-0.5 rounded font-medium">
                  Will inject into theme.liquid
                </span>
              }
            >
              {staged.cssOverride ? (
                <CSSPreview css={staged.cssOverride} />
              ) : (
                <p className="text-xs text-muted-foreground italic">No CSS override generated</p>
              )}
            </Card>

            {/* Product Copy */}
            <Card
              title="AI-Generated Product Copy"
              badge={
                <span className="text-xs font-mono bg-emerald-900/40 border border-emerald-700/40 text-emerald-300 px-2 py-0.5 rounded">
                  ${staged.productCopy.price}
                </span>
              }
            >
              <p className="font-semibold text-foreground text-lg leading-tight mb-3">
                {staged.productCopy.title}
              </p>
              <div
                className="html-preview text-sm text-muted-foreground max-h-64 overflow-y-auto border border-border rounded-lg p-4 bg-background"
                dangerouslySetInnerHTML={{ __html: staged.productCopy.body_html }}
              />
            </Card>

            {/* Bundle Items */}
            {staged.scrapedData.copy.bundleItems &&
              staged.scrapedData.copy.bundleItems.length > 0 && (
                <Card
                  title="Scraped Bundle Items"
                  badge={
                    <span className="text-xs font-mono bg-orange-900/40 border border-orange-700/40 text-orange-300 px-2 py-0.5 rounded">
                      {staged.scrapedData.copy.bundleItems.length} items
                    </span>
                  }
                >
                  <div className="max-h-48 overflow-y-auto space-y-1.5">
                    {staged.scrapedData.copy.bundleItems.slice(0, 20).map((item, i) => (
                      <div
                        key={i}
                        className="flex items-start gap-2 bg-background rounded-lg px-3 py-2 border border-border"
                      >
                        <span className="text-xs text-emerald-400 mt-0.5">✓</span>
                        <span className="text-xs text-muted-foreground">{item}</span>
                      </div>
                    ))}
                  </div>
                </Card>
              )}

            {/* Product Sections */}
            {staged.scrapedData.copy.allSections &&
              staged.scrapedData.copy.allSections.length > 0 && (
                <Card
                  title="Scraped Page Sections"
                  badge={
                    <span className="text-xs font-mono bg-purple-900/40 border border-purple-700/40 text-purple-300 px-2 py-0.5 rounded">
                      {staged.scrapedData.copy.allSections.length} sections
                    </span>
                  }
                >
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {staged.scrapedData.copy.allSections.map((s, i) => (
                      <div key={i} className="bg-background rounded-lg px-4 py-2.5 border border-border">
                        <p className="text-xs font-semibold text-foreground mb-0.5">{s.heading}</p>
                        <p className="text-xs text-muted-foreground line-clamp-2">{s.body}</p>
                      </div>
                    ))}
                  </div>
                </Card>
              )}

            {/* Boss's Law */}
            <Card
              title="Boss's Law — CTA Enforcement"
              badge={
                <span className="text-xs bg-emerald-900/40 border border-emerald-700/40 text-emerald-300 px-2 py-0.5 rounded font-medium">
                  ✓ Confirmed
                </span>
              }
            >
              <div className="space-y-2">
                {Object.entries(staged.localeCTAs).map(([key, value]) => (
                  <div
                    key={key}
                    className="flex items-center justify-between bg-background rounded-lg px-4 py-2.5 border border-border"
                  >
                    <span className="text-xs font-mono text-muted-foreground">{key}</span>
                    <span className="text-xs font-semibold text-emerald-400 font-mono">"{value}"</span>
                  </div>
                ))}
              </div>
            </Card>

            {/* Action Buttons */}
            <div className="flex gap-4 pt-2">
              <button
                onClick={() => void handleApprove()}
                disabled={phase === "approving"}
                className="flex-1 flex items-center justify-center gap-2 py-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold text-base rounded-xl transition-all shadow-lg shadow-emerald-900/40"
              >
                {phase === "approving" ? (
                  <><Spinner size="sm" /> Injecting into Shopify…</>
                ) : (
                  <><span>🚀</span> Approve &amp; Push Full Clone Live</>
                )}
              </button>
              <button
                onClick={handleDeny}
                disabled={phase === "approving"}
                className="px-8 flex items-center justify-center gap-2 py-4 bg-card border border-border hover:border-red-700 hover:bg-red-950/30 disabled:opacity-60 disabled:cursor-not-allowed text-foreground hover:text-red-300 font-bold text-base rounded-xl transition-all"
              >
                <span>❌</span> Discard
              </button>
            </div>
          </div>
        )}

        {/* Approving overlay */}
        {phase === "approving" && (
          <div className="fade-in bg-card border border-border rounded-xl p-6 flex items-center gap-4">
            <Spinner size="lg" />
            <div>
              <p className="font-semibold text-foreground">Full clone injection in progress…</p>
              <p className="text-sm text-muted-foreground">
                Pushing settings · Injecting CSS into theme.liquid · Creating product ·
                Uploading images · Enforcing CTAs — all running in parallel.
              </p>
            </div>
          </div>
        )}

        {/* Done */}
        {phase === "done" && result && (
          <div className="fade-in space-y-4">
            <div className="bg-emerald-900/20 border border-emerald-700/40 rounded-xl p-6 text-center">
              <div className="text-4xl mb-3">🚀</div>
              <h2 className="text-xl font-bold text-emerald-300 mb-1">Full Clone Live on Shopify!</h2>
              <p className="text-sm text-muted-foreground">
                CSS injected into theme · Product created · Images uploaded · Boss's Law CTAs enforced
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                {
                  icon: "🎨",
                  label: "Theme Settings",
                  value: result.themeUpdate.success ? "Pushed ✓" : "Failed",
                  ok: result.themeUpdate.success,
                },
                {
                  icon: "💉",
                  label: "CSS Injected",
                  value: result.cssInjection?.themePatched
                    ? "Live in theme ✓"
                    : result.cssInjection?.cssAsset
                    ? "Asset pushed ✓"
                    : "Failed",
                  ok: !!(result.cssInjection?.cssAsset),
                },
                {
                  icon: "🖼️",
                  label: "Images",
                  value: `${result.images?.uploaded ?? 0} uploaded ✓`,
                  ok: (result.images?.uploaded ?? 0) > 0,
                },
                {
                  icon: "📝",
                  label: "CTAs",
                  value: result.localeCTAs.success ? "Enforced ✓" : "Failed",
                  ok: result.localeCTAs.success,
                },
              ].map((s, i) => (
                <div key={i} className="bg-card border border-border rounded-xl p-4 text-center">
                  <p className="text-2xl mb-1">{s.icon}</p>
                  <p className="text-xs text-muted-foreground mb-1">{s.label}</p>
                  <p
                    className={`text-sm font-semibold ${
                      s.ok ? "text-emerald-400" : "text-red-400"
                    }`}
                  >
                    {s.value}
                  </p>
                </div>
              ))}
            </div>

            <div className="bg-card border border-border rounded-xl p-5 space-y-3">
              <p className="text-sm font-semibold text-foreground">Quick Links</p>
              <div className="flex flex-col gap-2">
                <a
                  href={result.product.storefrontUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-sm text-primary hover:underline"
                >
                  <span>🛍️</span> View Product on Storefront →
                </a>
                <a
                  href={result.product.adminUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-sm text-primary hover:underline"
                >
                  <span>⚙️</span> Edit in Shopify Admin →
                </a>
                <a
                  href={`https://az2fjs-ch.myshopify.com`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-sm text-primary hover:underline"
                >
                  <span>🏪</span> View Storefront (see CSS changes) →
                </a>
              </div>
            </div>

            <button
              onClick={() => {
                setPhase("idle");
                setStaged(null);
                setResult(null);
                setCompetitorUrl("");
              }}
              className="w-full py-3 bg-card border border-border hover:border-primary/50 text-sm font-semibold rounded-xl transition-all"
            >
              ← Clone Another Product
            </button>
          </div>
        )}

        {/* Error */}
        {phase === "error" && (
          <div className="fade-in bg-red-950/30 border border-red-700/40 rounded-xl p-6">
            <div className="flex items-start gap-3">
              <span className="text-2xl mt-0.5">❌</span>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-red-300 mb-1">Pipeline Error</p>
                <p className="text-sm text-red-400/80 break-words">{errorMsg}</p>
                <button
                  onClick={() => { setPhase("idle"); setErrorMsg(""); }}
                  className="mt-3 text-sm text-muted-foreground hover:text-foreground underline"
                >
                  ← Try again
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
