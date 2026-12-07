#!/usr/bin/env bash
# Save the Paystack secret key to .env.local without echoing it to the screen or history.
#
#   bash scripts/set-paystack-key.sh                         # test or live key → .env.local
#   bash scripts/set-paystack-key.sh .env.production.local   # live key: save to that file
#
# Paystack dashboard → Settings → API Keys & Webhooks → Secret Key.
# Paystack signs webhooks with this same key, so there is no webhook secret to save.
# Replaces any existing PAYSTACK_SECRET_KEY line in the file.

set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE="${1:-.env.local}"
touch "$ENV_FILE"
chmod 600 "$ENV_FILE"

read -rsp "Paystack secret key (sk_test_... or sk_live_...): " SK
echo
case "$SK" in
  sk_test_*) MODE="test" ;;
  sk_live_*)
    MODE="live"
    echo "That is a LIVE key: real charges, and bookings are written to the real Aracuya calendar."
    read -rp "Continue? [y/N] " OK
    [[ "$OK" == [yY] ]] || { echo "Cancelled."; exit 1; }
    ;;
  pk_*) echo "That's the public key. Use the secret key (sk_test_... or sk_live_...)." >&2; exit 1 ;;
  *) echo "That doesn't look like a Paystack secret key (it should start with sk_test_ or sk_live_)." >&2; exit 1 ;;
esac

# The header goes in on stdin so the key never appears in the process list.
STATUS=$(printf 'Authorization: Bearer %s\n' "$SK" |
  curl -s -o /dev/null -w '%{http_code}' -H @- https://api.paystack.co/balance || echo "000")
if [[ "$STATUS" != "200" ]]; then
  echo "Paystack rejected that key (HTTP $STATUS). Nothing was saved." >&2
  exit 1
fi

tmp=$(mktemp)
grep -v "^PAYSTACK_SECRET_KEY=" "$ENV_FILE" > "$tmp" || true
printf 'PAYSTACK_SECRET_KEY=%s\n' "$SK" >> "$tmp"
mv "$tmp" "$ENV_FILE"
chmod 600 "$ENV_FILE"
unset SK
echo "Key works ($MODE mode). Saved PAYSTACK_SECRET_KEY to $ENV_FILE."
echo "For the checkout to show the option locally, also set NEXT_PUBLIC_PAYSTACK_MODE=$MODE in $ENV_FILE,"
echo "then restart the dev server (npm run dev)."
