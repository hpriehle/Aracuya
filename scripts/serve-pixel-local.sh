#!/bin/sh
# A production build served locally with the Meta pixel on, to watch when PageView fires
# (deploy previews have no pixel id). Placeholder keys, in-memory calendar, no server-side
# Meta events (no META_CAPI_TOKEN): no payment, enquiry or booking leaves this machine.
#   scripts/serve-pixel-local.sh [port]        (default 3971)
#   PLAYWRIGHT=<path to playwright-core> node scripts/measure-first-beacon.cjs http://localhost:3971/reserve
export STRIPE_SECRET_KEY=sk_test_dummy STRIPE_WEBHOOK_SECRET=whsec_localcheck BOOKING_CALENDAR_MOCK=1 NEXT_PUBLIC_MOMO_MODE=off \
  META_PIXEL_ID="${META_PIXEL_ID:-2390552015078360}" RESEND_API_KEY=re_dummy GHL_API_TOKEN=dummy GHL_LOCATION_ID=dummy
# --webpack: Turbopack refuses a node_modules that is a link out of the folder.
npx next build --webpack && exec npx next start -p "${1:-3971}"
