#!/bin/bash
# Shows what Abeiku's inbox says about the Ref codes this site writes: Abeiku's branch on a stub database. Nothing live.
#   bash docs/ref-check/abeiku.sh [git ref, default origin/chat/abeiku-ref-code]
# Prints one link: open it and you are signed in to the inbox. Ctrl-C (or kill this script's pid) stops everything.
set -eu
REPO=${ABEIKU:-$HOME/dev/abeiku} REF=${1:-origin/chat/abeiku-ref-code}
HERE=$(cd "$(dirname "$0")" && pwd)
APP=$(mktemp -d)
trap 'kill ${DB:-} ${WEB:-} 2>/dev/null || true; rm -rf "$APP"' EXIT
trap 'exit 0' INT TERM
# A copy of the committed files, so no one's checkout is touched.
git -C "$REPO" archive "$REF" | tar -x -C "$APP"
# The newest install that has Next: a worker's shared one, or the repo's own.
NEXT=$(ls -td "$HOME"/.local/share/uplink-chat/deps/abeiku/*/node_modules/next "$REPO"/node_modules/next 2>/dev/null | head -1 || true)
[ -n "$NEXT" ] || { echo "No Abeiku install found: run npm ci in $REPO"; exit 1; }
ln -s "$(readlink -f "$(dirname "$NEXT")")" "$APP/node_modules"
read -r P D < <(node -e 'const n=require("net"),a=n.createServer().listen(0,()=>{const b=n.createServer().listen(0,()=>{console.log(a.address().port,b.address().port);a.close();b.close()})})')
node "$HERE/db.mjs" "$D" "$P" "$APP" & DB=$!
cd "$APP"
SUPABASE_URL=http://127.0.0.1:$D SUPABASE_SERVICE_ROLE_KEY=stub JWT_SECRET=stub-secret \
ARACUYA_BOOKED_URL=http://127.0.0.1:9/none ARACUYA_BOOKED_SECRET=stub NEXT_TELEMETRY_DISABLED=1 \
  node node_modules/next/dist/bin/next dev --webpack -H 127.0.0.1 -p "$P" > "$APP/web.log" 2>&1 & WEB=$!
until curl -sf -m 60 -o /dev/null "http://127.0.0.1:$P/admin/login"; do kill -0 $WEB || { cat "$APP/web.log"; exit 1; }; sleep 1; done
# The first visit compiles each route, slowly: do it here, so the inbox answers at once.
curl -sfL -m 120 -c "$APP/jar" -b "$APP/jar" -o /dev/null "http://127.0.0.1:$D/login"
for R in conversations conversations/c-101/messages; do curl -sf -m 120 -b "$APP/jar" -o /dev/null "http://127.0.0.1:$P/api/admin/chats/$R"; done
echo "Abeiku $(git -C "$REPO" rev-parse --short "$REF") ready. Open: http://127.0.0.1:$D/login"
wait $WEB
