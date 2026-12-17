// End-to-end check that an ad click (UTMs) reaches a card booking, on a Deploy Preview.
//
//   node scripts/check-utm-booking.cjs <preview origin> [env-file]
//   e.g. node scripts/check-utm-booking.cjs https://deploy-preview-21--aracuya.netlify.app ~/dev/aracuya/.env.local
//
// Starts a test card checkout carrying the aracuya_utm cookie (Stripe test mode,
// never paid), prints the Stripe session metadata and the preview calendar hold,
// then cancels it through the site's cancel link and confirms the hold is gone.
// Reads STRIPE_SECRET_KEY (sk_test only), the Google service account and
// PREVIEW_GOOGLE_BOOKING_CALENDAR_ID from the env file; prints no secrets.

const fs = require("fs");
const { google } = require("googleapis");

const [origin, envFile = `${process.env.HOME}/dev/aracuya/.env.local`] = process.argv.slice(2);
if (!origin) throw new Error("usage: node scripts/check-utm-booking.cjs <preview origin> [env-file]");
const env = Object.fromEntries(
  fs.readFileSync(envFile, "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")])
);
if (!env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) throw new Error("needs a Stripe test key");

const COOKIE = "aracuya_utm=" + encodeURIComponent("utm_source=meta&utm_campaign=siteboard-rounds&utm_content=test-ad&fbclid=TEST");
const stripe = (path, method = "GET") =>
  fetch(`https://api.stripe.com/v1/${path}`, { method, headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}` } }).then((r) => r.json());
const auth = new google.auth.JWT({
  email: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
  key: env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, "\n"),
  scopes: ["https://www.googleapis.com/auth/calendar"],
});
const calendar = google.calendar({ version: "v3", auth });
const calendarId = env.PREVIEW_GOOGLE_BOOKING_CALENDAR_ID;
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

(async () => {
  // Free dates about four months out: try a few weeks until one fits.
  let data;
  for (let start = 120; start < 200 && !data?.url; start += 7) {
    const res = await fetch(`${origin}/api/booking`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: COOKIE },
      body: JSON.stringify({
        rooms: 1, checkIn: day(start), checkOut: day(start + 2), guests: 2, method: "card",
        name: "UTM Check (worker)", email: "utm-check@example.com", phone: "+233 24 123 4567",
        eventId: "IC-UTMCHECK" + Date.now().toString(36).toUpperCase(),
      }),
    });
    data = await res.json();
    if (!data.url) console.log("booking", res.status, data.error);
  }
  if (!data?.url) throw new Error("no checkout started");

  const sessionId = data.url.match(/cs_test_[A-Za-z0-9]+/)[0];
  const session = await stripe(`checkout/sessions/${sessionId}`);
  const m = session.metadata;
  console.log("\nStripe test session", sessionId);
  console.log("  metadata:", JSON.stringify({ bookingId: m.bookingId, utm_source: m.utm_source, utm_campaign: m.utm_campaign, utm_content: m.utm_content, fbclid: m.fbclid }));

  const event = (await calendar.events.get({ calendarId, eventId: m.eventId })).data;
  const p = event.extendedProperties.private;
  console.log("\nPreview calendar event", m.eventId, `(${event.summary})`);
  console.log("  description line:", event.description.split("\n").find((l) => l.startsWith("Source:")));
  console.log("  private props:", JSON.stringify({ utm_source: p.utm_source, utm_campaign: p.utm_campaign, utm_content: p.utm_content, fbclid: p.fbclid }));

  await fetch(session.cancel_url, { redirect: "manual" });
  const after = (await calendar.events.get({ calendarId, eventId: m.eventId })).data.status;
  const s = await stripe(`checkout/sessions/${sessionId}`);
  console.log("\nCleanup: calendar event", after === "cancelled" ? "deleted" : `STILL ${after}`, "· Stripe session", s.status, s.payment_status);

  const ok = m.utm_source === "meta" && m.utm_campaign === "siteboard-rounds" && m.utm_content === "test-ad" &&
    p.utm_source === "meta" && event.description.includes("Source: meta / siteboard-rounds / test-ad") && after === "cancelled";
  console.log(ok ? "\nPASS" : "\nFAIL");
  process.exit(ok ? 0 : 1);
})();
