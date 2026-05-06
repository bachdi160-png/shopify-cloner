# Shopify Auto-Injector

A production-ready "deep clone" pipeline. Paste a competitor Shopify product URL → scrape home + product page → Gemini Vision generates 13 Liquid theme files → push to az2fjs-ch.myshopify.com in ~30 seconds. Includes an AI Compare Engine that scores 13 visual categories 0–100 and auto-patches low-scoring sections.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — API server (port 8080)
- `pnpm --filter @workspace/dashboard run dev` — React dashboard (auto-assigned port)
- `pnpm run typecheck` — full workspace typecheck

**Required secrets**: `SHOPIFY_ACCESS_TOKEN`, `SESSION_SECRET`  
**Auto-set by Replit AI Integrations**: `AI_INTEGRATIONS_GEMINI_BASE_URL`, `AI_INTEGRATIONS_GEMINI_API_KEY`  
**Runtime**: `PORT` (set by workflow), `WORKSPACE_ROOT=/home/runner/workspace` (required for Shopify CLI)

## Stack

- **Monorepo**: pnpm workspaces, Node 24, TypeScript 5.9
- **API**: Express 5 + esbuild ESM bundle
- **AI**: `@google/genai` → gemini-2.5-flash (multi-image Vision)
- **Scraper**: Puppeteer (stealth, full-page screenshots)
- **Shopify**: `shopify` CLI via PTY (`script -q /dev/null`) + REST API

## Where things live

```
artifacts/api-server/src/
├── modules/
│   ├── site-scraper.ts      — Puppeteer stealth scraper (home + product page)
│   ├── theme-generator.ts   — Gemini Vision → 13 Liquid/JSON theme files
│   ├── shopify.ts           — CLI push, product create, image upload
│   └── comparison-engine.ts — AI Compare: screenshots → dual-image Gemini → JSON scores → auto-fix
└── routes/
    ├── deep-clone.ts        — POST /api/deep-clone-stage + /api/deep-clone-approve
    └── compare.ts           — POST /api/compare + /api/compare-fix

artifacts/dashboard/src/pages/Dashboard.tsx — full React UI
```

**Theme ID (live)**: `158775705833` (Horizon on az2fjs-ch.myshopify.com)

## Architecture decisions

- **13 theme files** (not 8): added sections for socialProof, testimonials, FAQ, CTA, plus product section, totaling 7 home sections + product + layout + CSS + 2 templates + locales.
- **Home page bypass**: `layout.liquid` renders home sections via `{% section %}` inside `{%- if template == 'index' -%}` to prevent Shopify's section customization data from overriding cloned content.
- **PTY push**: `runCommand` wraps CLI calls in `script -q /dev/null -c "..."` so CLI detects `isTTY=true`. Feeds `y\n` every 400ms, kills after 120s. No hanging prompts.
- **Image upload**: downloads via Googlebot UA → re-uploads as base64 `attachment` to REST API (bypasses CDN blocks on server-side fetch).
- **Gemini JSON mode**: `responseMimeType: "application/json"` + 8192 token limit prevents truncated/malformed JSON. 4-attempt fallback parser with state-machine quote repair as safety net.

## Product

- **Deep Clone**: paste competitor URL → stage (scrape + AI generate) → approve (push theme + create product + upload images)
- **Boss's Law CTAs** preserved on every clone: `"instant Donwload pdf"` (add to cart), `"Follow on youtube"`, `"follow on tiktok"` (footer)
- **AI Compare Engine**: screenshots both sites → Gemini Vision scores 13 categories (0–100) → auto-fix patches Liquid files for categories scoring < 87%
- **Dashboard UI**: ScoreRing, CategoryCard expand/collapse, side-by-side screenshots, Auto-Fix All button

## User preferences

- Boss's Law CTAs must NEVER be changed or removed
- Store: `az2fjs-ch.myshopify.com`, live theme Horizon `#158775705833`
- `--allow-live` flag used on all theme pushes

## Gotchas

- `WORKSPACE_ROOT` must be set for Shopify CLI `cwd` — default is `/home/runner/workspace`
- `isBadTitle()` rejects: menu/nav words, CSS syntax, single words, HTML-looking strings
- Comparison engine: `rawLen` < 500 means Gemini truncated → increase `maxOutputTokens`
- `shopify theme publish --force` must follow `theme push` or the live theme won't update

## Pointers

- `.local/skills/pnpm-workspace` — monorepo conventions
- `.local/skills/ai-integrations-gemini` — Gemini SDK setup
