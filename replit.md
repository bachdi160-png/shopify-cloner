# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Build**: esbuild ESM bundle

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm --filter @workspace/api-server run dev` — run API server locally

See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.

---

## Shopify Auto-Injector

A production-ready "deep clone" pipeline. Paste a competitor Shopify product URL → scrape home + product page → Gemini Vision generates complete Liquid theme files → push to az2fjs-ch.myshopify.com in ~30 seconds.

### Architecture

```
artifacts/api-server/src/
├── modules/
│   ├── site-scraper.ts    — Puppeteer stealth scraper (home + product page)
│   ├── theme-generator.ts — Gemini Vision → 8 Liquid/JSON theme files
│   └── shopify.ts         — CLI push, product create, image upload
└── routes/
    └── deep-clone.ts      — /api/deep-clone-stage + /api/deep-clone-approve

artifacts/dashboard/src/
└── pages/Dashboard.tsx    — React UI (THEME_ID = "158775705833" Horizon live)
```

### Pipeline

**Stage** (`POST /api/deep-clone-stage`):
1. Puppeteer scrapes home page + product page (screenshots + DOM)
2. Gemini Vision analyzes screenshots → generates 8 theme files

**Approve** (`POST /api/deep-clone-approve`):
- **Phase 1a (parallel)**: `pushThemeFiles` + `createProduct`
  - Writes 8 files to tmpDir → `shopify theme push --allow-live --only <file> ...`
  - `shopify theme publish --force` makes it live
  - Locale CTAs baked into `locales/en.default.json` (no separate CLI call)
- **Phase 2**: `uploadProductImages` — base64 attachment upload (bypasses CDN blocks)

### Generated Theme Files (8)

| File | Purpose |
|------|---------|
| `layout/theme.liquid` | Full layout: announcement bar, nav, header, footer. Home page renders sections directly via `{%- if template == 'index' -%}` instead of `{{ content_for_layout }}` to bypass Shopify's section customization override |
| `assets/competitor-clone.css` | All custom styles |
| `sections/clone-home-hero.liquid` | Hero section with product image, CTA, trust badge |
| `sections/clone-home-features.liquid` | Feature grid section |
| `sections/clone-product-main.liquid` | Product page: image gallery, add-to-cart, bundle items |
| `templates/index.json` | Home page template (sections order) |
| `templates/product.json` | Product template |
| `locales/en.default.json` | Boss's Law CTAs baked in: `"instant Donwload pdf"` as add_to_cart label |

### Boss's Law CTAs (preserved on every clone)

- `"instant Donwload pdf"` — add to cart / buy now button
- `"Follow on youtube"` — social link in footer
- `"follow on tiktok"` — social link in footer

### Performance

- Full pipeline: ~23–35 seconds end-to-end
- Theme push: ~12–13s (8 files, `--allow-live`, `--only` flags)
- Product create: parallel with theme push
- Image upload: 19–20/20 images via base64 attachment (Googlebot UA, 15s timeout)
- No hanging prompts: reactive `y\n` PTY feed every 400ms + 120s kill timer

### Key Implementation Details

- `runCommand`: uses `script -q /dev/null -c "..."` PTY wrapper so CLI sees `isTTY=true`. Feeds `y\n` every 400ms via setInterval, 120s killTimer.
- `pushThemeFiles`: two-step push (`--allow-live`) then publish (`--force`). Placeholder `locales/en.default.json` only written when user does NOT supply their own.
- `buildFallbackHomeHero`: robust sanitization — skips NAV_HEADINGS (menu, home, cart, etc.), strips CSS syntax (`{};` / `px`), single-word headings, and HTML-tag-looking strings. Falls back to product title → page title → hardcoded default.
- Home page hero/features rendered via `{% section %}` in layout.liquid (not via templates/index.json) so Shopify's existing section customization data can't override it.
- Image upload: downloads via Googlebot UA → uploads as base64 `attachment` to Shopify REST `/products/:id/images.json`.

### Target Store

- Store: `az2fjs-ch.myshopify.com`
- Live theme: **Horizon** (`#158775705833`) — `--allow-live` handles this
- Access token: `SHOPIFY_ACCESS_TOKEN` secret (shpat_... — write_products scope)

### Environment Variables

- `AI_INTEGRATIONS_GEMINI_BASE_URL` + `AI_INTEGRATIONS_GEMINI_API_KEY` — Replit AI Integrations (gemini-2.5-flash)
- `SHOPIFY_ACCESS_TOKEN` — secret
- `SESSION_SECRET` — Express session
- `PORT` — set by workflow (8080)
- `WORKSPACE_ROOT` = `/home/runner/workspace` — critical for npx Shopify CLI
