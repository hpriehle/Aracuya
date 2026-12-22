#!/bin/sh
# A dev server that touches nothing real, for walking bookings and payments:
# Stripe test key, in-memory calendar, WhatsApp Mobile Money (as on the live site), and every
# server-side Meta event written to /tmp/aracuya-meta-capture.jsonl instead of sent.
#   scripts/dev-isolated.sh [port]        (default 3961; reads the Stripe test key from ~/dev/aracuya/.env.local)
#   node scripts/check-meta-capi.cjs http://localhost:3961
key=$(grep -oE "^STRIPE_SECRET_KEY=sk_test_[A-Za-z0-9]+" "${ARACUYA_ENV:-$HOME/dev/aracuya/.env.local}" | cut -d= -f2)
[ -n "$key" ] || { echo "needs a Stripe test key (sk_test_) in the env file" >&2; exit 1; }
STRIPE_SECRET_KEY=$key STRIPE_WEBHOOK_SECRET=whsec_localcheck BOOKING_CALENDAR_MOCK=1 NEXT_PUBLIC_MOMO_MODE=off \
META_PIXEL_ID=local META_CAPI_TOKEN=local META_TEST_EVENT_CODE=LOCAL \
RESEND_API_KEY=re_dummy GHL_API_TOKEN=dummy GHL_LOCATION_ID=dummy \
NODE_OPTIONS="--require ./scripts/meta-capture.cjs" exec npx next dev --webpack -p "${1:-3961}"
