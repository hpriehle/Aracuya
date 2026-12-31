// A booking without an email, Mobile Money and card, from the form to paid: only the payment provider sees the placeholder.
// Real code on the in-memory calendar; every outside service is the fetch stub below.

import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import Stripe from "stripe";

const waiting: Promise<unknown>[] = [];
const mail = vi.fn(async (..._args: unknown[]) => ({ error: null }));
vi.mock("resend", () => ({ Resend: class { emails = { send: mail }; } }));
let session: Record<string, unknown> | null;
const createSession = vi.fn(async (params: Record<string, unknown>) => {
  session = { id: "cs_test_1", object: "checkout.session", url: "https://checkout.stripe.com/abc", ...params };
  return session;
});
vi.mock("@/lib/payments/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/payments/stripe")>()),
  getStripe: () => ({ checkout: { sessions: { create: createSession } }, webhooks: new Stripe("sk_test_mock").webhooks }),
}));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (task: Promise<unknown>) => void waiting.push(task) }));

const { POST } = await import("./route");
const webhook = await import("../paystack/webhook/route");
const stripeWebhook = await import("../stripe/webhook/route");

const memory = globalThis as unknown as { __aracuyaMemoryEvents: Map<string, { description: string; extendedProperties: { private: Record<string, string> } }> };
const events = () => [...memory.__aracuyaMemoryEvents.values()];
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let paystack: { email: string; reference: string; amount: number; metadata: object } | null;
let paid: object;
let hubDown: boolean;
const outside: { url: string; body: string }[] = [];
const sentTo = (host: string) => outside.filter((o) => o.url.includes(host)).map((o) => o.body);

beforeEach(() => {
  memory.__aracuyaMemoryEvents.clear();
  outside.length = 0;
  paystack = null;
  session = null;
  paid = {};
  hubDown = false;
  mail.mockClear();
  createSession.mockClear();
  for (const [k, v] of Object.entries({
    BOOKING_CALENDAR_MOCK: "1", PAYSTACK_SECRET_KEY: "sk_test_mock", STRIPE_SECRET_KEY: "sk_test_mock", STRIPE_WEBHOOK_SECRET: "whsec_mock", RESEND_API_KEY: "re_mock",
    ABEIKU_REFERRAL_SECRET: "s", HUB_INGEST_TOKEN: "hub", META_PIXEL_ID: "1", META_CAPI_TOKEN: "t", META_TEST_EVENT_CODE: "TEST1",
    GHL_API_TOKEN: "ghl", GHL_LOCATION_ID: "loc", GHL_SYNC_TEST_BOOKINGS: "on",
  })) vi.stubEnv(k, v);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (input: string | URL, init?: { body?: string }) => {
    const url = String(input);
    if (url.includes("open.er-api.com")) return Response.json({ rates: { GHS: 10 } });
    if (url.includes("/transaction/initialize")) {
      paystack = JSON.parse(init!.body!);
      return Response.json({ status: true, data: { authorization_url: "https://checkout.paystack.com/abc" } });
    }
    if (url.includes("/transaction/verify")) {
      const { email, ...tx } = paystack!;
      return Response.json({ status: true, data: { ...tx, id: 1, status: "success", currency: "GHS", channel: "mobile_money", paid_at: new Date().toISOString(), customer: { email }, ...paid } });
    }
    outside.push({ url, body: init?.body ?? "" });
    if (hubDown && url.includes("hub.clntacq")) return new Response("down", { status: 503 });
    return Response.json({ contact: { id: "c1" }, customFields: [] });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let ip = 0;
const book = (extra: Record<string, unknown>) =>
  POST(new NextRequest("https://aracuya.com/api/booking", {
    method: "POST",
    headers: { "x-nf-client-connection-ip": `10.1.0.${++ip}`, "user-agent": "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile" },
    body: JSON.stringify({ rooms: 1, checkIn: day(60), checkOut: day(62), name: "Ama Mensah", phone: "+233241234567", guests: 2, method: "momo", ...extra }),
  }));
const paystackCalls = () => {
  const raw = JSON.stringify({ event: "charge.success", data: { reference: paystack!.reference } });
  return webhook.POST(new NextRequest("https://aracuya.com/api/paystack/webhook", {
    method: "POST", body: raw, headers: { "x-paystack-signature": createHmac("sha512", "sk_test_mock").update(raw).digest("hex") },
  }));
};
const stripeCalls = (type: string, more: object) => {
  const payload = JSON.stringify({ id: "evt_1", object: "event", type, data: { object: { ...session, ...more } } });
  return stripeWebhook.POST(new NextRequest("https://aracuya.com/api/stripe/webhook", {
    method: "POST", body: payload,
    headers: { "stripe-signature": new Stripe("sk_test_mock").webhooks.generateTestHeaderString({ payload, secret: "whsec_mock" }) },
  }));
};
/** Neither the placeholder, nor its Meta hash, nor an empty email line, anywhere outside the payment provider. */
function expectNoTrace() {
  const everything = JSON.stringify([outside, events(), mail.mock.calls]);
  expect(everything).not.toContain("no-email");
  expect(everything).not.toContain("Email:");
  for (const body of sentTo("graph.facebook")) expect(JSON.parse(body).data[0].user_data).not.toHaveProperty("em");
  for (const body of sentTo("/contacts/upsert")) expect(JSON.parse(body)).not.toHaveProperty("email");
  for (const body of sentTo("hub.clntacq")) expect(JSON.parse(body)).not.toHaveProperty("email");
}

it.each([["missing", {}], ["null", { email: null }], ["empty", { email: "" }], ["spaces", { email: "  " }]])(
  "momo, email %s: Paystack gets the placeholder of this booking, the hold gets none",
  async (_name, extra) => {
    expect((await book({ ...extra, eventId: "IC-ABC123XYZ" })).status).toBe(200);
    expect(paystack!.reference).toMatch(/^ARC-/);
    expect(paystack!.email).toBe(`${paystack!.reference.toLowerCase()}@no-email.aracuya.com`);
    expect(events()).toHaveLength(1);
    expect(events()[0].extendedProperties.private).toMatchObject({ status: "hold", guestEmail: "" });
    expect(sentTo("graph.facebook")).toHaveLength(1); // InitiateCheckout
    expect(sentTo("/contacts/upsert")).toHaveLength(1);
    expectNoTrace();
  }
);

it.each([
  ["card, malformed", { method: "card", email: "ama@gmail" }],
  ["momo, malformed", { email: "ama@gmail" }],
  ["momo, not text", { email: 5 }],
])("%s: refused, nothing held", async (_name, extra) => {
  const res = await book(extra);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "Please enter a valid email" });
  expect(events()).toHaveLength(0);
  expect(paystack).toBeNull();
  expect(createSession).not.toHaveBeenCalled();
});

it.each([false, true])("paid: confirmed everywhere without an email (Siteboard down: %s)", async (down) => {
  hubDown = down;
  await book({});
  // Google may leave out an empty property: a missing one must work the same.
  if (down) delete events()[0].extendedProperties.private.guestEmail;
  expect((await paystackCalls()).status).toBe(200);
  expect(events()[0].extendedProperties.private.status).toBe("confirmed");
  expect(sentTo("graph.facebook")).toHaveLength(1); // Purchase
  expect(sentTo("/contacts/upsert")).toHaveLength(2); // started, confirmed
  expect(sentTo("/tags").at(-1)).toContain("website booking confirmed"); // starts the guest's WhatsApp
  expect(JSON.parse(sentTo("abeiku.com")[0])).toMatchObject({ booking_ref: paystack!.reference, guest_email: null });
  expect(sentTo("hub.clntacq")).toHaveLength(1);
  expect(mail).toHaveBeenCalledTimes(down ? 1 : 0); // the owner's backup, never the guest
  if (down) expect(mail.mock.calls[0][0]).toMatchObject({ to: "harrison@riehle.co" });
  expectNoTrace();
});

it("paid too little, or the hold is gone: the owner's alert shows no email either", async () => {
  await book({});
  paid = { amount: 1 };
  await paystackCalls();
  memory.__aracuyaMemoryEvents.clear();
  await paystackCalls();
  expect(sentTo("hub.clntacq")).toHaveLength(2);
  expect(sentTo("hub.clntacq")[0]).toContain("(no email, +233241234567)");
  expectNoTrace();
});

it("an email that is given still goes everywhere it went", async () => {
  await book({ email: "Ama@Example.com" });
  expect(paystack!.email).toBe("ama@example.com");
  await paystackCalls();
  expect(events()[0].description).toContain("\nEmail: ama@example.com\n");
  expect(JSON.parse(sentTo("hub.clntacq")[0])).toMatchObject({ email: "ama@example.com", message: expect.stringContaining("\nEmail: ama@example.com\n") });
  expect(JSON.parse(sentTo("/contacts/upsert")[1])).toMatchObject({ email: "ama@example.com" });
  expect(JSON.parse(sentTo("graph.facebook")[0]).data[0].user_data).toHaveProperty("em");
});

const cardPaid = (more: object = {}) =>
  stripeCalls("checkout.session.completed", { payment_status: "paid", payment_intent: "pi_1", amount_total: 14000, currency: "usd", customer_details: { email: session!.customer_email }, ...more });

it.each([["missing", {}], ["null", { email: null }], ["empty", { email: "" }]])("card, email %s: Stripe gets the placeholder and no receipt address", async (_name, extra) => {
  expect((await book({ method: "card", eventId: "IC-ABC123XYZ", ...extra })).status).toBe(200);
  expect(session!.customer_email).toBe(`${String(session!.client_reference_id).toLowerCase()}@no-email.aracuya.com`);
  expect(session!.payment_intent_data).not.toHaveProperty("receipt_email");
  expect(JSON.stringify(session!.metadata)).not.toContain("no-email");
  expect(events()[0].extendedProperties.private).toMatchObject({ status: "hold", guestEmail: "" });
  expect(sentTo("graph.facebook")).toHaveLength(1); // InitiateCheckout
  expectNoTrace();
});

it("card without an email, paid: confirmed everywhere, and the guest's WhatsApp starts", async () => {
  await book({ method: "card" });
  expect((await cardPaid()).status).toBe(200);
  expect(events()[0].extendedProperties.private.status).toBe("confirmed");
  expect(sentTo("graph.facebook")).toHaveLength(1); // Purchase
  expect(sentTo("/contacts/upsert").map((b) => JSON.parse(b).phone)).toEqual(["+233241234567", "+233241234567"]);
  expect(sentTo("/tags").at(-1)).toContain("website booking confirmed");
  expect(JSON.parse(sentTo("abeiku.com")[0])).toMatchObject({ guest_email: null, guest_phone: "+233241234567" });
  expect(sentTo("hub.clntacq")).toHaveLength(1);
  expect(mail).not.toHaveBeenCalled();
  expectNoTrace();
});

it("card without an email on live keys: the pay link still goes to the guest's WhatsApp", async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_mock");
  vi.stubEnv("FORM_WHATSAPP", "on");
  await book({ method: "card" });
  await Promise.all(waiting);
  const [message] = sentTo("form-message").map((b) => JSON.parse(b));
  expect(message).toMatchObject({ phone: "233241234567", name: "Ama" });
  expectNoTrace();
});

it("card without an email: expired frees the dates, unpaid changes nothing, a lost hold alerts without an email", async () => {
  await book({ method: "card" });
  await stripeCalls("checkout.session.completed", { payment_status: "unpaid" });
  expect(events()[0].extendedProperties.private.status).toBe("hold");
  await stripeCalls("checkout.session.expired", { payment_status: "unpaid" });
  expect(events().filter((e) => e.extendedProperties.private.status === "hold")).toHaveLength(0);
  memory.__aracuyaMemoryEvents.clear();
  await cardPaid();
  expect(sentTo("hub.clntacq")).toHaveLength(1);
  expect(sentTo("hub.clntacq")[0]).toContain("(no email, +233241234567)");
  expectNoTrace();
});

it("card with an email: Stripe gets it, with the receipt", async () => {
  await book({ method: "card", email: "Ama@Example.com" });
  expect(session).toMatchObject({ customer_email: "ama@example.com", payment_intent_data: { receipt_email: "ama@example.com" } });
});

it("Stripe refuses: the dates are free again", async () => {
  createSession.mockRejectedValueOnce(new Error("stripe down"));
  expect((await book({ method: "card" })).status).toBe(502);
  expect(events().filter((e) => e.extendedProperties.private.status === "hold")).toHaveLength(0);
  expectNoTrace();
});
