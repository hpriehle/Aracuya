// Local Paystack TEST-mode check. Not part of the site.
//
//   node --env-file=.env.local scripts/paystack-test-link.mjs --stub   # stand-in for Abeiku, logs each report
//   npx next dev -p 3210                                               # the site, same .env.local
//   node --env-file=.env.local scripts/paystack-test-link.mjs          # prints a checkout URL + booking_ref
//
// .env.local: PAYSTACK_SECRET_KEY=sk_test_..., NEXT_PUBLIC_PAYSTACK_MODE=test,
//   ABEIKU_REFERRAL_SECRET=anything, ABEIKU_REFERRAL_URL=http://127.0.0.1:4010/booking,
//   ABEIKU_VISIT_URL=http://127.0.0.1:4010/visit   (so nothing reaches the live Abeiku)
// Pay on the printed URL within 30 minutes (the hold), then open
//   http://localhost:3210/reserve/confirmed?reference=<booking_ref>
// and read the report in /tmp/aracuya-abeiku-stub.log.

import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const SITE = process.env.SITE ?? "http://localhost:3210";
const LOG = "/tmp/aracuya-abeiku-stub.log";

if (process.argv.includes("--stub")) {
  createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      appendFileSync(LOG, `${new Date().toISOString()} ${req.url} auth=${req.headers.authorization ?? "-"} ${body}\n`);
      res.end("{}");
    });
  }).listen(4010, "127.0.0.1", () => console.log(`Abeiku stand-in on 127.0.0.1:4010, logging to ${LOG}`));
} else {
  if (!process.env.PAYSTACK_SECRET_KEY?.startsWith("sk_test_")) throw new Error("PAYSTACK_SECRET_KEY must be a test key");
  // A random night 1 to 6 months out, so repeated runs don't fight over one hold.
  const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const n = 30 + Math.floor(Math.random() * 150);
  const res = await fetch(`${SITE}/api/booking`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: "aracuya_ref=harrison-test",
      "x-forwarded-for": `10.0.0.${n}`, // the route allows 5 attempts per IP per 10 minutes
    },
    body: JSON.stringify({
      rooms: 1,
      checkIn: day(n),
      checkOut: day(n + 1),
      name: "Harrison Test",
      email: "harrison-test@example.com",
      phone: "+233 24 123 4567",
      guests: 2,
      method: "ghana",
      website: "",
    }),
  });
  const { url, error } = await res.json();
  if (!url) throw new Error(`Booking failed: ${res.status} ${error}`);
  // The booking ID is the Paystack reference of the transaction just created.
  const latest = await fetch("https://api.paystack.co/transaction?perPage=1", {
    headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` },
  }).then((r) => r.json());
  console.log(`checkout_url: ${url}\nbooking_ref:  ${latest.data[0].reference}`);
}
