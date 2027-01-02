# The pages show and count sooner (PR #99)

Ask a2131: about 4 in 10 ad clicks from the Facebook app on Android left in under 2 s, and 1 in 4 served
pages never became a tracker visit (146 served, 112 visits; then 65 and 47). Two in three of those lost
visits left after the page had started to arrive but before the tracker ran.

## What changed

1. **The tracker runs right after the visible page.** Before, `<script src="/rr.js" defer>` waited for the
   stylesheet, the whole HTML (half of it is Next's data, after the page), and its own file. Now the bytes of
   `public/rr.js` are put into the HTML at build time (`next.config.ts`, `TRACKER_JS`) and run in the same
   inline tag as the price test's address fix (`src/lib/tracker.ts`), at the end of the visible page.
   `public/rr.js` is untouched and still served at `/rr.js`; a newer tracker still arrives by copying the
   engine's `rr.min.js` over it and deploying.
2. **The stylesheet travels inside the HTML** (`experimental.inlineCss`). Before, nothing painted, and no
   inline script ran, until a second request for 9 kB of CSS had come back.

Look, wording, photos, prices and behaviour are the same: 0 differing pixels and the same text, before
against after, on `/stay/weekend`, `/stay/couples` (both arms), `/stay/groups`, `/reserve` and `/` at
360 x 640, 411 x 634 and 1280 x 800.

## The order that must hold

The tracker reads the address once, when it starts. Three inline scripts write to the address before that:
the split's `utm_term` and `rooms=` (in the page, first screen) and the price test's correction of an old
`.pNNN` (`termScript`). So the tracker sits after the page, and in one tag with `termScript`
(`src/lib/tracker.test.ts` holds both). A tracker that starts earlier counts the visit without its arm and,
when the address then changes, counts a second pageview: a plain `async` tag did exactly that in some of 5 runs
(React moves such a tag into `<head>`).

## What "a visit" includes from the go-live time

For the desk that reads the ad numbers: split every series at the moment this goes live.

- **Counted now, not before:** a visitor who closed the page after the visible HTML had arrived but before
  the old tracker ran. On the measured phone that window was from about 0.8-1.1 s to 2.0-2.5 s after the tap;
  on a real slow phone it is longer. Expect more visits per served page (it was 77% and 72%), more visits
  under 2 s, a higher bounce rate, and a smaller share of visits with a scroll or a tap. None of that means
  the ads or the pages got worse.
- **A visit can now be counted about 50 ms before anything is painted.** Before, the first paint came first.
  "Visit" means the page's HTML reached the phone and ran, not that the visitor saw it.
- **Every visit's clock starts earlier** by the same 1.1-1.4 s: `dur` and `active` in pings and `end` are
  that much longer for the same behaviour, and the 5 s ping comes that much sooner after the tap.
- **Unchanged:** the pageview's fields and values (compared field by field, before against after, in both
  arms, at both prices, with an old address), one pageview per page load, the session id, scroll, ping, click,
  form and `end` events, the recording (starts at the first touch, typed text masked), Do Not Track (nothing is
  sent), and Meta's PageView (one per load; its script still waits for the first photo).

## Numbers

Production builds of main (`12202f1`, before) and of this branch on that main (after), Meta pixel and
price test on as on the live site. Main has moved since (#98, #92, #95: booking and payment code, one new
page; nothing that loads these pages). A re-run on main `aaca267` gave the same numbers for the first seven
rows (pageview 1.98-2.11 → 0.81-0.94 s, first paint 1.89-1.92 → 0.87-1.01 s); its other rows were spoiled by
a busy box and are not used. Android Facebook in-app user agent, 360 x 640, slow 4G (DevTools preset),
cold cache (a fresh browser each run), served over HTTP/2 with brotli as Netlify does. Medians of 7 runs,
before and after taken in turns. Seconds after the tap; before → after.

| page (arm, price) | CPU | pageview leaves | first paint | largest paint | layout shift | kB arrived before first paint |
|---|---|---|---|---|---|---|
<!-- TABLE -->
| `/stay/weekend (page, GH₵700)` | 4x | 2.21 → 0.95 | 1.99 → 1.02 | 2.24 → 2.20 | 0.036 → 0.036 | 54 → 25 |
| `/stay/weekend (page, GH₵700)` | 6x | 2.52 → 1.12 | 1.97 → 1.18 | 2.34 → 2.18 | 0.036 → 0.036 | 54 → 25 |
| `/stay/weekend (control, GH₵700)` | 4x | 2.00 → 0.83 | 1.92 → 0.89 | 2.18 → 2.19 | 0.027 → 0.027 | 51 → 24 |
| `/stay/weekend (control, GH₵700)` | 6x | 2.23 → 0.98 | 1.90 → 1.06 | 2.28 → 2.24 | 0.027 → 0.027 | 51 → 24 |
| `/stay/couples (page, GH₵800)` | 4x | 2.02 → 0.89 | 1.90 → 0.94 | 2.05 → 2.03 | 0.027 → 0.027 | 54 → 25 |
| `/stay/couples (page, GH₵800)` | 6x | 2.33 → 0.98 | 1.94 → 1.03 | 2.20 → 2.06 | 0.027 → 0.027 | 54 → 25 |
| `/stay/couples (control, GH₵800)` | 4x | 1.99 → 0.86 | 1.92 → 0.92 | 2.19 → 2.21 | 0.027 → 0.027 | 51 → 24 |
| `/stay/couples (control, GH₵800)` | 6x | 2.10 → 1.06 | 1.96 → 1.13 | 2.21 → 2.19 | 0.027 → 0.027 | 51 → 24 |
| `/stay/groups (page, GH₵700)` | 4x | 2.00 → 0.84 | 1.89 → 0.89 | 2.18 → 2.22 | 0.027 → 0.027 | 54 → 25 |
| `/stay/groups (page, GH₵700)` | 6x | 2.29 → 1.01 | 2.03 → 1.05 | 2.28 → 2.25 | 0.027 → 0.027 | 63 → 25 |
| `/reserve` | 4x | 2.01 → 0.83 | 1.94 → 0.89 | 2.20 → 2.21 | 0.027 → 0.027 | 51 → 23 |
| `/reserve` | 6x | 2.09 → 0.93 | 1.97 → 0.98 | 2.23 → 2.22 | 0.027 → 0.027 | 51 → 23 |
| `/` | 4x | 1.96 → 0.90 | 1.92 → 0.96 | 4.56 → 4.74 | 0.027 → 0.027 | 49 → 23 |
| `/` | 6x | 2.10 → 0.95 | 1.91 → 1.00 | 4.76 → 4.98 | 0.027 → 0.027 | 49 → 23 |
<!-- /TABLE -->

"kB before first paint" counts whole responses that had arrived (compressed). The largest paint is the top
photo on the ad pages and `/reserve`; on `/` it is the headline that the page's JS fades in.

On the Netlify preview the HTML is 25.4 kB (brotli) for `/stay/weekend`; before it was 10.7 kB of HTML, 8.9 kB
of CSS and 2.9 kB of tracker in three requests. Uncompressed the HTML went from 50 kB to 174 kB: Next repeats
the stylesheet twice in its data, and brotli folds the repeats. A tap from one page to the next inside the
site carries 2.8 kB more.

### The home page: one number is worse, and accepted

The home page's headline (its largest paint; the page's JS fades it in) lands **0.1-0.4 s later**, against
a first paint about 1 s sooner. The page is laid out 0.9 s sooner, so the photos below the fold start 0.9 s
sooner and share the line with the JS that reveals the headline. The size was never measured on a quiet box:

| where, slow 4G, medians | box | 4x CPU | 6x CPU |
|---|---|---|---|
| local builds over HTTP/2, 11 runs a cell (2027-01-01) | quiet | 4.50 → 4.66 s (+0.16) | 4.75 → 4.88 s (+0.14) |
| live against the PR preview on Netlify, 11 runs a cell (2027-01-02) | load 9-14 | 5.18 → 5.25 s (+0.08), runs 4.84-6.16 against 4.38-6.55 | 6.83 → 6.26 s, runs 4.82-11.0 against 3.17-7.86: not usable |
| the same by the independent checker, 7 and 9 runs (2027-01-02) | load 6-11 | 4.68 → 5.12 s (+0.44) and 4.95 → 5.29 s (+0.34) | - |

In the Netlify runs the first paint went from 2.38 s to 1.46 s (4x) and the pageview from 2.62 s to 1.42 s.
A run that waits for a quiet box did not finish one cell in 40 minutes. Nothing short of opening the home
Hero or giving up the inlined stylesheet cuts it.

**Desk decisions:** 2027-01-01, accepted at +0.15 s. 2027-01-02, accepted as 0.1-0.4 s later, not measured on
a quiet box, against first paint about 1 s sooner; a check should not fail the PR on this number again.

## What still holds the top photo, and why it stays

The photo (46 kB) paints at about 2.1-2.2 s before and after. Runs of `/stay/weekend` at 6x with some files
held back show the most each could give (medians of 5, largest paint 2.17 s as built):

| held back | largest paint | gain |
|---|---|---|
| the three fonts (111 kB) | 1.92 s | 0.24 s |
| the page's JS (13 files, 190 kB) | 1.63 s | 0.54 s |
| both | 1.51 s | 0.66 s |

Neither can go without changing the look (fonts) or the behaviour (the calendar, the room buttons). These
gains are also upper bounds of this throttle, which shares the line evenly between all files; a real browser
asks for the photo before the JS. Not measurable here, so not changed: fetching the fonts after the photo,
or a smaller photo file.

## Measured and dropped

| variant (`/stay/weekend`, 6x, medians of 5) | pageview | first paint |
|---|---|---|
| main | 2.16 s | 1.91 s |
| stylesheet inline, tracker as a preloaded file started by the inline script | 1.61 s | 0.89 s |
| stylesheet inline, tracker inline (this PR) | 0.94 s | 1.00 s |

The tracker before the visible page would leave one parse sooner still, but it would have to guess the
split's arm, and its 3 kB would push the first screen out of the first packets.

## Limits of these numbers

- DevTools throttling has no TCP slow start and no priorities. On a real first visit the server's first
  burst is about 14 kB; the 25 kB HTML needs a second one, which the old page needed for its stylesheet anyway.
- One emulated phone on a quiet box, not a field reading. The field reading is the split at the go-live time.
- `public/rr.js` (sha256 `8dcfeba0…`) is not the engine's current `ops/tracker/rr.min.js` (`386b0aab…`). It
  was so before this PR; the PR does not touch the file.

## Check it on this box: a visitor who leaves early

"Fewer ad clicks leave in under 2 s" can only be read from real visits after the go-live (the split at
the go-live time, above). What can be walked here is the cause: a visitor who taps the ad and leaves after
N seconds, was the visit counted and had anything been shown? `leave.cjs` (below) loads `/stay/weekend` as
that phone (slow 4G, 4x CPU, Android Facebook in-app, fresh browser each visit), times each visit, and prints
for each leaving time how many visits had been counted and shown, main against this branch.

```
cd /home/riehle/.local/share/uplink-chat/worktrees/aracuya-stay-sooner     # branch chat/aracuya-stay-sooner
awk '/<summary>leave.cjs<\/summary>/{f=1;next} f&&/^```js/{p=1;next} p&&/^```/{exit} p' docs/stay-first-load.md > $TMPDIR/leave.cjs
export META_PIXEL_ID=2390552015078360 PRICE_TEST_GHS=800 RESEND_API_KEY=re_dummy BOOKING_CALENDAR_MOCK=1
free() { node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})'; }

# after: this branch
npx next build --webpack && A=$(free) && (npx next start -p $A > $TMPDIR/after.log 2>&1 &)
# before: main, as files in scratch
mkdir -p $TMPDIR/before && git archive origin/main | tar -x -C $TMPDIR/before && ln -s "$(readlink -f node_modules)" $TMPDIR/before/node_modules
(cd $TMPDIR/before && npx next build --webpack) && B=$(free) && (cd $TMPDIR/before && npx next start -p $B > $TMPDIR/before.log 2>&1 &)

PLAYWRIGHT=$HOME/dev/settlements/node_modules/playwright-core node $TMPDIR/leave.cjs before=http://localhost:$B after=http://localhost:$A
```

No login, no hardware, nothing leaves the box (third parties refused, POSTs answered locally; the pixel id is
only a placeholder that switches the pixel's inline tag on). `PAGE=/stay/couples?utm_source=rr-verify`,
`RUNS=` and `LEAVE=1,2,3` change the page, the visits per build and the leaving times. Stop the two servers
by their own pids when done.

Pass: at each leaving time "after" has counted and shown at least as many visits as "before", and more at
some. On 2027-01-02, on a busy box (load 12-13 on 4 cores, which stretches every time; plain HTTP/1.1):

```
/stay/weekend?utm_source=rr-verify&utm_medium=paid&fbclid=x   7 visits per build, each loaded once and timed

before: counted at 3.92 2.88 2.23 3.20 3.15 3.14 3.03 s | first shown at 2.44 2.32 1.87 2.05 2.03 2.08 1.90 s
after: counted at 4.54 2.12 1.19 2.88 2.89 2.17 2.05 s | first shown at 3.62 1.48 1.24 1.50 1.63 1.43 1.35 s

A visitor who leaves after N seconds: in how many of those visits had the pageview been posted (counted), had the first paint happened (shown)?
leaves after  before: counted  shown      after: counted  shown       
0.75 s                0/7      0/7               0/7      0/7         
1.00 s                0/7      0/7               0/7      0/7         
1.25 s                0/7      0/7               1/7      1/7         
1.50 s                0/7      0/7               1/7      4/7         
1.75 s                0/7      0/7               1/7      6/7         
2.00 s                0/7      2/7               1/7      6/7         
2.50 s                1/7      7/7               4/7      6/7         
3.00 s                2/7      7/7               6/7      6/7
```

On a quiet box over HTTP/2 the same page was counted at 0.83 s and shown at 0.88 s (before: 2.01 s and 1.89 s).

<details><summary>leave.cjs</summary>

```js
// leave.cjs [name=origin ...] : a visitor who taps the ad and leaves after N seconds. Was the visit counted, had anything been shown?
// Each visit is loaded once and timed; the table is read off those times. Run it on a quiet box (a busy one stretches every time).
// Slow 4G, 4x CPU, Android Facebook in-app, 360x640, a fresh browser per visit. Nothing leaves this box:
// third parties are refused, every POST is answered here.
//   PLAYWRIGHT=<path to playwright-core> node leave.cjs before=http://localhost:<port> after=http://localhost:<port>
const { chromium } = require(process.env.PLAYWRIGHT || "playwright-core");
const UA = "Mozilla/5.0 (Linux; Android 12; TECNO KG5j Build/SP1A.210812.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/493.0.0.60.81;]";
const PATH = process.env.PAGE || "/stay/weekend?utm_source=rr-verify&utm_medium=paid&fbclid=x", RUNS = Number(process.env.RUNS || 7);
const LEAVE = (process.env.LEAVE || "0.75,1.0,1.25,1.5,1.75,2.0,2.5,3.0").split(",").map(Number);

async function visit(origin) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA, timezoneId: "Africa/Accra" });
  await context.addCookies([{ name: "aracuya_ab_weekend", value: "page", url: origin }]); // one arm, so both builds serve the same page
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, downloadThroughput: (1.6 * 1024 * 1024 * 0.9) / 8, uploadThroughput: (750 * 1024 * 0.9) / 8, latency: 562.5 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.route((u) => !u.href.startsWith(origin) || u.pathname.startsWith("/api/"), (r) => (!r.request().url().startsWith(origin) ? r.abort() : r.request().method() === "GET" ? r.continue() : r.fulfill({ status: 204, body: "" })));
  let t0 = null, counted = null;
  cdp.on("Network.requestWillBeSent", (e) => {
    if (t0 == null) t0 = e.timestamp;
    if (/\/api\/collect/.test(e.request.url) && /"t":"pageview"/.test(e.request.postData || "") && counted == null) counted = e.timestamp - t0;
  });
  await page.addInitScript(() => new PerformanceObserver((l) => l.getEntries().forEach((e) => e.name === "first-contentful-paint" && (window.__fcp = e.startTime))).observe({ type: "paint", buffered: true }));
  await page.goto(origin + PATH, { waitUntil: "load", timeout: 120000 });
  for (let i = 0; i < 40 && counted == null; i++) await page.waitForTimeout(250);
  const shown = (await page.evaluate(() => window.__fcp)) / 1000;
  await browser.close();
  return { counted, shown }; // seconds after the tap; null = never
}

(async () => {
  const targets = process.argv.slice(2).map((t) => [t.split("=")[0], t.slice(t.indexOf("=") + 1)]);
  const visits = Object.fromEntries(targets.map(([n]) => [n, []]));
  for (let i = 0; i < RUNS; i++) for (const [name, origin] of targets) visits[name].push(await visit(origin)); // in turns
  console.log(`${PATH}   ${RUNS} visits per build, each loaded once and timed\n`);
  for (const [name] of targets) console.log(`${name}: counted at ${visits[name].map((v) => (v.counted == null ? "never" : v.counted.toFixed(2))).join(" ")} s | first shown at ${visits[name].map((v) => v.shown.toFixed(2)).join(" ")} s`);
  console.log("\nA visitor who leaves after N seconds: in how many of those visits had the pageview been posted (counted), had the first paint happened (shown)?");
  console.log("leaves after".padEnd(14) + targets.map(([n]) => `${n}: counted  shown`.padEnd(28)).join(""));
  for (const t of LEAVE)
    console.log(`${t.toFixed(2)} s`.padEnd(14) + targets.map(([name]) => `${" ".repeat(name.length + 2)}${visits[name].filter((v) => v.counted != null && v.counted <= t).length}/${RUNS}      ${visits[name].filter((v) => v.shown <= t).length}/${RUNS}`.padEnd(28)).join(""));
})();
```

</details>

## How to repeat it

Build both sides with `META_PIXEL_ID=<id> PRICE_TEST_GHS=800 RESEND_API_KEY=re_dummy npx next build --webpack`,
start each with `npx next start -p <port>`, put `h2.cjs` before each, then:

```
PLAYWRIGHT=<path to playwright-core> node measure.cjs 7 4,6 \
  "/stay/weekend?utm_source=rr-verify#aracuya_ab_weekend=page&aracuya_price=base,/reserve,/" \
  before=https://localhost:<port> after=https://localhost:<port>
```

Nothing leaves the box: third parties are refused and every POST is answered locally. Run it on a quiet box (`LOAD_MAX=3.5` makes each run wait for one);
a busy one gives runs of 2 s and 10 s in the same cell.

<details><summary>h2.cjs</summary>

```js
<!-- H2 -->
// h2.cjs <upstream port> : an HTTP/2 + brotli front for a local `next start`, as Netlify serves the site
// (one connection, br). Prints the port it listens on. Self-signed; the measuring browser ignores that.
const http2 = require("http2"), http = require("http"), zlib = require("zlib"), fs = require("fs");
const up = Number(process.argv[2]);
const server = http2.createSecureServer({ key: fs.readFileSync(__dirname + "/key.pem"), cert: fs.readFileSync(__dirname + "/cert.pem") });
server.on("stream", (stream, h) => {
  const headers = {};
  for (const [k, v] of Object.entries(h)) if (!k.startsWith(":") && k !== "accept-encoding") headers[k] = v;
  headers.host = h[":authority"];
  headers["x-forwarded-proto"] = "https";
  const req = http.request({ port: up, method: h[":method"], path: h[":path"], headers }, (res) => {
    const chunks = [];
    res.on("data", (c) => chunks.push(c));
    res.on("end", () => {
      let body = Buffer.concat(chunks);
      const out = { ":status": res.statusCode };
      for (const [k, v] of Object.entries(res.headers)) if (!["connection", "keep-alive", "transfer-encoding", "content-length", "content-encoding"].includes(k)) out[k] = v;
      if (/text|javascript|json|svg|xml/.test(res.headers["content-type"] || "") && body.length > 256) {
        body = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
        out["content-encoding"] = "br";
      }
      if (stream.destroyed) return;
      stream.respond(out);
      stream.end(body);
    });
  });
  req.on("error", () => stream.destroyed || stream.close());
  stream.pipe(req);
});
server.listen(0, () => console.log(server.address().port));
<!-- /H2 -->
```

</details>

<details><summary>measure.cjs</summary>

```js
<!-- MEASURE -->
// Before/after numbers for docs/stay-first-load.md.
//   PLAYWRIGHT=<playwright-core> node measure.cjs <runs> <cpu rates, e.g. 4,6> <paths, comma> <name=origin> [name=origin...]
// Each run: a fresh browser (cold cache), Android Facebook in-app user agent, 360x640, slow 4G,
// third parties and every non-GET call answered here (nothing leaves this box). Runs are interleaved
// across the builds so drift on the box hits all of them alike. Prints medians as JSON lines.
const { chromium } = require(process.env.PLAYWRIGHT || "playwright-core");
const [runsArg, ratesArg, pathsArg, ...targets] = process.argv.slice(2);
const NET = { downloadThroughput: (1.6 * 1024 * 1024 * 0.9) / 8, uploadThroughput: (750 * 1024 * 0.9) / 8, latency: 562.5 }; // DevTools "Slow 4G"
const UA =
  "Mozilla/5.0 (Linux; Android 12; TECNO KG5j Build/SP1A.210812.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/493.0.0.60.81;]";
const [vw, vh] = (process.env.VIEWPORT || "360x640").split("x").map(Number);
const median = (xs) => {
  const s = xs.filter((x) => x != null).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

// A busy box spoils a run: wait for a quiet one (LOAD_MAX = highest 1-minute load to start a run at).
const load = () => Number(require("fs").readFileSync("/proc/loadavg", "utf8").split(" ")[0]);
async function quiet() { while (process.env.LOAD_MAX && load() > Number(process.env.LOAD_MAX)) await new Promise((r) => setTimeout(r, 5000)); }

async function run(origin, path, rate) {
  await quiet();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA, timezoneId: "Africa/Accra", locale: "en-GH", ignoreHTTPSErrors: true });
  const [p, cookie] = path.split("#"); // "/stay/weekend#aracuya_ab_weekend=control" sets a cookie first
  if (cookie) await context.addCookies(cookie.split("&").map((c) => ({ name: c.split("=")[0], value: c.split("=")[1], url: origin })));
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, ...NET });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  const posts = [];
  await page.route(
    (u) => !u.href.startsWith(origin) || u.pathname.startsWith("/api/"),
    (r) => {
      const q = r.request();
      if (q.url().startsWith(origin) && q.method() === "GET") return r.continue();
      if (q.url().startsWith(origin)) return r.fulfill({ status: 204, body: "" }); // our own POSTs: answered here
      return r.abort(); // third parties
    }
  );
  if (process.env.BLOCK) await page.route(new RegExp(process.env.BLOCK), (r) => r.abort()); // "what if these bytes were not there" runs
  await page.addInitScript(() => {
    window.__m = { cls: 0 };
    new PerformanceObserver((l) => l.getEntries().forEach((e) => e.name === "first-contentful-paint" && (window.__m.fcp = e.startTime))).observe({ type: "paint", buffered: true });
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (window.__m.lcp = e.startTime))).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => l.getEntries().forEach((e) => e.hadRecentInput || (window.__m.cls += e.value))).observe({ type: "layout-shift", buffered: true });
  });
  let t0 = null;
  const data = []; // [ms since the document request, bytes on the wire]
  cdp.on("Network.requestWillBeSent", (e) => {
    if (t0 == null) t0 = e.timestamp;
    if (e.request.method !== "GET") posts.push({ at: (e.timestamp - t0) * 1000, url: e.request.url, body: e.request.postData || "" });
  });
  const fb = [];
  cdp.on("Network.requestWillBeSent", (e) => /fbevents\.js/.test(e.request.url) && fb.push((e.timestamp - t0) * 1000));
  cdp.on("Network.loadingFinished", (e) => data.push([(e.timestamp - t0) * 1000, e.encodedDataLength])); // whole responses that had arrived
  await page.goto(origin + p, { waitUntil: "commit", timeout: 120000 });
  const pageviews = () => posts.filter((x) => /\/api\/collect/.test(x.url) && /"t":"pageview"/.test(x.body));
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline && !(pageviews().length && (await page.evaluate(() => document.readyState === "complete").catch(() => false)))) await page.waitForTimeout(250);
  await page.waitForTimeout(2500); // LCP and late shifts settle
  const m = await page.evaluate(() => ({ ...window.__m, metaPageViews: window.fbq ? [].filter.call(window.fbq.queue || [], (a) => a[1] === "PageView").length : null }));
  const out = {
    pageview: pageviews()[0]?.at ?? null,
    fcp: m.fcp ?? null,
    lcp: m.lcp ?? null,
    cls: m.cls,
    kBbeforeFcp: m.fcp == null ? null : data.filter(([t]) => t <= m.fcp).reduce((s, [, b]) => s + b, 0) / 1024,
    pageviews: pageviews().length,
    metaScript: fb[0] ?? null, metaScripts: fb.length, metaPageViews: m.metaPageViews,
    url: pageviews()[0] ? JSON.parse(pageviews()[0].body).events.find((e) => e.t === "pageview").url.replace(origin, "") : null,
    otherPosts: posts.filter((x) => !/\/api\/collect/.test(x.url)).map((x) => x.url),
  };
  await browser.close();
  return out;
}

(async () => {
  for (const path of pathsArg.split(","))
    for (const rate of ratesArg.split(",").map(Number)) {
      const rows = Object.fromEntries(targets.map((t) => [t.split("=")[0], []]));
      for (let i = 0; i < Number(runsArg); i++) for (const t of targets) rows[t.split("=")[0]].push(await run(t.slice(t.indexOf("=") + 1), path, rate));
      for (const [name, rs] of Object.entries(rows)) {
        const r = (k, d = 0) => { const v = median(rs.map((x) => x[k])); return v == null ? null : Number(v.toFixed(d)); };
        console.log(JSON.stringify({ path, cpu: rate, build: name, runs: rs.length, pageview_ms: r("pageview"), fcp_ms: r("fcp"), lcp_ms: r("lcp"), cls: r("cls", 3), kB_before_fcp: r("kBbeforeFcp", 1),
          pageviews: [...new Set(rs.map((x) => x.pageviews))].join("/"), meta_script_ms: r("metaScript"), meta_scripts: [...new Set(rs.map((x) => x.metaScripts))].join("/"), meta_pageviews: [...new Set(rs.map((x) => x.metaPageViews))].join("/"), meta_before_lcp: rs.filter((x) => x.metaScript != null && x.metaScript < x.lcp - 50).length, url: [...new Set(rs.map((x) => x.url))].join(" | "), otherPosts: [...new Set(rs.flatMap((x) => x.otherPosts))].length,
          spread_pageview: [Math.min(...rs.map((x) => x.pageview)), Math.max(...rs.map((x) => x.pageview))].map(Math.round).join("-"), spread_fcp: [Math.min(...rs.map((x) => x.fcp)), Math.max(...rs.map((x) => x.fcp))].map(Math.round).join("-"), spread_lcp: [Math.min(...rs.map((x) => x.lcp)), Math.max(...rs.map((x) => x.lcp))].map(Math.round).join("-") }));
      }
    }
})();
<!-- /MEASURE -->
```

</details>
