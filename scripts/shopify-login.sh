#!/usr/bin/env bash
# ============================================================
# Shopify CLI 3.x Login Script
# Triggers OAuth by running a theme command against your store.
# Credentials are cached in ~/.config/shopify for future runs.
# ============================================================

npx shopify theme list --store az2fjs-ch.myshopify.com
