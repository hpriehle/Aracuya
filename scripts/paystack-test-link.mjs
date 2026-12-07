// Local Paystack TEST-mode check. Not part of the site.
//
//   node --env-file=.env.local scripts/paystack-test-link.mjs --stub   # stand-in for Abeiku, logs each report
//   npx next dev -p 3210                                               # the site, same .env.local
//   BASE_URL=http://localhost:3210 node --env-file=.env.local scripts/paystack-test-link.mjs   # prints a checkout URL + booking_ref
//
// .env.local: PAYSTACK_SECRET_KEY=sk_test_..., NEXT_PUBLIC_PAYSTACK_MODE=test,
//   ABEIKU_REFERRAL_SECRET=anything, ABEIKU_REFERRAL_URL=http://127.0.0.1:4010/booking,
//   ABEIKU_VISIT_URL=http://127.0.0.1:4010/visit   (so nothing reaches the live Abeiku)
// Pay on the printed URL within 30 minutes (the hold), then open
//   http://localhost:3210/reserve/confirmed?reference=<booking_ref>
// and read the report in /tmp/aracuya-abeiku-stub.log.

import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

// BASE_URL: the site to book on. The PR's Netlify Deploy Preview runs in test mode:
//   BASE_URL=https://deploy-preview-18--aracuya.netlify.app node --env-file=.env.local scripts/paystack-test-link.mjs
// No default: a missing BASE_URL must not quietly book on some other site.
if (!process.argv.includes("--stub") && !process.env.BASE_URL) throw new Error("Set BASE_URL to the site to book on");
const SITE = (process.env.BASE_URL ?? "").replace(/\/$/, "");
if (/aracuya\.com/.test(SITE)) throw new Error("Never the live site");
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
  // A random night in 2028 (bookings open 548 days ahead), far from real stays;
  // random so repeated runs don't fight over one hold.
  const day = (n) => new Date(Date.UTC(2028, 0, n)).toISOString().slice(0, 10);
  const n = 10 + Math.floor(Math.random() * 120);
  const res = await fetch(`${SITE}/api/booking`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: "aracuya_ref=harrison-test",
      "x-forwarded-for": `10.0.0.${n}`, // local only: the route allows 5 attempts per IP per 10 minutes
    },
    body: JSON.stringify({
      rooms: 1,
      checkIn: day(n),
      checkOut: day(n + 1),
      name: "Harrison Test",
      email: "harrison@riehle.co", // the guest confirmation goes to him, not to a stranger
      phone: "+233 24 123 4567",
      guests: 2,
      method: "ghana",
      website: "",
    }),
  });
  const { url, error } = await res.json();
  if (!url) throw new Error(`Booking failed: ${res.status} ${error}`);
  // The booking ID is the Paystack reference of the transaction just created.
  const latest = await fetch("https://api.paystack.co/transaction?perPage=10", {
    headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` },
  }).then((r) => r.json());
  const tx = latest.data.find((t) => t.metadata?.checkIn === day(n) && t.reference.startsWith("ARC-"));
  if (!tx) throw new Error(`Booked ${day(n)} on ${SITE}, but no such transaction on this Paystack key: is it the site's key?`);
  console.log(`checkout_url: ${url}\nbooking_ref:  ${tx.reference}`);
}
