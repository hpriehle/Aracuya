// For run.sh walk: a 390x844 Facebook in-app browser lands in each arm of each audience and taps through
// to the guest form (InitiateCheckout) and a WhatsApp link (Contact). No payment. WhatsApp and Facebook are blocked.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a plain Node script
const { chromium } = require(process.env.PW);
const B = process.env.BASE || "http://localhost:4330";
const UA = "Mozilla/5.0 (Linux; Android 13; SM-A135F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/443.0.0.23.229;]";
const ADS = { couples: "couples-honeymoon", groups: "groups-families", weekend: "accra-weekend" };

(async () => {
  const browser = await chromium.launch();
  for (const audience of Object.keys(ADS)) {
    for (const arm of ["page", "control"]) {
      // taps: 0 = view only, 1 = guest form, 2 = guest form and WhatsApp. Known counts make the query's answer checkable.
      for (const taps of arm === "page" ? [0, 1, 2] : [0, 2]) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: UA, isMobile: true, hasTouch: true });
        await ctx.addCookies([{ name: `aracuya_ab_${audience}`, value: arm, url: B }]);
        // Meta's script never loads, so the browser pixel's events stay in fbq's queue, where the walk reads them.
        await ctx.route(/wa\.me|whatsapp\.com|facebook\.(com|net)/, (r) => r.abort());
        // This box has no calendar credentials: answer "every room free" for the nights asked.
        await ctx.route(/\/api\/availability/, (r) => {
          const q = new URL(r.request().url()).searchParams, nights = {};
          for (let d = new Date(q.get("start")); d <= new Date(q.get("end")); d.setDate(d.getDate() + 1)) nights[d.toISOString().slice(0, 10)] = 3;
          return r.fulfill({ json: { totalRooms: 3, nights, bookedDates: [] } });
        });
        const page = await ctx.newPage();
        await page.goto(`${B}/stay/${audience}?utm_source=meta&utm_campaign=abtest&utm_content=${ADS[audience]}&fbclid=fb1`, { waitUntil: "load" });
        await page.waitForTimeout(1500);
        const title = (await page.title()).slice(0, 28);
        if (taps) {
          if (arm === "page") {
            await page.getByRole("link", { name: "Check dates and book" }).first().tap();
            await page.waitForURL(/\/reserve\?/);
          }
          // dates: 60 days out, through the URL the header's weekend buttons also use (the local calendar has no feed)
          const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
          await page.evaluate(([a, b]) => window.dispatchEvent(new CustomEvent("aracuya:stay", { detail: { checkIn: a, checkOut: b }, cancelable: true })), [day(60), day(62)]);
          const reserve = page.getByRole("button", { name: "Reserve", exact: true });
          await reserve.waitFor({ timeout: 15000 });
          await page.waitForTimeout(2500);
          await reserve.scrollIntoViewIfNeeded();
          await reserve.tap();
          await page.waitForTimeout(2000);
          if (taps === 2) {
            const wa = page.locator('a[href*="wa.me/"]:visible').first();
            await wa.scrollIntoViewIfNeeded();
            await wa.tap().catch(() => {});
          }
        }
        await page.waitForTimeout(3500); // the tracker sends every 2 s
        const pixel = await page.evaluate(() =>
          (window.fbq?.queue ?? []).map((a) => Array.from(a)).filter((a) => a[0] === "track" && a[1] !== "PageView" && a[1] !== "ViewContent")
            .map((a) => a[1] + (a[2]?.utm_term ? ` utm_term=${a[2].utm_term}` : " (no utm_term)")));
        console.log(`${audience} ${arm} taps=${taps} | "${title}" | url term ${new URL(page.url()).searchParams.get("utm_term")} | browser pixel: ${pixel.join(", ") || "-"}`);
        await ctx.close();
      }
    }
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
