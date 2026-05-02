#!/usr/bin/env bash
# ============================================================
# Shopify CLI Login Script
# Run this once to authenticate with your Partner Dev Store.
# Credentials are cached in ~/.config/shopify for future runs.
# ============================================================

STORE="${1:-az2fjs-ch.myshopify.com}"
SHOPIFY_BIN="$(pwd)/node_modules/.bin/shopify"

if [ ! -f "$SHOPIFY_BIN" ]; then
  SHOPIFY_BIN="$(pwd)/artifacts/api-server/node_modules/.bin/shopify"
fi

if [ ! -f "$SHOPIFY_BIN" ]; then
  echo "ERROR: shopify CLI binary not found."
  echo "Run: pnpm install in the workspace root or artifacts/api-server."
  exit 1
fi

echo "============================================================"
echo "  Shopify CLI Login"
echo "  Store: $STORE"
echo "============================================================"
echo ""
echo "A browser window will open. Complete the OAuth flow to authenticate."
echo "Once logged in, your credentials will be cached and the API server"
echo "will use them automatically for 'shopify theme push' commands."
echo ""

"$SHOPIFY_BIN" auth login --store "$STORE"

echo ""
echo "Login complete. You can now use POST /api/generate-store."
