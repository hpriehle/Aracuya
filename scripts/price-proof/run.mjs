#!/usr/bin/env node
// Price-test proof (docs/price-test.md): node scripts/price-proof/run.mjs [test price, default 800]
//
// Builds and starts the real app twice (price test on, then off), books through the real route
// handlers as each kind of visitor, and prints one PASS/FAIL line per record with the amount
// found in it. Every outside service is a local stand-in (the server below): offline.cjs sends
// the app's outgoing calls here and refuses any other connection. What the app sent is kept in
// scripts/price-proof/out/.

import { spawn, spawnSync } from "node:child_process";
import { createHmac, generateKeyPairSync, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const out = path.join(here, "out");
const TEST = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) ?? 800);
const RATE = 12.5; // the stand-in exchange rate, GHS per USD
const NIGHTS = 2;

// Never next to real settings: the proof brings its own dummy ones, and Next would load a .env file.
const outside = Object.keys(process.env).filter((k) =>
  /^(STRIPE|PAYSTACK|MOMO|GOOGLE|RESEND|HUB|ABEIKU|META|GHL|BOOKED|BOOKING|BLOCKING|COLLECT|PRICE_TEST|AB_SPLIT|NEXT_PUBLIC)(_|$)/.test(k)
);
const envFiles = fs.readdirSync(root).filter((f) => f.startsWith(".env"));
if (outside.length || envFiles.length) {
  console.error("Refused: the price proof only runs with no settings for the outside services.");
  if (outside.length) console.error(`Set in this shell (unset them): ${outside.join(", ")}`);
  if (envFiles.length) console.error(`Files in the project folder (move them away): ${envFiles.join(", ")}`);
  process.exit(2);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------------------
// The stand-in for every outside host. offline.cjs calls it as /<host><path>.

const captured = []; // every request the app sent out: { host, method, path, body }. No headers: no keys on disk.
const calendar = new Map(); // the stand-in Google Calendar
const sessions = []; // Stripe Checkout sessions the app created
const paystack = new Map(); // Paystack transactions the app started, by reference
const shortPaid = new Set(); // references Paystack reports as paid GH₵1 short
const GHL_FIELDS = ["id", "status", "checkin", "checkout", "rooms", "nights", "guests", "total", "payment"];

const standin = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString();
  const url = new URL(req.url, "http://standin");
  const [, host, ...rest] = url.pathname.split("/");
  const p = `/${rest.join("/")}`;
  const type = req.headers["content-type"] ?? "";
  let body = raw;
  if (type.includes("json")) body = JSON.parse(raw || "null");
  else if (type.includes("x-www-form-urlencoded")) body = Object.fromEntries(new URLSearchParams(raw));
  const send = (status, json) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(json === undefined ? "" : JSON.stringify(json));
  };

  // Sign-ins (Google): answered, not kept.
  if (/\/token\/?$/.test(p)) return send(200, { access_token: "price-proof", expires_in: 3600, token_type: "Bearer" });
  captured.push({ host, method: req.method, path: p + url.search, body });

  if (host === "open.er-api.com") return send(200, { rates: { GHS: RATE } });
  if (host === "www.googleapis.com") {
    const id = decodeURIComponent(p.split("/events/")[1] ?? "");
    if (req.method === "POST") {
      const event = { id: randomBytes(13).toString("hex"), ...body, status: "confirmed", created: new Date().toISOString() };
      if (calendar.has(event.id)) return send(409, { error: { code: 409, message: "The requested identifier already exists." } });
      calendar.set(event.id, event);
      return send(200, event);
    }
    if (!id) {
      const [min, max] = ["timeMin", "timeMax"].map((k) => url.searchParams.get(k)?.slice(0, 10));
      return send(200, { items: [...calendar.values()].filter((e) => (!max || e.start.date < max) && (!min || e.end.date > min)) });
    }
    const event = calendar.get(id);
    if (!event) return send(404, { error: { code: 404, message: "Not Found" } });
    if (req.method === "PATCH") Object.assign(event, body);
    if (req.method === "DELETE") calendar.delete(id);
    return req.method === "DELETE" ? send(204) : send(200, event);
  }
  if (host === "api.paystack.co") {
    if (req.method === "POST") {
      paystack.set(body.reference, body);
      return send(200, { status: true, data: { authorization_url: `http://127.0.0.1/price-proof-pay/${body.reference}` } });
    }
    // The guest paid on Paystack's page: what Paystack answers when the app asks about the transaction.
    const t = paystack.get(decodeURIComponent(p.split("/").pop()));
    if (!t) return send(404, { status: false, message: "Transaction reference not found" });
    const amount = t.amount - (shortPaid.has(t.reference) ? 100 : 0);
    return send(200, { status: true, data: { id: paystack.size, status: "success", reference: t.reference, amount, currency: t.currency, channel: "mobile_money", paid_at: new Date().toISOString(), customer: { email: t.email }, metadata: t.metadata } });
  }
  if (host === "api.stripe.com") {
    const id = `cs_test_proof${sessions.length + 1}`;
    sessions.push({ id, form: body });
    return send(200, { id, object: "checkout.session", url: `http://127.0.0.1/price-proof-pay/${id}` });
  }
  if (host === "services.leadconnectorhq.com") {
    return send(200, p.includes("customFields")
      ? { customFields: GHL_FIELDS.map((f) => ({ id: `booking_${f}`, fieldKey: `contact.booking_${f}` })) }
      : { contact: { id: "price-proof-contact" } });
  }
  // The owner alert is kept, then refused: the app then sends the same alert as its backup email, and both are seen.
  if (host === "hub.clntacq.com") return send(503, { error: "price proof: kept, then refused" });
  return send(200, { id: "price-proof", ok: true }); // Resend, Abeiku, Meta
});
await new Promise((r) => standin.listen(0, "127.0.0.1", r));

const freePort = () =>
  new Promise((resolve) => {
    const s = http.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// ---------------------------------------------------------------------------
// The app: built and started like a deploy, with dummy settings only.

const WEBHOOK_SECRET = "whsec_price_proof";
const PAYSTACK_SECRET_KEY = "sk_test_price_proof";
const BOOKED_SECRET = "price-proof-booked-api-secret";
const PAGE_TOKEN = "price-proof-booked-page-token";
const baseEnv = { PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: "1", RESEND_API_KEY: "re_price_proof" };
const appEnv = {
  ...baseEnv,
  NODE_ENV: "production",
  NODE_OPTIONS: `--require ${path.join(here, "offline.cjs")}`,
  PROOF_STANDIN_PORT: String(standin.address().port),
  PROOF_ESCAPES: path.join(out, "refused-connections.txt"),
  STRIPE_SECRET_KEY: "sk_test_price_proof",
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  PAYSTACK_SECRET_KEY, // only the server holds it: the build has none, as on the site before Paystack is switched on
  GOOGLE_SERVICE_ACCOUNT_EMAIL: "price-proof@proof.invalid",
  // A throwaway key made for this run: the Google client needs one to sign its sign-in.
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }),
  GOOGLE_BOOKING_CALENDAR_ID: "price-proof-calendar",
  BOOKING_CALENDAR_WRITES: "on",
  GHL_API_TOKEN: "price-proof",
  GHL_LOCATION_ID: "price-proof",
  GHL_SYNC_TEST_BOOKINGS: "on",
  HUB_INGEST_TOKEN: "price-proof",
  BOOKING_NOTIFY_EMAIL: "owner@proof.invalid",
  ABEIKU_REFERRAL_SECRET: "price-proof",
  BOOKED_API_SECRET: BOOKED_SECRET,
  BOOKED_PAGE_TOKEN: PAGE_TOKEN,
  META_PIXEL_ID: "0",
  META_CAPI_TOKEN: "price-proof",
  META_TEST_EVENT_CODE: "PRICEPROOF",
};
const next = path.join(root, "node_modules/next/dist/bin/next");
const skipBuild = process.env.PROOF_SKIP_BUILD === "1"; // only for working on this script: the run then counts as failed
let appPort;
let appProcess;

async function startApp(name, priceEnv) {
  if (!skipBuild) {
    console.log(`Building the app (${name})…`);
    const log = fs.openSync(path.join(out, `build-${name}.log`), "w");
    const built = spawnSync(process.execPath, [next, "build", "--webpack"], { cwd: root, env: { ...baseEnv, ...priceEnv }, stdio: ["ignore", log, log] });
    if (built.status !== 0) throw new Error(`the build failed: see ${path.join(out, `build-${name}.log`)}`);
  }
  // The exchange rate Next kept from the build (the real one) or from an earlier run: the stand-in's rate is asked for instead.
  fs.rmSync(path.join(root, ".next/cache/fetch-cache"), { recursive: true, force: true });
  appPort = await freePort();
  const log = fs.openSync(path.join(out, `app-${name}.log`), "w");
  appProcess = spawn(process.execPath, [next, "start", "-H", "localhost", "-p", String(appPort)], { cwd: root, env: { ...appEnv, ...priceEnv }, stdio: ["ignore", log, log] });
  for (let i = 0; i < 120; i++) {
    if (appProcess.exitCode !== null) break;
    if (await fetch(`http://localhost:${appPort}/booked`).then(() => true, () => false)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`the app did not start: see ${path.join(out, `app-${name}.log`)}`);
}

const stopApp = () =>
  new Promise((resolve) => {
    appProcess.once("exit", () => {
      fs.rmSync(path.join(root, ".next/cache/fetch-cache"), { recursive: true, force: true }); // the stand-in's rate does not stay behind
      resolve();
    });
    appProcess.kill();
  });

// ---------------------------------------------------------------------------
// The visitor's side: plain HTTP requests to the app, as a browser would send them.

const BROWSER = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const CRAWLER = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
const guest = { name: "Proof Guest", email: "guest@proof.invalid", phone: "+233241234567", guests: 2 };
let requests = 0;

function app(p, { cookie, ua = BROWSER, json, headers } = {}) {
  requests++;
  // Under the name the app gives itself: on another name Next takes the split's rewrite for a call to another server.
  return fetch(`http://localhost:${appPort}${p}`, {
    method: json ? "POST" : "GET",
    redirect: "manual",
    headers: {
      "user-agent": ua,
      // Each request from its own address: the booking routes allow 5 tries per address.
      "x-forwarded-for": `10.9.${requests >> 8}.${requests & 255}`,
      ...(cookie ? { cookie } : {}),
      ...(json ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: json && JSON.stringify(json),
  });
}

// Every booking on its own nights, so none is refused as sold out.
let slot = 0;
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const stay = () => {
  const first = 20 + NIGHTS * slot++;
  return { checkIn: day(first), checkOut: day(first + NIGHTS) };
};

// ---------------------------------------------------------------------------
// Checks: one line per record.

const lines = [];
const ghlReceived = []; // per site booking: everything GHL was sent, the input of the guest's email
let phase = "";
let caseName = "";
let caseChecks = [];
const ghs = (n) => `GH₵${Number(n).toLocaleString("en-US")}`;

function check(ok, record, found) {
  const line = `${ok ? "PASS" : "FAIL"} | ${phase} | ${caseName} | ${record} | ${found}`;
  lines.push(line);
  caseChecks.push(line);
  console.log(line);
}

/** Every GH₵ amount written in a text (also inside the wa.me link of an alert). */
function amountsIn(text) {
  let t = String(text ?? "");
  try {
    t = decodeURIComponent(t);
  } catch {}
  return [...new Set(t.match(/GH₵[\d,]+/g) ?? [])];
}

/** A text record passes when it names the expected amount and no other. */
function textRecord(record, text, total, mustHave = "") {
  const found = amountsIn(text);
  const ok = found.length === 1 && found[0] === ghs(total) && String(text).includes(mustHave);
  check(ok, record, text == null ? "not sent" : `${found.join(", ") || "no amount"}${mustHave ? (String(text).includes(mustHave) ? `, "${mustHave}"` : `, without "${mustHave}"`) : ""}`);
}

const sent = (records, host, pathPart = "") => records.filter((r) => r.host === host && r.method === "POST" && r.path.includes(pathPart));
const eventOf = (bookingId) => [...calendar.values()].find((e) => e.extendedProperties?.private?.bookingId === bookingId);

async function run(name, expected, fn) {
  caseName = name;
  caseChecks = [];
  const from = captured.length;
  let events = [];
  try {
    events = (await fn(() => captured.slice(from))) ?? [];
  } catch (err) {
    check(false, "the booking ran", String(err));
  }
  const file = `${String(fs.readdirSync(out).filter((f) => /^\d/.test(f)).length + 1).padStart(2, "0")}-${`${phase} ${name}`.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`;
  fs.writeFileSync(path.join(out, file), JSON.stringify({ phase, case: name, expected, checks: caseChecks, calendarEvents: events, requestsTheAppSent: captured.slice(from) }, null, 2));
}

/** The records every paid site booking leaves: calendar, guest confirmation, owner alert, owner email. */
function bookingRecords(records, bookingId, total, term) {
  const hold = sent(records, "www.googleapis.com").find((r) => r.body.extendedProperties?.private?.bookingId === bookingId)?.body;
  const event = eventOf(bookingId);
  const p = event?.extendedProperties?.private ?? {};
  check(
    hold?.extendedProperties.private.totalGhs === String(total) && p.totalGhs === String(total) && p.status === "confirmed",
    "booking record (the calendar event's totalGhs)",
    `${hold ? ghs(hold.extendedProperties.private.totalGhs) : "no hold"} when held, ${p.totalGhs ? ghs(p.totalGhs) : "nothing"} once paid (${p.status ?? "no event"})`
  );
  textRecord("calendar event (title and description)", event && `${event.summary}\n${event.description}`, total, `Total: ${ghs(total)}`);
  if (term) check(p.utm_term === term, "booking's price tag (calendar event utm_term)", p.utm_term ?? "none");
  // What a search of the calendar finds and its screen shows: the description, when held and once paid. No line without a price.
  const want = /\.p\d+$/.test(term ?? "") ? `Price test: ${term}` : "";
  const shown = [hold?.description, event?.description].map((d) => String(d).split("\n").filter((l) => l.startsWith("Price test:")).join(" + "));
  check(shown.every((s) => s === want), "booking's price tag (calendar event description, held and paid)", shown.map((s) => s || "no line").join(", then "));
  const fields = sent(records, "services.leadconnectorhq.com", "/contacts/upsert").map((r) => r.body.customFields.find((f) => f.id === "booking_total")?.field_value);
  check(fields.length === 2 && fields.every((f) => f === ghs(total)), "guest's confirmation (GHL contact's booking total, started and confirmed)", fields.join(", ") || "not sent");
  // The guest's email is written by a GHL workflow that starts when this tag is added; its wording lives in GHL.
  // Whatever field it prints, GHL holds no other amount for this guest: every GH₵ in all it was sent is checked.
  const toGhl = records.filter((r) => r.host === "services.leadconnectorhq.com" && r.method !== "GET");
  const trigger = toGhl.some((r) => r.method === "POST" && r.path.endsWith("/tags") && r.body.tags.includes("website booking confirmed"));
  const held = amountsIn(JSON.stringify(toGhl));
  check(
    trigger && held.length === 1 && held[0] === ghs(total),
    "guest's email (all GHL is sent for it, and the tag that starts GHL's confirmation email)",
    `${held.join(", ") || "no amount"}, tag "website booking confirmed" ${trigger ? "added" : "NOT added"}`
  );
  ghlReceived.push({ phase, case: caseName, expectedTotal: ghs(total), sentToGhlInOrder: toGhl.map(({ method, path: to, body }) => ({ method, path: to, body })) });
  textRecord("owner alert (Siteboard inbox)", sent(records, "hub.clntacq.com")[0]?.body.message, total, `Total: ${ghs(total)}`);
  const mail = sent(records, "api.resend.com")[0]?.body;
  textRecord("owner email (backup)", mail && `${mail.subject}\n${mail.text}`, total, `Total: ${ghs(total)}`);
  return [event];
}

/** Start a Mobile Money booking: the app's own request to Paystack. */
async function startPaystack(v, body, records) {
  const res = await app("/api/booking", { ...v, json: { ...body, ...stay(), method: "momo" } });
  const answer = await res.json();
  if (!answer.url) throw new Error(`HTTP ${res.status}: ${answer.error}`);
  return sent(records(), "api.paystack.co", "/transaction/initialize")[0].body;
}

/** Paystack's part: the guest paid, Paystack calls the webhook, signed with the secret key; the app then asks Paystack itself. */
async function paystackPaid(reference) {
  const event = { event: "charge.success", data: { reference } };
  const signature = createHmac("sha512", PAYSTACK_SECRET_KEY).update(JSON.stringify(event)).digest("hex");
  const hook = await app("/api/paystack/webhook", { json: event, headers: { "x-paystack-signature": signature } });
  if (hook.status !== 200) throw new Error(`the webhook answered ${hook.status}`);
}

/** Paystack reports GH₵1 less than the visitor was shown: the booking must stay unconfirmed and the owner told. */
async function underpaid(who, v, nightly) {
  const total = nightly * NIGHTS;
  await run(`${who}, 1 Room, Paystack reports GH₵1 less than shown`, { nightlyGhs: nightly, nights: NIGHTS, totalGhs: total }, async (records) => {
    const asked = await startPaystack(v, { ...guest, rooms: 1, shownGhs: total }, records);
    shortPaid.add(asked.reference);
    await paystackPaid(asked.reference);
    const event = eventOf(asked.reference);
    const status = event?.extendedProperties?.private?.status;
    check(status === "hold", "booking is not confirmed", status ?? "no event");
    const alert = JSON.stringify(sent(records(), "hub.clntacq.com").map((r) => r.body));
    check(alert.includes(`Expected GH₵${total};`), "owner alert (paid the wrong amount)", alert.includes("Expected") ? /Expected [^;]*/.exec(alert)[0] : "not sent");
    return [event];
  });
}

/** One visitor, one room choice: a card booking, a Mobile Money (Paystack) booking, and a Mobile Money request on WhatsApp. */
async function visitor(who, v, rooms, label, nightly) {
  const total = nightly * NIGHTS;
  const expected = { nightlyGhs: nightly, nights: NIGHTS, totalGhs: total };
  const body = { ...guest, rooms, totalGhs: 1, amount: 1, shownGhs: total }; // a price sent by the browser must be ignored; shownGhs is the total on their screen

  await run(`${who}, ${label}, card`, expected, async (records) => {
    const res = await app("/api/booking", { ...v, json: { ...body, ...stay(), method: "card" } });
    const answer = await res.json();
    if (!answer.url) throw new Error(`HTTP ${res.status}: ${answer.error}`);
    const s = sessions.at(-1);
    const meta = Object.fromEntries(Object.entries(s.form).filter(([k]) => k.startsWith("metadata[")).map(([k, val]) => [k.slice(9, -1), val]));
    const cents = Number(s.form["line_items[0][price_data][unit_amount]"]);
    const usd = cents / 100;
    check(
      cents === Math.ceil((total / RATE) * 100) && meta.totalGhs === String(total),
      "card charge (Stripe Checkout amount)",
      `${ghs(meta.totalGhs)} = $${usd.toFixed(2)} at ${RATE} GHS/USD`
    );
    textRecord("card charge (Stripe's line for the guest)", s.form["line_items[0][price_data][product_data][description]"], total);
    if (v.term) check(meta.utm_term === v.term, "booking's price tag (Stripe metadata utm_term)", meta.utm_term ?? "none");

    // Stripe's part: the guest paid, Stripe calls the webhook, signed with the webhook secret.
    const payload = JSON.stringify({
      id: `evt_proof${sessions.length}`,
      object: "event",
      type: "checkout.session.completed",
      data: { object: { id: s.id, object: "checkout.session", payment_status: "paid", amount_total: cents, currency: "usd", customer_email: s.form.customer_email, payment_intent: `pi_proof${sessions.length}`, metadata: meta } },
    });
    const t = Math.floor(Date.now() / 1000);
    const signature = `t=${t},v1=${createHmac("sha256", WEBHOOK_SECRET).update(`${t}.${payload}`).digest("hex")}`;
    const hook = await app("/api/stripe/webhook", { json: JSON.parse(payload), headers: { "stripe-signature": signature } });
    if (hook.status !== 200) throw new Error(`the webhook answered ${hook.status}`);

    const events = bookingRecords(records(), meta.bookingId, total, v.term);
    const report = sent(records(), "abeiku.com")[0]?.body;
    check(report?.total_ghs === total && report?.amount_paid === usd, "Abeiku referral report", report ? `total_ghs ${ghs(report.total_ghs)}, amount_paid $${report.amount_paid.toFixed(2)}` : "not sent");
    const purchase = sent(records(), "graph.facebook.com")[0]?.body.data[0];
    check(purchase?.event_name === "Purchase" && purchase.custom_data.value === usd, "Meta Purchase value", purchase ? `$${purchase.custom_data.value.toFixed(2)}` : "not sent");
    if (v.term) check(purchase?.custom_data.utm_term === v.term, "Meta Purchase price tag (utm_term)", purchase?.custom_data.utm_term ?? "none");
    return events;
  });

  await run(`${who}, ${label}, Mobile Money (Paystack)`, expected, async (records) => {
    const asked = await startPaystack(v, body, records);
    check(
      asked.amount === total * 100 && asked.currency === "GHS" && asked.metadata.totalGhs === String(total),
      "Mobile Money or Ghana card charge (Paystack amount)",
      `${asked.currency} ${(asked.amount / 100).toLocaleString("en-US")}, metadata ${ghs(asked.metadata.totalGhs)}`
    );
    if (v.term) check(asked.metadata.utm_term === v.term, "booking's price tag (Paystack metadata utm_term)", asked.metadata.utm_term ?? "none");
    await paystackPaid(asked.reference);

    const events = bookingRecords(records(), asked.reference, total, v.term);
    const report = sent(records(), "abeiku.com")[0]?.body;
    check(report?.total_ghs === total && report?.amount_paid === total, "Abeiku referral report", report ? `total_ghs ${ghs(report.total_ghs)}, amount_paid ${ghs(report.amount_paid)}` : "not sent");
    const purchase = sent(records(), "graph.facebook.com")[0]?.body.data[0];
    check(purchase?.event_name === "Purchase" && purchase.custom_data.value === total && purchase.custom_data.currency === "GHS", "Meta Purchase value", purchase ? ghs(purchase.custom_data.value) : "not sent");
    if (v.term) check(purchase?.custom_data.utm_term === v.term, "Meta Purchase price tag (utm_term)", purchase?.custom_data.utm_term ?? "none");
    return events;
  });

  await run(`${who}, ${label}, Mobile Money request on WhatsApp`, expected, async (records) => {
    const res = await app("/api/booking/lead", { ...v, json: { ...body, ...stay(), eventId: `LEAD-PROOF${String(requests).padStart(4, "0")}` } });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    textRecord("owner alert (Siteboard inbox)", sent(records(), "hub.clntacq.com")[0]?.body.message, total, `Total: ${ghs(total)} (not paid)`);
    const mail = sent(records(), "api.resend.com")[0]?.body;
    textRecord("owner email (backup)", mail && `${mail.subject}\n${mail.text}`, total, `Total: ${ghs(total)} (not paid)`);
    const lead = sent(records(), "graph.facebook.com")[0]?.body.data[0];
    check(lead?.event_name === "Lead" && lead.custom_data.value === total, "Meta Lead value", lead ? ghs(lead.custom_data.value) : "not sent");
  });
}

/**
 * An open tab: the visitor's screen still shows `shownNightly` a night (undefined: a tab from before the site sent the
 * total on the screen at all), the server would charge `nightly`. Card, Mobile Money and the WhatsApp request must each be
 * stopped with the new price named, and nothing may leave the app: no hold, no payment, no alert.
 */
async function openTab(who, v, shownNightly, nightly, tag) {
  const total = nightly * NIGHTS;
  const shownGhs = shownNightly && shownNightly * NIGHTS;
  const ways = [
    ["card", "/api/booking", { method: "card" }],
    ["Mobile Money (Paystack)", "/api/booking", { method: "momo" }],
    ["Mobile Money request on WhatsApp", "/api/booking/lead", { eventId: "LEAD-OPENTAB" }],
  ];
  for (const [how, to, extra] of ways) {
    await run(`${who}, 1 Room, ${how}`, { onTheirScreenGhs: shownGhs ?? "not sent", nightlyGhs: nightly, nights: NIGHTS, totalGhs: total }, async (records) => {
      const res = await app(to, { ...v, json: { ...guest, rooms: 1, ...stay(), ...extra, shownGhs } });
      const answer = await res.json().catch(() => ({}));
      check(
        res.status === 409 && answer.priceChanged === true && answer.totalGhs === total && answer.nightlyGhs === nightly,
        `request at ${shownGhs ? ghs(shownGhs) : "no total"} is stopped and names the price to confirm`,
        `HTTP ${res.status}, ${answer.priceChanged ? `${ghs(answer.totalGhs)} (${ghs(answer.nightlyGhs)} a night)` : "no new price"}`
      );
      const left = records().filter((r) => r.method !== "GET");
      check(left.length === 0, "nothing held, charged or sent", left.length ? [...new Set(left.map((r) => r.host))].join(", ") : "no request left the app");
    });
  }
  caseName = `${who}, what the open page is told when it asks`;
  const now = await (await app("/api/booking/price", v)).json().catch(() => ({}));
  check(
    now.price === nightly && now.tag === tag,
    "GET /api/booking/price: the price and the WhatsApp Ref tag every open page takes over (booking card, /reserve headline, landing page)",
    now.price ? `${ghs(now.price)}, tag "${now.tag}"` : "no answer"
  );
  // The landing page as it is served now: its price line and its WhatsApp link must say what the open page was just told.
  const html = (await (await app("/stay/couples?ab=page", v)).text()).replace(/<!--.*?-->/g, "");
  const line = /from\s*<strong[^>]*>(GH₵[\d,]+)\/night/.exec(html)?.[1];
  const refs = [...html.matchAll(/href="(https:\/\/wa\.me\/[^"]+)"/g)]
    .map((m) => decodeURIComponent(m[1].replace(/&amp;/g, "&")))
    .filter((t) => t.includes("like to book"))
    .map((t) => /\nRef: (.*)$/.exec(t)?.[1] ?? "");
  check(line === ghs(nightly), "landing page /stay/couples: price line", line ?? "none found");
  check(refs.length > 0 && refs.every((r) => r === tag), "landing page /stay/couples: Ref of its WhatsApp links", refs.length ? refs.map((r) => r || "no Ref").join(", ") : "no link found");
}

/** A WhatsApp booking entered by hand: on the owner's /booked page (the pasted message) or by POST /api/booked (site_ref). */
async function booked(name, via, ref, price, page) {
  const total = price * NIGHTS;
  const tag = `whatsapp.p${price}`;
  await run(name, { ref, nightlyGhs: price, nights: NIGHTS, totalGhs: total, utm_term: tag }, async (records) => {
    const bookingRef = `PROOF-${randomBytes(4).toString("hex")}`;
    const { checkIn, checkOut } = stay();
    const common = { booking_ref: bookingRef, guest_name: guest.name, phone: "024 123 4567", check_in: checkIn, check_out: checkOut, room: 1, paid_by: "momo" };
    let res;
    if (via === "page") {
      // The amount the page fills in: nights × the price its own pattern reads from the pasted message.
      const message = `Hello! I'd like to book 1 Room at Aracuya.\nGH₵${price} /night\nRef: ${ref}`;
      const seen = Number(page.pattern.exec(message)?.[1]);
      check(seen === price, "/booked page reads the price from the message", seen ? `${ghs(seen)} a night` : "no price read");
      res = await app("/booked", { cookie: `aracuya_booked=${PAGE_TOKEN}`, json: { ...common, amount: (seen || page.prices[1]) * NIGHTS, message } });
    } else {
      res = await app("/api/booked", { headers: { authorization: `Bearer ${BOOKED_SECRET}` }, json: { ...common, amount: total, currency: "GHS", site_ref: ref } });
    }
    const answer = await res.json();
    if (!answer.ok) throw new Error(`HTTP ${res.status}: ${answer.error}`);
    const event = eventOf(bookingRef);
    const p = event?.extendedProperties?.private ?? {};
    check(p.amount === String(total) && p.totalGhs === String(total) && answer.amount === total, "saved booking (the calendar event's amount and totalGhs)", `${p.amount ? ghs(p.amount) : "nothing saved"}, answered ${ghs(answer.amount)}`);
    check(p.utm_term === tag, "saved booking's price tag (utm_term)", `${p.utm_term ?? "none"}${p.siteRef ? ` (Ref kept: ${p.siteRef.length > 60 ? `${p.siteRef.length} characters, ends ${p.siteRef.slice(-12)}` : p.siteRef})` : ""}`);
    textRecord("calendar event (title and description)", event && `${event.summary}\n${event.description}`, total, `Price test: ${tag}`);
    textRecord("owner alert (Siteboard inbox)", sent(records(), "hub.clntacq.com")[0]?.body.message, total, `Price test: ${tag}`);
    const mail = sent(records(), "api.resend.com")[0]?.body;
    textRecord("owner email (backup)", mail && `${mail.subject}\n${mail.text}`, total, `Price test: ${tag}`);
    const purchase = sent(records(), "graph.facebook.com")[0]?.body.data[0];
    check(purchase?.custom_data.value === total && purchase?.custom_data.utm_term === tag, "Meta Purchase value and price tag", purchase ? `${ghs(purchase.custom_data.value)}, ${purchase.custom_data.utm_term ?? "no tag"}` : "not sent");
    return [event];
  });
}

/** What the owner's /booked page is served: today's prices and the pattern its script reads the price with. */
async function bookedPage() {
  const html = await (await app("/booked", { cookie: `aracuya_booked=${PAGE_TOKEN}` })).text();
  const data = JSON.parse(/var D = (\{.*\});/.exec(html)[1]);
  const source = /var m = (\/.+\/)im\.exec/.exec(html)[1];
  return { prices: data.prices, test: data.test, pattern: new RegExp(source.slice(1, -1), "im") };
}

/**
 * Land on an ad page (in the given arm of the page/control split) until the site's own draw has handed out
 * each price arm. Each arm's cookies are kept as a browser keeps them: the last Set-Cookie of a name wins.
 */
async function draw(split, most = 80) {
  const got = {};
  let visits = 0;
  while (visits < most && !(got.test && got.base)) {
    visits++;
    const res = await app("/stay/couples?utm_source=meta&utm_campaign=price-proof", { cookie: `aracuya_ab_couples=${split}` });
    const jar = new Map([["aracuya_ab_couples", split], ...res.headers.getSetCookie().map((c) => c.split(";")[0].split(/=(.*)/s).slice(0, 2))]);
    const arm = jar.get("aracuya_price");
    if (arm) {
      got[arm] ??= {
        cookie: [...jar].map((c) => c.join("=")).join("; "),
        term: new URLSearchParams(decodeURIComponent(jar.get("aracuya_utm") ?? "")).get("utm_term"),
      };
    }
  }
  return { got, visits };
}

/**
 * An address kept from an earlier visit (the landing's Reserve button carries the term): the page's own inline script,
 * as served, is run on it the way a browser does before the tracker reads the address.
 */
async function oldAddress(who, cookie, term) {
  caseName = `${who}, an address from an earlier visit`;
  for (const page of ["/reserve", "/"]) {
    const search = "?rooms=1&utm_term=ab-couples-page.p999";
    const html = await (await app(page + search, { cookie })).text();
    let now = page + search;
    for (const [, js] of html.matchAll(/<script>(\(function\(\)\{var [mq]=[^<]*)<\/script>/g)) {
      new Function("location", "document", "history", js)({ pathname: page, search, hash: "", replace() {} }, { cookie: cookie ?? "" }, { state: null, replaceState: (_s, _t, u) => (now = u) });
    }
    const got = new URLSearchParams(now.split("?")[1]).get("utm_term");
    check(got === term, `tracker's price tag on ${page} (utm_term in the address)`, got ?? "none");
  }
}

// ---------------------------------------------------------------------------

let failed = "";
try {
  // Phase 1: the price test on.
  phase = `test on (${TEST})`;
  await startApp("test-on", { PRICE_TEST_GHS: String(TEST) });
  const page = await bookedPage();
  const [BASE, TWO, HOUSE] = [page.prices[1], page.prices[2], page.prices[3]];
  console.log(`Today's prices a night, as the app serves them: 1 Room ${ghs(BASE)}, 2 Rooms ${ghs(TWO)}, Entire House ${ghs(HOUSE)}. Test price: ${ghs(TEST)}. ${NIGHTS} nights each.\n`);

  caseName = "the site itself";
  check(page.test === TEST, "/booked page knows the test price", String(page.test));
  const arms = {};
  for (const split of ["control", "page"]) {
    const { got, visits } = await draw(split);
    check(Boolean(got.test && got.base), `price cookie handed out by the site (split arm ${split})`, `both price arms within ${visits} visits`);
    check(
      got.test?.term === `ab-couples-${split}.p${TEST}` && got.base?.term === `ab-couples-${split}.p${BASE}`,
      `visit's price tag in the aracuya_utm cookie (split arm ${split})`,
      `${got.test?.term}, ${got.base?.term}`
    );
    arms[split] = got;
  }
  // The bookings below are made by the control-arm visitors (they are shown the booking page itself).
  const test = arms.control.test ?? { cookie: "aracuya_price=test" };
  const base = arms.control.base ?? { cookie: "aracuya_price=base" };

  await visitor("arm test", test, 1, "1 Room", TEST);
  await visitor("arm base", base, 1, "1 Room", BASE);
  await visitor("no price cookie", {}, 1, "1 Room", BASE);
  await visitor('tampered cookie "TEST"', { cookie: "aracuya_price=TEST" }, 1, "1 Room", BASE);
  await visitor(`tampered cookie "${TEST + 100}"`, { cookie: `aracuya_price=${TEST + 100}` }, 1, "1 Room", BASE);
  await visitor("crawler with the test cookie", { cookie: test.cookie, ua: CRAWLER, term: "ab-couples-control" }, 1, "1 Room", BASE);
  for (const [who, v] of [["arm test", test], ["arm base", base]]) {
    await visitor(who, v, 2, "2 Rooms", TWO);
    await visitor(who, v, 3, "Entire House", HOUSE);
  }

  // Open tabs: the screen shows one price, the visitor's price of now is another.
  await openTab("tab opened before the visitor was drawn (shows today's price), now arm test", test, BASE, TEST, `p${TEST}`);
  await openTab("tab from before the site sent the total on the screen, now arm test", test, undefined, TEST, `p${TEST}`);
  await openTab("tab showing the test price, visitor in arm base", base, TEST, BASE, `p${BASE}`);

  await underpaid("arm test", test, TEST);
  await underpaid("arm base", base, BASE);

  await oldAddress("arm test", test.cookie, `ab-couples-page.p${TEST}`);
  await oldAddress("arm base", base.cookie, `ab-couples-page.p${BASE}`);
  await oldAddress("no price cookie", undefined, "ab-couples-page");

  for (const [arm, price] of [["test", TEST], ["base", BASE]]) {
    const long = `meta-${"long-campaign-name-".repeat(8)}end`; // 160 characters before the tag
    await booked(`/booked page, Ref ends p${price} (arm ${arm})`, "page", `meta-jan.p${price}`, price, page);
    await booked(`/booked page, Ref with spaces, p${price}`, "page", `meta-Couples Jan 2027.p${price}`, price, page);
    await booked(`/booked page, long Ref, p${price}`, "page", `${long}.p${price}`, price, page);
    await booked(`/booked page, Ref is only p${price}`, "page", `p${price}`, price, page);
    await booked(`POST /api/booked, Ref ends p${price} (arm ${arm})`, "api", `meta-jan.p${price}`, price);
    await booked(`POST /api/booked, Ref with spaces, p${price}`, "api", `meta-Couples Jan 2027.p${price}`, price);
    await booked(`POST /api/booked, long Ref, p${price}`, "api", `${long.slice(0, 95)}.p${price}`, price);
  }
  await stopApp();

  // Phase 2: the setting removed, as production is today.
  phase = "test off";
  await startApp("test-off", {});
  caseName = "the site itself";
  const off = await draw("control", 20);
  check(!off.got.test && !off.got.base, "price cookie handed out by the site", `none in ${off.visits} visits`);
  check((await bookedPage()).test === undefined, "/booked page knows no test price", "none");
  // Visitors drawn while the test was on: their aracuya_utm cookie still says .p<price>, their records must not.
  await visitor("visitor still holding the test cookie", { cookie: test.cookie, term: "ab-couples-control" }, 1, "1 Room", BASE);
  await visitor("visitor still holding the base cookie", { cookie: base.cookie, term: "ab-couples-control" }, 1, "1 Room", BASE);
  await visitor("no price cookie", {}, 1, "1 Room", BASE);
  await oldAddress("visitor still holding the test cookie", test.cookie, "ab-couples-page");
  await openTab(`tab left open while the test was switched off (shows ${TEST})`, { cookie: test.cookie }, TEST, BASE, "");
  await stopApp();

  // Phase 3: the test price changed. The visitors of the old price come back straight to the booking page.
  const NEXT = [TEST + 50, TEST - 50, TEST + 100].find((n) => n !== BASE && n >= BASE / 2 && n < TWO);
  phase = `test price changed (${TEST} to ${NEXT})`;
  await startApp("test-changed", { PRICE_TEST_GHS: String(NEXT) });
  await visitor(`visitor holding the test cookie of ${TEST}`, { cookie: test.cookie, term: `ab-couples-control.p${NEXT}` }, 1, "1 Room", NEXT);
  await visitor(`visitor holding the base cookie of ${TEST}`, { cookie: base.cookie, term: `ab-couples-control.p${BASE}` }, 1, "1 Room", BASE);
  await oldAddress(`visitor holding the test cookie of ${TEST}`, test.cookie, `ab-couples-page.p${NEXT}`);
  await oldAddress(`visitor holding the base cookie of ${TEST}`, base.cookie, `ab-couples-page.p${BASE}`);
  await openTab(`tab left open while the price changed (shows ${TEST})`, { cookie: test.cookie }, TEST, NEXT, `p${NEXT}`);
  await stopApp();

  phase = "whole run";
  caseName = "outside world";
  const refused = fs.existsSync(appEnv.PROOF_ESCAPES) ? fs.readFileSync(appEnv.PROOF_ESCAPES, "utf8").trim().split("\n") : [];
  check(refused.length === 0, "connections to another machine", refused.length ? `refused: ${[...new Set(refused)].join(", ")}` : "none tried");
  const hosts = [...new Set(captured.map((r) => r.host))].sort();
  console.log(`\nStand-ins answered for: ${hosts.join(", ")}.`);
} catch (err) {
  failed = String(err?.stack ?? err);
  appProcess?.kill();
}
standin.close();

const fails = lines.filter((l) => l.startsWith("FAIL")).length;
const verdict = failed
  ? `The proof did not finish: ${failed}`
  : skipBuild
    ? "NOT A PROOF: the build was skipped (PROOF_SKIP_BUILD=1)."
    : fails
      ? `${fails} of ${lines.length} records FAILED.`
      : `All ${lines.length} records PASS.`;
fs.writeFileSync(path.join(out, "guest-email-what-ghl-receives.json"), JSON.stringify(ghlReceived, null, 2));
fs.writeFileSync(path.join(out, "summary.txt"), `${lines.join("\n")}\n\n${verdict}\n`);
console.log(`\n${verdict}\nWhat the app sent, one file per booking: ${out}`);
process.exit(failed || skipBuild || fails ? 1 : 0);
