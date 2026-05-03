#!/usr/bin/env bash
# ============================================================
# Test the full Pull→Modify→Push pipeline
# Usage: bash scripts/test-pipeline.sh [competitorUrl] [themeId]
# ============================================================

COMPETITOR_URL="${1:-https://www.medicalnote.in/products/all-medical-notes-bundle}"
STORE_URL="az2fjs-ch.myshopify.com"
THEME_ID="${2:-158775902441}"

echo "============================================================"
echo "  Shopify Auto-Injector — Pipeline Test"
echo "  Competitor : $COMPETITOR_URL"
echo "  Store      : $STORE_URL"
echo "  Theme ID   : $THEME_ID"
echo "============================================================"
echo ""

curl -s -X POST http://localhost/api/generate-store \
  -H "Content-Type: application/json" \
  -d "{
    \"competitorUrl\": \"$COMPETITOR_URL\",
    \"targetShopifyUrl\": \"$STORE_URL\",
    \"themeId\": \"$THEME_ID\"
  }" | jq .

echo ""
echo "Done."
