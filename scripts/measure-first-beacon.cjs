// How long after navigation start a slow Android phone in the Facebook in-app
// browser sends (a) the Meta pixel PageView and (b) the first rr.js beacon.
// A fresh browser each run (a first ad click), 390x844, CPU 6x slower, slow 4G (or 3G), no touch.
// --warm reuses one browser with a new empty profile per run: there run 2 onward come out
// differently (rr.js arrives later), so report those apart and say they are warm.
// The pixel hit, the tracker beacon and Plausible are answered locally, so a
// run adds nothing to Meta, Siteboard or Plausible.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright-core \
//     node scripts/measure-first-beacon.cjs <url> [4g|3g] [runs=5] [--log] [--warm]

const { chromium } = require(process.env.PLAYWRIGHT || "playwright-core");

const [url, net = "4g", runsArg = "5"] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const showLog = process.argv.includes("--log");
const warm = process.argv.includes("--warm");
if (!url) throw new Error("usage: measure-first-beacon.cjs <url> [4g|3g] [runs] [--log]");

// Chrome DevTools presets "Slow 4G" and "3G" (bytes/s, ms).
const NET = {
  "4g": { downloadThroughput: (1.6 * 1024 * 1024 * 0.9) / 8, uploadThroughput: (750 * 1024 * 0.9) / 8, latency: 562.5 },
  "3g": { downloadThroughput: (500 * 1024 * 0.8) / 8, uploadThroughput: (500 * 1024 * 0.8) / 8, latency: 2000 },
}[net];
const UA =
  "Mozilla/5.0 (Linux; Android 12; TECNO KG5j Build/SP1A.210812.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/493.0.0.60.81;]";

const median = (xs) => {
  const s = xs.filter((x) => x != null).sort((a, b) => a - b);
  return s.length < xs.length ? null : s[Math.floor(s.length / 2)];
};
const fmt = (ms) => (ms == null ? "never" : (ms / 1000).toFixed(2) + "s");

async function run(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: UA,
    timezoneId: "Africa/Accra",
    locale: "en-GH",
    ignoreHTTPSErrors: true, // a local build behind a self-signed HTTP/2 proxy
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, ...NET });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });

  await page.route(/facebook\.com\/tr|\/api\/collect|plausible\.io\/api/, (r) => r.fulfill({ status: 204, body: "" }));
  // Netlify's review drawer is on deploy previews only (about 300 kB): keep it out, as on the live site.
  await page.route(/app\.netlify\.com|\/\.netlify\/scripts\/cdp/, (r) => r.abort());
  await page.addInitScript(() => {
    window.__m = {};
    new PerformanceObserver((l) => l.getEntries().forEach((e) => e.name === "first-contentful-paint" && (window.__m.fcp = e.startTime))).observe({ type: "paint", buffered: true });
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (window.__m.lcp = e.startTime))).observe({ type: "largest-contentful-paint", buffered: true });
  });

  // Request times on the browser's own clock, from the document request.
  let t0 = null;
  const reqs = new Map();
  cdp.on("Network.requestWillBeSent", (e) => {
    if (t0 == null) t0 = e.timestamp;
    if (!reqs.has(e.requestId)) reqs.set(e.requestId, { url: e.request.url, post: e.request.postData || "", start: (e.timestamp - t0) * 1000, type: e.type });
  });
  cdp.on("Network.loadingFinished", (e) => {
    const r = reqs.get(e.requestId);
    if (r) Object.assign(r, { end: (e.timestamp - t0) * 1000, bytes: e.encodedDataLength });
  });

  const first = (test) => [...reqs.values()].find(test);
  const pageView = () => first((r) => /facebook\.com\/tr/.test(r.url) && /ev=PageView/.test(r.url + r.post));
  const beacon = () => first((r) => /\/api\/collect/.test(r.url));

  await page.goto(url, { waitUntil: "commit", timeout: 120000 });
  const deadline = Date.now() + 90000;
  // A page without the pixel (a deploy preview) never sends PageView: don't wait for it.
  const hasPixel = () => page.evaluate(() => document.readyState !== "complete" || !!window.fbq).catch(() => true);
  while (Date.now() < deadline && !(beacon() && (pageView() || !(await hasPixel())))) await page.waitForTimeout(250);
  await page.waitForTimeout(1500); // let LCP settle
  const m = await page.evaluate(() => ({ ...window.__m, dcl: performance.timing.domContentLoadedEventStart - performance.timing.navigationStart, load: performance.timing.loadEventStart - performance.timing.navigationStart }));

  const all = [...reqs.values()].sort((a, b) => a.start - b.start);
  const pageViews = all.filter((r) => /facebook\.com\/tr/.test(r.url) && /ev=PageView/.test(r.url + r.post)).length;
  const out = {
    pixel: pageView()?.start ?? null,
    beacon: beacon()?.start ?? null,
    fbevents: first((r) => /fbevents\.js/.test(r.url))?.start ?? null,
    rrjs: first((r) => /\/rr\.js/.test(r.url))?.end ?? null,
    fcp: m.fcp ?? null,
    lcp: m.lcp ?? null,
    dcl: m.dcl > 0 ? m.dcl : null,
    load: m.load > 0 ? m.load : null,
    pageViews,
  };
  if (showLog) {
    const until = Math.max(out.pixel ?? 0, out.beacon ?? 0) || Infinity;
    for (const r of all.filter((r) => r.start <= until))
      console.log(`  ${fmt(r.start).padStart(7)} -> ${fmt(r.end).padStart(7)} ${String(r.bytes ? Math.round(r.bytes / 1024) + "kB" : "").padStart(6)} ${r.type.padEnd(10)} ${r.url.replace(/^https:\/\/[^/]+(?=\/_next|\/rr|\/images|\/api)/, "").slice(0, 110)}`);
  }
  await context.close();
  return out;
}

(async () => {
  const launch = () => chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  let browser = warm ? await launch() : null;
  const rows = [];
  for (let i = 0; i < Number(runsArg); i++) {
    if (!warm) browser = await launch();
    const r = await run(browser);
    if (!warm) await browser.close();
    rows.push(r);
    console.log(`run ${i + 1}: ` + Object.entries(r).map(([k, v]) => `${k} ${k === "pageViews" ? v : fmt(v)}`).join("  "));
  }
  if (warm) await browser.close();
  if (rows.some((r) => r.pageViews > 1)) throw new Error("PageView sent more than once on one load");
  console.log(`MEDIAN ${warm ? "warm browser " : ""}${net} ${url}\n  ` + Object.keys(rows[0]).filter((k) => k !== "pageViews").map((k) => `${k} ${fmt(median(rows.map((r) => r[k])))}`).join("  "));
})();
