# When Meta's script is fetched: measured, left as it is

2027-01-02. The question: does Meta's 214 kB script (`fbevents.js`, fetched when the first photo has painted)
keep the booking card from answering taps on a slow phone, and should it wait until the card has hydrated?

**Result: no change.** At the cell the decision was set on (CPU x6, 1600 kbps / 150 ms) Meta's script alone costs
0.1 to 0.3 s of the wait, under the 0.7 s it had to cost for a change to be worth it. Nothing was built, so the
ads side sees nothing different: the same visitors are counted by Meta as before.

## The numbers

Live aracuya.com, 360x640, mobile, touch, fresh browser each run (cold cache), no touch or scroll made. Two cells,
alternated run by run; the only difference is that "without Meta" refuses `facebook.com` and `facebook.net`.
Medians. Each run waited for a 1-minute load under 6 on the box.

"Card ready" = `BookingWidget` has taken `window.__earlyTaps` (its effect has run: the card answers).
"React attached" = the dates button carries React's props (the reading of the desk's job mye3s0vk).

| Page | CPU, line | Runs a cell | Card ready with Meta | without Meta | Meta costs | React attached: Meta costs | Meta's PageView leaves |
|---|---|---|---|---|---|---|---|
| /stay/weekend | x6, 1600 kbps/150 ms | 11 | 3.54 s | 3.30 s | 0.24 s | not recorded | 6.38 s |
| /stay/groups | x6, 1600 kbps/150 ms | 11 | 3.21 s | 2.97 s | 0.24 s | not recorded | 5.79 s |
| /stay/groups, second round | x6, 1600 kbps/150 ms | 11 | 3.55 s | 3.45 s | 0.10 s | 0.32 s (3.21 vs 2.89) | 6.32 s |
| /stay/weekend | x10, 750 kbps/300 ms | 7 | 7.76 s | 7.15 s | 0.61 s | 0.96 s (7.17 vs 6.21) | 9.59 s |
| /stay/groups | x10, 750 kbps/300 ms | 7 | 6.97 s | 6.34 s | 0.63 s | 0.83 s (6.55 vs 5.72) | 9.38 s |

PageView left exactly once in every run, followed by ViewContent.

- At x6/1600 the script is requested at about 1.4 s (the photo has painted) but its PageView only leaves at about
  6 s, some 2.5 s after the card is ready: its heavy work already falls after the card has hydrated. What it costs
  before that is mostly the shared line.
- On the slowest phones (x10, 750 kbps) it costs 0.6 s (0.8 to 1.0 s by the React reading), 7 runs a cell on a busy
  box: read it as roughly 0.3 to 0.9 s. If that cell is the one to decide on, the change is small: on pages with a
  booking card, fetch the script when the card has hydrated, at the first touch/scroll/key, or at a time cap.
  Whether PageView then stays within 1.5 s of today is not measured.
- A first round on a busy box (load 8 to 16, 7 runs a cell) said +0.8 s on /stay/weekend and -0.7 s on /stay/groups,
  with runs in one cell from 2.9 to 8.6 s: noise. The desk's job (2 runs a cell, "all scripts" always first) had
  the same problem, which is why its gap looked like seconds.
- Not measured: /stay/couples, /reserve, and the React reading for /stay/weekend at x6.

## How to repeat it

Nothing is built or started: the script reads the live site. Every non-GET call and Meta's `/tr` hit are answered
inside the browser, so no visit, PageView or booking is counted anywhere. About 20 s a run at x6.

```
cd /home/riehle/.local/share/uplink-chat/worktrees/aracuya-meta-after-ready     # branch chat/aracuya-meta-after-ready
mkdir -p $TMPDIR/meta && awk '/<summary>measure.cjs<\/summary>/{f=1;next} f&&/^```js/{p=1;next} p&&/^```/{exit} p' docs/meta-script-timing.md > $TMPDIR/meta/measure.cjs
# one quick run a cell (about 1 minute):
PLAYWRIGHT=$HOME/dev/settlements/node_modules/playwright-core node $TMPDIR/meta/measure.cjs 1 6:1600:150 /stay/groups \
  meta=https://aracuya.com 'nometa=https://aracuya.com!facebook\.(com|net)'
# the table above (LOAD_MAX=6 makes each run wait for a quieter box; leave it out on a busy one and expect noise):
LOAD_MAX=6 PLAYWRIGHT=$HOME/dev/settlements/node_modules/playwright-core node $TMPDIR/meta/measure.cjs 11 6:1600:150,10:750:300 /stay/weekend,/stay/groups \
  meta=https://aracuya.com 'nometa=https://aracuya.com!facebook\.(com|net)'
```

It prints one JSON line a cell: `card_ms` and `wired_ms` (React attached) are the medians to compare between
`meta` and `nometa`; `pageview_ms` is when Meta's PageView left; `pageviews` must read `1` for `meta`; `card_all`
lists every run.

<details><summary>measure.cjs</summary>

```js
// Numbers for docs/meta-script-timing.md: when the booking card answers taps and when Meta's PageView leaves.
//   PLAYWRIGHT=<playwright-core> node measure.cjs <runs> <cells: cpu:kbps:latency_ms,...> <paths, comma> <name=origin[!block-regex]> ...
// Each run: a fresh browser (cold cache), Android Facebook in-app user agent, 360x640, mobile, touch, no touch or scroll made.
// Every non-GET call is answered here (204) and so is Meta's /tr hit, so nothing is counted anywhere; Meta's script
// itself (fbevents.js and its config) is fetched for real through the throttled line. Targets alternate run by run.
const { chromium } = require(process.env.PLAYWRIGHT || "playwright-core");
const [runsArg, cellsArg, pathsArg, ...targets] = process.argv.slice(2);
const UA =
  "Mozilla/5.0 (Linux; Android 12; TECNO KG5j Build/SP1A.210812.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/493.0.0.60.81;]";
const median = (xs) => {
  const s = xs.filter((x) => x != null).sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
const load = () => Number(require("fs").readFileSync("/proc/loadavg", "utf8").split(" ")[0]);
async function quiet() { while (process.env.LOAD_MAX && load() > Number(process.env.LOAD_MAX)) await new Promise((r) => setTimeout(r, 5000)); }

async function run(target, path, [rate, kbps, latency]) {
  await quiet();
  const [origin, block] = target.split("!");
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA, timezoneId: "Africa/Accra", locale: "en-GH", ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, downloadThroughput: (kbps * 1000) / 8, uploadThroughput: (kbps * 1000) / 8, latency });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  await page.route("**/*", (r) => {
    const q = r.request();
    if (block && new RegExp(block).test(q.url())) return r.abort();
    if (q.method() !== "GET") return r.fulfill({ status: 204, body: "" });
    if (/facebook\.com\/(tr|privacy_sandbox)/.test(q.url())) return r.fulfill({ status: 200, contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAAAAACwAAAAAAQABAAA=", "base64") });
    return r.continue();
  });
  await page.addInitScript(() => {
    window.__m = {};
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (window.__m.lcp = e.startTime))).observe({ type: "largest-contentful-paint", buffered: true });
    // The desk's own reading (job mye3s0vk): React has attached to the card's dates button.
    const wv = setInterval(() => {
      const b = document.querySelector("[data-open-calendar]");
      if (b && Object.keys(b).some((k) => k.startsWith("__reactProps"))) { window.__m.wired = performance.now(); clearInterval(wv); }
    }, 20);
    // The card has hydrated when BookingWidget has taken window.__earlyTaps (src/lib/booking/early-taps.ts).
    let seen = false;
    const iv = setInterval(() => {
      if ("__earlyTaps" in window) seen = true;
      else if (seen) { window.__m.card = performance.now(); clearInterval(iv); }
    }, 20);
  });
  let t0 = null;
  const fb = [], pv = [], events = [];
  cdp.on("Network.requestWillBeSent", (e) => {
    if (t0 == null) t0 = e.timestamp;
    const at = (e.timestamp - t0) * 1000, u = e.request.url + " " + (e.request.postData || "");
    if (/fbevents\.js/.test(u)) fb.push(at);
    const ev = /facebook\.com\/tr/.test(u) && /[?&]ev=([A-Za-z]+)/.exec(u);
    if (ev) { events.push(ev[1]); if (ev[1] === "PageView") pv.push(at); }
  });
  await page.goto(origin + path, { waitUntil: "commit", timeout: 120000 });
  const deadline = Date.now() + 70000;
  const hasCard = /^\/(stay\/|reserve($|\?))/.test(path);
  while (Date.now() < deadline) {
    const m = await page.evaluate(() => ({ card: window.__m.card, done: document.readyState === "complete" })).catch(() => ({}));
    if (m.done && (m.card || !hasCard) && (pv.length || block)) break;
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(Number(process.env.SETTLE || 2500));
  const m = await page.evaluate(() => window.__m);
  await browser.close();
  return { wired: m.wired ?? null, card: m.card ?? null, lcp: m.lcp ?? null, fb: fb[0] ?? null, fbs: fb.length, pv: pv[0] ?? null, pvs: pv.length, events: events.join(",") };
}

(async () => {
  for (const path of pathsArg.split(","))
    for (const cell of cellsArg.split(",").map((c) => c.split(":").map(Number))) {
      const rows = Object.fromEntries(targets.map((t) => [t.split("=")[0], []]));
      for (let i = 0; i < Number(runsArg); i++)
        for (const t of i % 2 ? [...targets].reverse() : targets) rows[t.split("=")[0]].push(await run(t.slice(t.indexOf("=") + 1), path, cell));
      for (const [name, rs] of Object.entries(rows)) {
        const col = (k) => { const v = median(rs.map((x) => x[k])); return v == null ? null : Math.round(v); };
        const all = (k) => rs.map((x) => (x[k] == null ? "-" : Math.round(x[k]))).join(" ");
        console.log(JSON.stringify({ path, cell: cell.join(":"), build: name, runs: rs.length, card_ms: col("card"), wired_ms: col("wired"), lcp_ms: col("lcp"), fb_script_ms: col("fb"), pageview_ms: col("pv"),
          fb_scripts: [...new Set(rs.map((x) => x.fbs))].join("/"), pageviews: [...new Set(rs.map((x) => x.pvs))].join("/"), events: [...new Set(rs.map((x) => x.events))].join(" | "), card_all: all("card"), pv_all: all("pv") }));
      }
    }
})();
```

</details>
