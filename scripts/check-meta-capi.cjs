// Local check that the server-side Meta (CAPI) events carry the ad click's utm_*:
// InitiateCheckout + Lead (WhatsApp Mobile Money), InitiateCheckout (card) and
// Purchase (card paid). Nothing reaches Meta: the dev server runs with
// scripts/meta-capture.cjs, which writes each event to a file instead.
//
// 1. Start the dev server (Stripe test key, in-memory calendar, made-up webhook secret):
//      STRIPE_SECRET_KEY=$(grep -oE "^STRIPE_SECRET_KEY=sk_test_[A-Za-z0-9]+" ~/dev/aracuya/.env.local | cut -d= -f2) \
//      STRIPE_WEBHOOK_SECRET=whsec_localcheck BOOKING_CALENDAR_MOCK=1 \
//      META_PIXEL_ID=local META_CAPI_TOKEN=local META_TEST_EVENT_CODE=LOCAL \
//      NODE_OPTIONS="--require ./scripts/meta-capture.cjs" npx next dev --webpack -p 3961
// 2. node scripts/check-meta-capi.cjs http://localhost:3961
//
// The Purchase comes from a checkout.session.completed webhook this script signs
// with the made-up secret (the Stripe test session itself is never paid, then expired).

const fs = require("fs");
const Stripe = require("stripe");

const origin = process.argv[2] || "http://localhost:3961";
const file = process.env.META_CAPTURE_FILE || "/tmp/aracuya-meta-capture.jsonl";
const key = process.env.STRIPE_SECRET_KEY ||
  fs.readFileSync(`${process.env.HOME}/dev/aracuya/.env.local`, "utf8").match(/^STRIPE_SECRET_KEY=(sk_test_\w+)/m)?.[1];
if (!key?.startsWith("sk_test_")) throw new Error("needs a Stripe test key");
const stripe = new Stripe(key);

const cookie = "aracuya_utm=" + encodeURIComponent("utm_source=meta&utm_campaign=siteboard-rounds&utm_content=test-ad&fbclid=TEST");
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const guest = { rooms: 1, name: "Ama Test", email: "ama@example.com", phone: "+233 24 123 4567" };
const post = (path, body, headers = {}) =>
  fetch(`${origin}${path}`, { method: "POST", headers: { "content-type": "application/json", cookie, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

(async () => {
  fs.writeFileSync(file, "");
  const stamp = Date.now().toString(36).toUpperCase();

  // The guest form opening: InitiateCheckout (since PR #24 the form sends it, not the Lead request).
  const opened = await post("/api/booking/lead", { rooms: 1, checkIn: day(120), checkOut: day(122), currency: "GHS", eventId: `IC-${stamp}F` });
  console.log("form open:", opened.status);

  // WhatsApp Mobile Money: Lead.
  const lead = await post("/api/booking/lead", { ...guest, checkIn: day(120), checkOut: day(122), eventId: `LEAD-${stamp}` });
  console.log("WhatsApp lead:", lead.status);

  // Card: InitiateCheckout, then a Stripe test session.
  let data;
  for (let start = 120; start < 200 && !data?.url; start += 7) {
    const res = await post("/api/booking", { ...guest, checkIn: day(start), checkOut: day(start + 2), guests: 2, method: "card", eventId: `IC-${stamp}` });
    data = await res.json();
    if (!data.url) console.log("card checkout:", res.status, data.error);
  }
  if (!data?.url) throw new Error("no card checkout started");
  const sessionId = data.url.match(/cs_test_\w+/)[0];
  console.log("card checkout: Stripe test session", sessionId);

  // Card paid: the webhook Stripe would send, signed with the dev server's made-up secret.
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  const payload = JSON.stringify({
    id: `evt_localcheck_${stamp}`,
    object: "event",
    type: "checkout.session.completed",
    data: { object: { ...session, status: "complete", payment_status: "paid", payment_intent: `pi_localcheck_${stamp}` } },
  });
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_localcheck" });
  const hook = await post("/api/stripe/webhook", payload, { "stripe-signature": signature });
  console.log("webhook (paid):", hook.status);
  await stripe.checkout.sessions.expire(sessionId).catch(() => {});

  await new Promise((r) => setTimeout(r, 1500));
  const events = fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  console.log("\nCaptured CAPI events (not sent to Meta):");
  for (const e of events) console.log(" ", JSON.stringify(e));

  const want = ["InitiateCheckout:GHS", "Lead:GHS", "InitiateCheckout:USD", "Purchase:USD"];
  const ok = want.every((w) => events.some((e) => `${e.event_name}:${e.custom_data.currency}` === w &&
    e.custom_data.utm_source === "meta" && e.custom_data.utm_campaign === "siteboard-rounds" && e.custom_data.utm_content === "test-ad"));
  console.log(ok ? "\nPASS: all four events carry utm_source/utm_campaign/utm_content" : `\nFAIL: expected ${want.join(", ")} each with the UTMs`);
  process.exit(ok ? 0 : 1);
})();
