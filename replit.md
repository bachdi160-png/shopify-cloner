# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run dev` — run API server locally

See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.

## Shopify Auto-Injector

A production-ready backend automation pipeline at `POST /api/generate-store`.

### Architecture

```
artifacts/api-server/src/
├── modules/
│   ├── scraper.ts   — Puppeteer stealth scraper (colors + copy extraction)
│   ├── ai.ts        — Gemini 2.5 Pro copywriter → settings_data.json schema
│   └── shopify.ts   — CLI injector (shopify theme push via child_process)
└── routes/
    └── generate-store.ts  — POST /api/generate-store orchestrator
```

### Pipeline Steps

1. **Scrape** competitor store URL with Puppeteer (stealth headers, headless Chrome)
   - Extracts: primary/secondary/bg/text hex colors (CSS vars + computed styles)
   - Extracts: hero headline, sub-headlines, CTAs, product descriptions, pricing

2. **Generate** with Gemini 2.5 Pro (via Replit AI Integrations — no API key needed)
   - Rewrites all copy for premium US/EU market
   - Outputs valid `settings_data.json` schema JSON

3. **Push** to Shopify theme via Shopify CLI
   - Writes JSON to temp dir → `shopify theme push --only config/settings_data.json`
   - Requires one-time login via `scripts/shopify-login.sh`

### API Usage

```
POST /api/generate-store
Content-Type: application/json

{
  "competitorUrl": "https://competitor-store.myshopify.com",
  "targetShopifyUrl": "az2fjs-ch.myshopify.com",
  "themeId": "123456789"
}
```

### Shopify CLI Login (one-time)

```bash
bash scripts/shopify-login.sh
# or with a different store:
bash scripts/shopify-login.sh mystore.myshopify.com
```

### Environment Variables

- `AI_INTEGRATIONS_GEMINI_BASE_URL` — auto-set by Replit AI Integrations
- `AI_INTEGRATIONS_GEMINI_API_KEY` — auto-set by Replit AI Integrations
- `SHOPIFY_STORE_URL` — default store for reference (az2fjs-ch.myshopify.com)
- `PORT` — set by workflow

### Key Dependencies

- `puppeteer` — headless Chrome (browser auto-downloaded to ~/.cache/puppeteer)
- `@google/generative-ai` — Gemini SDK
- `@shopify/cli` + `@shopify/theme` — Shopify theme CLI tools
- `zod` — request body validation
