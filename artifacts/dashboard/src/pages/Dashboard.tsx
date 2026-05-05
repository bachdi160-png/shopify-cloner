import { useState, useRef } from "react";

// ── Types ─────────────────────────────────────────────────────────────────────

interface ScrapeInfo {
  storeName: string;
  homeUrl: string;
  colors: { primary: string; secondary: string; background: string; text: string };
  fonts: string[];
  navLinks: Array<{ text: string; href: string }>;
  announcement: string;
  homeImages: string[];
  productImages: string[];
  allImages: string[];
  productTitle: string;
  productPrice: string;
  originalPrice: string;
  bundleItems: string[];
  homeSections: Array<{ heading: string }>;
}

interface StagedDeepClone {
  productUrl: string;
  homeUrl: string;
  targetShopifyUrl: string;
  themeId: string;
  storeName: string;
  scrape: ScrapeInfo;
  themeFiles: Record<string, string>;
  themeFilesFullSize: Record<string, number>;
  _fullThemeFiles: Record<string, string>;
}

interface ApproveResult {
  theme: { pushed: string[]; failed: string[]; fileCount: number };
  product: { title: string; adminUrl: string; storefrontUrl: string };
  images: { uploaded: number; failed: number };
  localeCTAs: { success: boolean };
  storeUrl: string;
  homeUrl: string;
  productUrl: string;
}

type Phase = "idle" | "scanning" | "staged" | "approving" | "done" | "error";

// ── Toast ─────────────────────────────────────────────────────────────────────

interface ToastItem { id: number; message: string; type: "success" | "error" | "info" }

function useToast() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);
  const push = (message: string, type: ToastItem["type"] = "info") => {
    const id = ++counter.current;
    setToasts((t) => [...t, { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  };
  return { toasts, push };
}

function ToastContainer({ toasts }: { toasts: ToastItem[] }) {
  return (
    <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-2">
      {toasts.map((t) => (
        <div key={t.id} className={`flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium shadow-xl border ${
          t.type === "success" ? "bg-emerald-900/90 border-emerald-700 text-emerald-100"
          : t.type === "error" ? "bg-red-900/90 border-red-700 text-red-100"
          : "bg-blue-900/90 border-blue-700 text-blue-100"}`}>
          {t.type === "success" ? "✅" : t.type === "error" ? "❌" : "ℹ️"} {t.message}
        </div>
      ))}
    </div>
  );
}

// ── UI Components ─────────────────────────────────────────────────────────────

function Spinner({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const sz = size === "sm" ? "w-4 h-4 border-2" : size === "lg" ? "w-8 h-8 border-[3px]" : "w-5 h-5 border-2";
  return <div className={`${sz} rounded-full border-border border-t-primary animate-spin inline-block`} />;
}

function Card({ title, badge, children }: { title: string; badge?: React.ReactNode; children: React.ReactNode }) {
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

function ColorSwatch({ hex, label }: { hex: string; label: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="w-10 h-10 rounded-full border-2 border-white/10 shadow-md" style={{ backgroundColor: hex }} />
      <span className="text-xs text-muted-foreground font-mono">{hex}</span>
      <span className="text-xs text-muted-foreground capitalize">{label}</span>
    </div>
  );
}

function ImageGrid({ images, label }: { images: string[]; label: string }) {
  const [errors, setErrors] = useState<Set<string>>(new Set());
  const valid = images.filter((u) => !errors.has(u));
  if (valid.length === 0) return <p className="text-xs text-muted-foreground italic">No images loaded</p>;
  return (
    <>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
        {valid.slice(0, 10).map((url) => (
          <div key={url} className="aspect-square rounded-lg overflow-hidden border border-border bg-background">
            <img src={url} alt="" className="w-full h-full object-cover" loading="lazy"
              onError={() => setErrors((s) => new Set([...s, url]))} />
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground mt-2">{valid.length} {label}</p>
    </>
  );
}

function FilePreview({ name, size, preview }: { name: string; size: number; preview: string }) {
  const [expanded, setExpanded] = useState(false);
  const ext = name.split(".").pop() ?? "";
  const icon = ext === "liquid" ? "💧" : ext === "css" ? "🎨" : ext === "json" ? "📋" : "📄";
  return (
    <div className="bg-background border border-border rounded-lg overflow-hidden">
      <button onClick={() => setExpanded((e) => !e)}
        className="w-full flex items-center gap-3 px-4 py-3 hover:bg-white/5 transition-all text-left">
        <span className="text-lg">{icon}</span>
        <span className="flex-1 text-xs font-mono text-foreground">{name}</span>
        <span className="text-xs text-muted-foreground">{(size / 1024).toFixed(1)} KB</span>
        <span className="text-xs text-primary">{expanded ? "▲" : "▼"}</span>
      </button>
      {expanded && (
        <pre className="text-xs text-muted-foreground p-4 overflow-x-auto max-h-48 overflow-y-auto border-t border-border bg-black/20">
          {preview.replace("...", "\n...")}
        </pre>
      )}
    </div>
  );
}

// ── Scanning Steps Animation ──────────────────────────────────────────────────

const SCAN_STEPS = [
  { icon: "🏠", label: "Scraping Home Page", sublabel: "Layout, hero, nav, sections, colors" },
  { icon: "📦", label: "Scraping Product Page", sublabel: "Images, pricing, bundle items, CTAs" },
  { icon: "📸", label: "Capturing Screenshots", sublabel: "Full-page visual snapshots for AI" },
  { icon: "🤖", label: "Gemini Vision Analysis", sublabel: "AI reads screenshots + HTML" },
  { icon: "💧", label: "Generating Liquid Templates", sublabel: "theme.liquid, sections, templates" },
  { icon: "🎨", label: "Generating CSS Override", sublabel: "Fonts, colors, animations, layout" },
];

function ScanningProgress() {
  const [step, setStep] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useState(() => {
    timerRef.current = setInterval(() => {
      setStep((s) => Math.min(s + 1, SCAN_STEPS.length - 1));
    }, 8000);
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  });

  return (
    <div className="fade-in bg-card border border-border rounded-xl p-8 space-y-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <Spinner size="lg" />
        <div>
          <p className="font-bold text-foreground text-lg">Full Website Clone In Progress</p>
          <p className="text-sm text-muted-foreground mt-1">
            Scanning home page + product page → AI generates complete Shopify theme
          </p>
        </div>
      </div>
      <div className="space-y-2">
        {SCAN_STEPS.map((s, i) => (
          <div key={i} className={`flex items-center gap-3 px-4 py-3 rounded-lg border transition-all ${
            i < step ? "bg-emerald-900/20 border-emerald-700/40"
            : i === step ? "bg-primary/10 border-primary/40"
            : "bg-background border-border opacity-40"
          }`}>
            <span className="text-lg">{s.icon}</span>
            <div className="flex-1">
              <p className="text-sm font-semibold text-foreground">{s.label}</p>
              <p className="text-xs text-muted-foreground">{s.sublabel}</p>
            </div>
            <span className="text-sm">
              {i < step ? "✅" : i === step ? <Spinner size="sm" /> : "⏳"}
            </span>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground text-center">
        This takes 60–120 seconds. Gemini is analyzing 2 full-page screenshots + HTML to generate your Liquid templates.
      </p>
    </div>
  );
}

// ── Main Dashboard ────────────────────────────────────────────────────────────

const TARGET_STORE = "az2fjs-ch.myshopify.com";
// Staging theme: must be UNPUBLISHED. Pipeline pushes here then auto-publishes it live.
// Current rotation: Horizon=unpublished, shrine-pro=unpublished, Ride=unpublished
const THEME_ID = "158775705833"; // Horizon — unpublished staging theme (Ride is now live)

export default function Dashboard() {
  const { toasts, push } = useToast();
  const [phase, setPhase] = useState<Phase>("idle");
  const [productUrl, setProductUrl] = useState("https://www.medicalnote.in/products/all-medical-notes-bundle");
  const [staged, setStaged] = useState<StagedDeepClone | null>(null);
  const [result, setResult] = useState<ApproveResult | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  async function handleScan() {
    if (!productUrl.trim()) { push("Enter a competitor product URL", "error"); return; }
    setPhase("scanning");
    setStaged(null);
    setErrorMsg("");

    try {
      const res = await fetch("/api/deep-clone-stage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productUrl, targetShopifyUrl: TARGET_STORE, themeId: THEME_ID }),
      });
      const data = (await res.json()) as { success?: boolean; staged?: StagedDeepClone; error?: string };
      if (!res.ok || !data.success || !data.staged) throw new Error(data.error ?? `HTTP ${res.status}`);
      setStaged(data.staged);
      setPhase("staged");
      push(`Deep clone ready — ${data.staged.scrape.allImages.length} images, ${Object.keys(data.staged.themeFiles).length} theme files generated`, "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setPhase("error");
      push(`Scan failed: ${msg.slice(0, 80)}`, "error");
    }
  }

  async function handleApprove() {
    if (!staged) return;
    setPhase("approving");

    try {
      const res = await fetch("/api/deep-clone-approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetShopifyUrl: staged.targetShopifyUrl,
          themeId: staged.themeId,
          productTitle: staged.scrape.productTitle,
          productPrice: staged.scrape.productPrice || "27.00",
          productImages: staged.scrape.allImages,
          themeFiles: staged._fullThemeFiles,
        }),
      });
      const data = (await res.json()) as { success?: boolean; result?: ApproveResult; error?: string };
      if (!res.ok || !data.success || !data.result) throw new Error(data.error ?? `HTTP ${res.status}`);
      setResult(data.result);
      setPhase("done");
      push(`🚀 Live! ${data.result.theme.fileCount} theme files pushed. ${data.result.images.uploaded} images uploaded.`, "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setPhase("error");
      push(`Push failed: ${msg.slice(0, 80)}`, "error");
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <ToastContainer toasts={toasts} />

      {/* Header */}
      <header className="border-b border-border bg-card/50 backdrop-blur-sm sticky top-0 z-40">
        <div className="max-w-5xl mx-auto px-6 py-4 flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-primary/20 border border-primary/30 flex items-center justify-center text-lg">⚡</div>
          <div>
            <h1 className="text-base font-bold text-foreground leading-none">Shopify Website Cloner</h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              Scan Home + Product → AI Vision → Generate Liquid Templates → Push Live
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
            {TARGET_STORE}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8 space-y-6">

        {/* URL Input */}
        <div className="bg-card border border-border rounded-xl p-6">
          <label className="block text-sm font-bold text-foreground mb-1">
            🔍 Competitor Product URL
          </label>
          <p className="text-xs text-muted-foreground mb-4">
            Paste any competitor product page URL. The bot will scan the <strong>entire website</strong> — home page + product page — capturing every visual element, color, font, layout, section, and image. Then Gemini AI generates matching Shopify Liquid templates and pushes them to your store.
          </p>
          <div className="flex gap-3">
            <input
              type="url"
              className="flex-1 bg-background border border-border rounded-lg px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 transition"
              placeholder="https://competitor-store.com/products/their-product"
              value={productUrl}
              onChange={(e) => setProductUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && phase === "idle") void handleScan(); }}
              disabled={phase === "scanning" || phase === "approving"}
            />
            <button
              onClick={() => void handleScan()}
              disabled={phase === "scanning" || phase === "approving"}
              className="flex items-center gap-2 px-6 py-2.5 bg-primary hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed text-primary-foreground font-bold text-sm rounded-lg transition-all"
            >
              {phase === "scanning" ? <><Spinner size="sm" /> Scanning…</> : <><span>🚀</span> Deep Clone Website</>}
            </button>
          </div>
          <p className="text-xs text-muted-foreground mt-3 flex items-center gap-2">
            <span>💡</span>
            Home page URL is auto-detected from the product URL. Both pages are scanned with full screenshots.
          </p>
        </div>

        {/* Scanning */}
        {phase === "scanning" && <ScanningProgress />}

        {/* Staged Preview */}
        {(phase === "staged" || phase === "approving") && staged && (
          <div className="fade-in space-y-4">
            <div className="flex items-center gap-3 mb-2">
              <span className="text-2xl">🧬</span>
              <div>
                <h2 className="text-base font-bold text-foreground">Clone Ready — "{staged.storeName}"</h2>
                <p className="text-xs text-muted-foreground">
                  Home: <a href={staged.homeUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{staged.homeUrl}</a>
                  {" · "}
                  Product: <a href={staged.productUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">view</a>
                </p>
              </div>
              <span className="ml-auto text-xs bg-amber-900/40 border border-amber-700/50 text-amber-300 px-3 py-1 rounded-full font-medium">
                Awaiting approval
              </span>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { icon: "💧", label: "Theme Files", value: `${Object.keys(staged.themeFiles).length} files` },
                { icon: "🖼️", label: "Images", value: `${staged.scrape.allImages.length} found` },
                { icon: "📦", label: "Bundle Items", value: `${staged.scrape.bundleItems.length}` },
                { icon: "🔗", label: "Nav Links", value: `${staged.scrape.navLinks.length} scraped` },
              ].map((s, i) => (
                <div key={i} className="bg-card border border-border rounded-xl p-4 text-center">
                  <p className="text-2xl mb-1">{s.icon}</p>
                  <p className="text-xs text-muted-foreground mb-0.5">{s.label}</p>
                  <p className="text-sm font-bold text-foreground">{s.value}</p>
                </div>
              ))}
            </div>

            {/* Announcement bar */}
            {staged.scrape.announcement && (
              <div className="bg-yellow-900/20 border border-yellow-700/40 rounded-xl px-5 py-3 flex items-center gap-3">
                <span>📢</span>
                <div>
                  <p className="text-xs font-semibold text-yellow-300">Announcement Bar</p>
                  <p className="text-sm text-foreground font-medium">{staged.scrape.announcement}</p>
                </div>
              </div>
            )}

            {/* Two-column: home + product */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Card title="🏠 Home Page — Scraped" badge={
                <span className="text-xs bg-blue-900/40 border border-blue-700/40 text-blue-300 px-2 py-0.5 rounded">{staged.scrape.homeSections.length} sections</span>
              }>
                <div className="space-y-3">
                  <div className="flex gap-3 flex-wrap">
                    {Object.entries(staged.scrape.colors).map(([label, hex]) => (
                      <ColorSwatch key={label} hex={hex} label={label} />
                    ))}
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground mb-1 font-semibold">FONTS</p>
                    <p className="text-xs text-foreground">{staged.scrape.fonts.slice(0, 3).join(", ")}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground mb-1.5 font-semibold">NAV LINKS</p>
                    <div className="flex flex-wrap gap-1.5">
                      {staged.scrape.navLinks.slice(0, 8).map((l, i) => (
                        <span key={i} className="text-xs bg-background border border-border rounded px-2 py-1">{l.text}</span>
                      ))}
                    </div>
                  </div>
                  {staged.scrape.homeImages.length > 0 && (
                    <ImageGrid images={staged.scrape.homeImages.slice(0, 6)} label="home images scraped" />
                  )}
                </div>
              </Card>

              <Card title="📦 Product Page — Scraped" badge={
                <span className="text-xs bg-emerald-900/40 border border-emerald-700/40 text-emerald-300 px-2 py-0.5 rounded">{staged.scrape.productPrice}</span>
              }>
                <div className="space-y-3">
                  <div>
                    <p className="text-xs text-muted-foreground mb-1">PRODUCT TITLE</p>
                    <p className="text-sm font-bold text-foreground leading-tight">{staged.scrape.productTitle}</p>
                  </div>
                  {staged.scrape.originalPrice && (
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-red-400">{staged.scrape.productPrice}</span>
                      <span className="text-xs line-through text-muted-foreground">{staged.scrape.originalPrice}</span>
                    </div>
                  )}
                  {staged.scrape.productImages.length > 0 && (
                    <ImageGrid images={staged.scrape.productImages.slice(0, 5)} label="product images" />
                  )}
                  {staged.scrape.bundleItems.length > 0 && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-1.5 font-semibold">BUNDLE ITEMS ({staged.scrape.bundleItems.length})</p>
                      <div className="max-h-36 overflow-y-auto space-y-1">
                        {staged.scrape.bundleItems.slice(0, 12).map((item, i) => (
                          <div key={i} className="flex gap-2 text-xs text-muted-foreground">
                            <span className="text-emerald-400 shrink-0">✓</span>
                            <span>{item.slice(0, 80)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </Card>
            </div>

            {/* Generated Theme Files */}
            <Card title="💧 Generated Shopify Liquid Theme Files" badge={
              <span className="text-xs bg-purple-900/40 border border-purple-700/40 text-purple-300 px-2 py-0.5 rounded">
                {Object.keys(staged.themeFiles).length} files — will replace theme
              </span>
            }>
              <p className="text-xs text-muted-foreground mb-3">
                These files will be pushed directly to your Shopify theme. Click any file to preview the generated code.
              </p>
              <div className="space-y-2">
                {Object.entries(staged.themeFiles).map(([name, preview]) => (
                  <FilePreview
                    key={name}
                    name={name}
                    size={staged.themeFilesFullSize[name] ?? preview.length}
                    preview={preview}
                  />
                ))}
              </div>
            </Card>

            {/* Boss's Law */}
            <div className="bg-card border border-border rounded-xl px-5 py-4 flex items-center gap-3">
              <span className="text-2xl">👑</span>
              <div>
                <p className="text-sm font-bold text-foreground">Boss's Law — CTAs Enforced</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  All buttons will say: <strong className="text-emerald-400">"instant Donwload pdf"</strong> ·{" "}
                  <strong className="text-emerald-400">"Follow on youtube"</strong> ·{" "}
                  <strong className="text-emerald-400">"follow on tiktok"</strong>
                </p>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex gap-4 pt-2">
              <button
                onClick={() => void handleApprove()}
                disabled={phase === "approving"}
                className="flex-1 flex items-center justify-center gap-2 py-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold text-base rounded-xl transition-all shadow-lg shadow-emerald-900/40"
              >
                {phase === "approving"
                  ? <><Spinner size="sm" /> Pushing {Object.keys(staged._fullThemeFiles ?? {}).length} theme files to Shopify…</>
                  : <><span>🚀</span> Approve — Push Full Clone to Shopify Live</>}
              </button>
              <button
                onClick={() => { setStaged(null); setPhase("idle"); }}
                disabled={phase === "approving"}
                className="px-8 py-4 bg-card border border-border hover:border-red-700 hover:bg-red-950/30 disabled:opacity-60 text-foreground hover:text-red-300 font-bold rounded-xl transition-all"
              >
                ❌ Discard
              </button>
            </div>
          </div>
        )}

        {/* Done */}
        {phase === "done" && result && (
          <div className="fade-in space-y-4">
            <div className="bg-emerald-900/20 border border-emerald-700/40 rounded-xl p-8 text-center">
              <div className="text-5xl mb-4">🎉</div>
              <h2 className="text-2xl font-bold text-emerald-300 mb-2">Your Store Now Looks Like The Competitor!</h2>
              <p className="text-sm text-muted-foreground">
                {result.theme.fileCount} Liquid theme files pushed · {result.images.uploaded} images uploaded · CTAs enforced
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { icon: "💧", label: "Theme Files Pushed", value: `${result.theme.fileCount} files ✓`, ok: result.theme.fileCount > 0 },
                { icon: "🖼️", label: "Images Uploaded", value: `${result.images.uploaded} uploaded ✓`, ok: result.images.uploaded > 0 },
                { icon: "📝", label: "Product Created", value: result.product.title ? "Created ✓" : "Failed", ok: !!result.product.title },
                { icon: "👑", label: "Boss's Law CTAs", value: result.localeCTAs.success ? "Enforced ✓" : "Pending", ok: result.localeCTAs.success },
              ].map((s, i) => (
                <div key={i} className="bg-card border border-border rounded-xl p-4 text-center">
                  <p className="text-2xl mb-1">{s.icon}</p>
                  <p className="text-xs text-muted-foreground mb-1">{s.label}</p>
                  <p className={`text-sm font-semibold ${s.ok ? "text-emerald-400" : "text-red-400"}`}>{s.value}</p>
                </div>
              ))}
            </div>

            {result.theme.failed.length > 0 && (
              <div className="bg-amber-900/20 border border-amber-700/40 rounded-xl p-4">
                <p className="text-xs font-semibold text-amber-300 mb-2">Some files failed (CLI may need re-auth):</p>
                {result.theme.failed.map((f) => <p key={f} className="text-xs text-muted-foreground font-mono">{f}</p>)}
              </div>
            )}

            <div className="bg-card border border-border rounded-xl p-5 space-y-3">
              <p className="text-sm font-bold text-foreground">🔗 See Your Cloned Store</p>
              <div className="flex flex-col gap-2">
                <a href={result.homeUrl} target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-2 text-sm text-primary hover:underline">
                  🏠 View Your Home Page (see the cloned design) →
                </a>
                <a href={result.productUrl} target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-2 text-sm text-primary hover:underline">
                  📦 View Your Product Page →
                </a>
                <a href={result.product.adminUrl} target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-2 text-sm text-primary hover:underline">
                  ⚙️ Edit Product in Shopify Admin →
                </a>
              </div>
            </div>

            <button
              onClick={() => { setPhase("idle"); setStaged(null); setResult(null); }}
              className="w-full py-3 bg-card border border-border hover:border-primary/50 text-sm font-semibold rounded-xl transition-all"
            >
              ← Clone Another Website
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
