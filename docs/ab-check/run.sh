#!/usr/bin/env bash
# The A/B split end to end on this box, with nothing live: the site's production build, the tracker's
# beacons stored by the hub's own collect() in a throwaway Postgres (the hub's migrations), and Meta's
# Conversions API captured to a log. See docs/ab-split.md, "Check it locally".
#   docs/ab-check/run.sh start   build, start everything; site on http://localhost:4330
#   docs/ab-check/run.sh walk    a phone browser lands in each arm of each audience and taps through
#   docs/ab-check/run.sh query   the result query of docs/ab-split.md on the stored visits
#   docs/ab-check/run.sh meta    the captured Conversions API events
#   docs/ab-check/run.sh stop    stop everything, remove the database
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/../.." && pwd)
RUN=${AB_CHECK_DIR:-/tmp/ab-check}; PG=ab-check-pg
export DATABASE_URL=postgres://postgres:ab@127.0.0.1:55440/postgres
HUB=${HUB_SRC:-$HOME/dev/local-website-engine/apps/hub}
# The hub's installed dependencies (shared worker install) and a Playwright, wherever this box has them.
HUB_NM=${HUB_NM:-$(ls -d "$HOME"/.local/share/uplink-chat/deps/local-website-engine/*/node_modules/.pnpm/node_modules/tsx 2>/dev/null | head -1 | xargs -r dirname)}
PW=${PW:-$(ls -d "$HOME"/dev/*/node_modules/playwright-core 2>/dev/null | head -1)}

stop() {
  # Whatever listens on the two ports is ours (npx starts the server as a child, so a saved pid misses it).
  for port in 4330 4331; do
    pid=$(ss -ltnpH "sport = :$port" 2>/dev/null | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2)
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  docker rm -f -v $PG >/dev/null 2>&1 || true
}

case "${1:-}" in
start)
  stop; rm -rf "$RUN"; mkdir -p "$RUN/hub"
  docker run -d --rm --name $PG --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD=ab -p 127.0.0.1:55440:5432 postgres:16 >/dev/null
  cp -r "$HUB/src" "$HUB/drizzle" "$HUB/scripts" "$HUB/tsconfig.json" "$HUB/package.json" "$RUN/hub/"
  ln -s "$HUB_NM" "$RUN/hub/node_modules"
  # Written here, not kept as a .ts file in this repo: the site's build would type-check it.
  cat > "$RUN/hub/collector.ts" <<'TS'
// The hub's real collect() (local-website-engine apps/hub/src/lib/analytics.ts) behind a plain HTTP port, for run.sh.
import { createServer } from "node:http";
import { collect, contextFrom } from "@/lib/analytics";
createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    try {
      const r = await collect(JSON.parse(body), contextFrom(new Headers(req.headers as Record<string, string>)));
      console.log("[collect]", JSON.stringify(r));
    } catch (e) { console.log("[collect] error", e instanceof Error ? e.message : e); }
    res.writeHead(204).end();
  });
}).listen(4331, "127.0.0.1", () => console.log("hub collector on 4331"));
TS
  until docker exec $PG pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done; sleep 1
  (cd "$RUN/hub" && node --import tsx scripts/migrate.ts)
  # rr.js names the site by its host name: this box's site is "localhost", stored under the real slug.
  docker exec $PG psql -qU postgres -c "insert into sites (slug, name, domain) values ('aracuya', 'Aracuya', 'localhost')"
  (cd "$RUN/hub" && nohup node --import tsx collector.ts > "$RUN/collector.log" 2>&1 < /dev/null &)
  # The pixel id is needed at build time too: the landing pages are prebuilt with the layout that holds the pixel.
  (cd "$ROOT" && META_PIXEL_ID=000000000000000 RESEND_API_KEY=re_dummy npx next build --webpack > "$RUN/build.log" 2>&1) || { tail -20 "$RUN/build.log"; exit 1; }
  : > "$RUN/meta.log"
  # ${AB_SPLIT:-} passes the switch through: AB_SPLIT=off docs/ab-check/run.sh start
  (cd "$ROOT" && AB_SPLIT=${AB_SPLIT:-} RESEND_API_KEY=re_dummy PORT=4330 \
    HUB_INGEST_TOKEN=local COLLECT_URL=http://127.0.0.1:4331 \
    META_PIXEL_ID=000000000000000 META_CAPI_TOKEN=local META_TEST_EVENT_CODE=LOCAL \
    META_CAPTURE_LOG="$RUN/meta.log" NODE_OPTIONS="--require $HERE/meta-capture.cjs" \
    nohup npx next start > "$RUN/site.log" 2>&1 < /dev/null &)
  sleep 2; until curl -so /dev/null http://localhost:4330/reserve; do sleep 1; done
  echo "site: http://localhost:4330   logs: $RUN"
  ;;
walk) PW="$PW" node "$HERE/walk.cjs" ;;
query) sed -n '/^```sql$/,/^```$/p' "$ROOT/docs/ab-split.md" | sed '1d;$d' | sed "s/'2027-01-01'/now() - interval '1 day'/" | docker exec -i $PG psql -U postgres ;;
meta) cat "$RUN/meta.log" ;;
stop) stop; echo stopped ;;
*) sed -n '2,10p' "$0" ;;
esac
