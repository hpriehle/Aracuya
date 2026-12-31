// The four bot calls end to end on the in-memory calendar, with Paystack, Stripe and Abeiku answered here.

import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Session = { id: string; url: string | null; status: string; payment_status: string; amount_total: number; currency: string; expires_at: number; metadata: Record<string, string>; customer_email: string; payment_intent: string };
const sessions = new Map<string, Session>();
const stripe = {
  create: vi.fn(async (a: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const s: Session = {
      id: `cs_test_${sessions.size + 1}`, url: `https://checkout.stripe.com/${sessions.size + 1}`, status: "open", payment_status: "unpaid",
      amount_total: a.line_items[0].price_data.unit_amount, currency: "usd", expires_at: a.expires_at, metadata: a.metadata,
      customer_email: a.customer_email, payment_intent: "pi_1",
    };
    sessions.set(s.id, s);
    return s;
  }),
  retrieve: vi.fn(async (id: string) => ({ ...sessions.get(id)! })),
  expire: vi.fn(async (id: string) => {
    if (sessions.get(id)!.status !== "open") throw new Error("not open");
    sessions.get(id)!.status = "expired";
  }),
};
vi.mock("@/lib/payments/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/payments/stripe")>()),
  getStripe: () => ({ checkout: { sessions: stripe } }),
}));

const hold = await import("./hold/route");
const cancel = await import("./cancel/route");
const status = await import("./status/route");
const availability = await import("./availability/route");
const site = await import("../booking/route");
const webhook = await import("../paystack/webhook/route");
const { finalizeStripeSession } = await import("@/lib/booking/confirm");

const SECRET = "made-up-bot-secret-123";
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Paystack's transactions, and every call to another outside service. */
const txs = new Map<string, any>(); // eslint-disable-line @typescript-eslint/no-explicit-any
const outside: { url: string; body: string }[] = [];
let verifyDown = false;
let initializeDown = false;
let onVerify: (() => void) | null = null;

const memory = globalThis as unknown as { __aracuyaMemoryEvents: Map<string, any>; __aracuyaMemoryDeleted: Map<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
const eventOf = (ref: string) => [...memory.__aracuyaMemoryEvents.values()].find((e) => e.extendedProperties.private.bookingId === ref);
const holds = () => [...memory.__aracuyaMemoryEvents.values()].filter((e) => e.extendedProperties.private.status === "hold");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  memory.__aracuyaMemoryEvents.clear();
  memory.__aracuyaMemoryDeleted.clear();
  sessions.clear();
  txs.clear();
  outside.length = 0;
  verifyDown = initializeDown = false;
  onVerify = null;
  vi.stubEnv("BOT_API_SECRET", SECRET);
  vi.stubEnv("BOOKING_CALENDAR_MOCK", "1");
  vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_test_mock");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_mock");
  vi.stubEnv("ABEIKU_REFERRAL_SECRET", "abeiku-secret");
  vi.stubEnv("HUB_INGEST_TOKEN", "hub");
  vi.stubEnv("FORM_WHATSAPP", "on");
  vi.stubEnv("META_PIXEL_ID", "1");
  vi.stubEnv("META_CAPI_TOKEN", "t");
  vi.stubEnv("META_TEST_EVENT_CODE", "TEST1");
  vi.stubEnv("GHL_API_TOKEN", "ghl");
  vi.stubEnv("GHL_LOCATION_ID", "loc");
  vi.stubEnv("GHL_SYNC_TEST_BOOKINGS", "on");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (input: string | URL, init?: { body?: string }) => {
    const url = new URL(String(input));
    if (url.hostname === "open.er-api.com") return Response.json({ rates: { GHS: 10 } });
    if (url.hostname !== "api.paystack.co") {
      outside.push({ url: String(url), body: init?.body ?? "" });
      return Response.json({ contact: { id: "c1" }, customFields: [] });
    }
    if (url.pathname === "/transaction/initialize") {
      if (initializeDown) return Response.json({ status: false, message: "down" }, { status: 500 });
      const b = JSON.parse(init!.body!);
      txs.set(b.reference, { id: 1, status: "abandoned", reference: b.reference, amount: b.amount, currency: "GHS", channel: "mobile_money", paid_at: null, customer: { email: b.email }, metadata: b.metadata, started: false });
      return Response.json({ status: true, data: { authorization_url: `https://checkout.paystack.com/${b.reference}` } });
    }
    if (verifyDown) return Response.json({ status: false, message: "down" }, { status: 500 });
    const tx = txs.get(url.pathname.split("/").pop()!);
    const answer = tx?.started
      ? Response.json({ status: true, data: tx })
      : Response.json({ status: false, message: "Transaction reference not found" }, { status: 400 });
    onVerify?.();
    return answer;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const request = (path: string, body?: unknown, auth: string | null = `Bearer ${SECRET}`) =>
  new NextRequest(`https://aracuya.com/api/bot/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { host: "aracuya.com", ...(auth ? { authorization: auth } : {}), cookie: "aracuya_price=test; aracuya_ref=Partner" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const read = async (res: Response) => ({ code: res.status, body: await res.json() });

let n = 0;
const guest = (extra: Record<string, unknown> = {}) => ({
  idempotency_key: `wamid.key-${++n}==`, rooms: 1, checkIn: day(60), checkOut: day(62),
  name: "Ama Mensah", phone: `23324${String(1000000 + n)}`, guests: 2, method: "momo", ...extra,
});
const doHold = async (g: Record<string, unknown>) => read(await hold.POST(request("hold", g)));
const doCancel = async (bookingId: string) => read(await cancel.POST(request("cancel", { bookingId })));
const doStatus = async (bookingId: string) => read(await status.GET(request(`status?bookingId=${bookingId}`)));
const pay = (ref: string, extra = {}) => Object.assign(txs.get(ref), { started: true, status: "success", paid_at: new Date().toISOString() }, extra);
const paystackCalls = (ref: string) => {
  const raw = JSON.stringify({ event: "charge.success", data: { reference: ref } });
  return webhook.POST(new NextRequest("https://aracuya.com/api/paystack/webhook", {
    method: "POST", body: raw, headers: { "x-paystack-signature": createHmac("sha512", "sk_test_mock").update(raw).digest("hex") },
  }));
};

describe("the secret", () => {
  const all = (auth: string | null) => [
    availability.GET(request(`availability?checkIn=${day(60)}&checkOut=${day(62)}`, undefined, auth)),
    hold.POST(request("hold", guest(), auth)),
    cancel.POST(request("cancel", { bookingId: "ARC-00000000" }, auth)),
    status.GET(request("status?bookingId=ARC-00000000", undefined, auth)),
  ];
  it("wrong or missing: 401 on every call, and nothing is held", async () => {
    for (const auth of [null, "Bearer nope", SECRET]) {
      for (const res of await Promise.all(all(auth))) expect(res.status).toBe(401);
    }
    expect(holds()).toHaveLength(0);
  });
  it("not set, or too short to be one: 503 on every call", async () => {
    for (const value of ["", "short"]) {
      vi.stubEnv("BOT_API_SECRET", value);
      for (const res of await Promise.all(all(`Bearer ${value}`))) expect(res.status).toBe(503);
    }
  });
});

describe("availability", () => {
  it("gives every tier with the base price, also with a price-test cookie", async () => {
    const { code, body } = await read(await availability.GET(request(`availability?checkIn=${day(60)}&checkOut=${day(62)}`)));
    expect(code).toBe(200);
    expect(body).toEqual({
      checkIn: day(60), checkOut: day(62), nights: 2, currency: "GHS",
      tiers: [
        { rooms: 1, label: "1 Room", available: true, nightlyGhs: 700, totalGhs: 1400 },
        { rooms: 2, label: "2 Rooms", available: true, nightlyGhs: 1350, totalGhs: 2700 },
        { rooms: 3, label: "Entire House", available: true, nightlyGhs: 2000, totalGhs: 4000 },
      ],
    });
  });
  it("one party a night: one room taken closes every tier", async () => {
    await doHold(guest());
    const { body } = await read(await availability.GET(request(`availability?checkIn=${day(61)}&checkOut=${day(63)}`)));
    expect(body.tiers.map((t: { available: boolean }) => t.available)).toEqual([false, false, false]);
  });
  it("bad dates: 400", async () => {
    expect((await read(await availability.GET(request("availability?checkIn=x&checkOut=y")))).code).toBe(400);
    expect((await read(await availability.GET(request(`availability?checkIn=${day(-2)}&checkOut=${day(1)}`)))).code).toBe(400);
  });
});

describe("hold", () => {
  it("momo: a 30-minute hold, the Paystack page, and the source on the booking", async () => {
    const { code, body } = await doHold(guest());
    expect(code).toBe(200);
    expect(body).toEqual({
      bookingId: expect.stringMatching(/^ARC-[0-9A-F]{8}$/), rooms: 1, checkIn: day(60), checkOut: day(62),
      payUrl: `https://checkout.paystack.com/${body.bookingId}`, totalGhs: 1400, currency: "GHS", amount: 1400, expiresAt: expect.any(String),
    });
    expect((Date.parse(body.expiresAt) - Date.now()) / 60_000).toBeCloseTo(30, 1);
    const event = eventOf(body.bookingId);
    expect(event.description).toContain("Source: whatsapp_bot");
    expect(event.extendedProperties.private).toMatchObject({ utm_source: "whatsapp_bot", guestEmail: "", source: "aracuya-site" });
    expect(txs.get(body.bookingId).metadata).toMatchObject({ source: "whatsapp_bot" });
    expect(txs.get(body.bookingId).metadata).not.toHaveProperty("refCode");
  });

  it("card: the Stripe page in USD, open 30 minutes", async () => {
    const { body } = await doHold(guest({ method: "card", email: "Ama@Example.com" }));
    expect(body).toMatchObject({ payUrl: "https://checkout.stripe.com/1", totalGhs: 1400, currency: "USD", amount: 140 });
    expect((Date.parse(body.expiresAt) - Date.now()) / 60_000).toBeCloseTo(30, 0);
    expect(stripe.create.mock.lastCall![0]).toMatchObject({ customer_email: "ama@example.com", payment_intent_data: { receipt_email: "ama@example.com" } });
  });

  it("charges and describes the stay exactly like the site", async () => {
    const siteBook = (method: string) => site.POST(new NextRequest("https://aracuya.com/api/booking", {
      method: "POST", headers: { host: "aracuya.com" },
      body: JSON.stringify({ ...guest({ method, email: "a@b.co", phone: "+233241234567", checkIn: day(80), checkOut: day(82) }) }),
    }));
    // The parts of a payment page that differ per booking.
    const same = (v: unknown, ref: string) => JSON.parse(JSON.stringify(v).replaceAll(ref, "REF").replace(/e=[0-9a-f]+/g, "e=E"), (k, x) =>
      ["eventId", "source", "expires_at", "guestPhone", "started"].includes(k) ? undefined : x);

    await siteBook("card");
    const siteCard = stripe.create.mock.lastCall![0];
    const siteCardRef = siteCard.client_reference_id;
    memory.__aracuyaMemoryEvents.clear();
    const botCard = (await doHold(guest({ method: "card", email: "a@b.co", phone: "+233241234567", checkIn: day(80), checkOut: day(82) }))).body.bookingId;
    expect(same(stripe.create.mock.lastCall![0], botCard)).toEqual(same(siteCard, siteCardRef));

    memory.__aracuyaMemoryEvents.clear();
    await siteBook("momo");
    const [siteRef, siteTx] = [...txs][0];
    memory.__aracuyaMemoryEvents.clear();
    const botRef = (await doHold(guest({ email: "a@b.co", phone: "+233241234567", checkIn: day(80), checkOut: day(82) }))).body.bookingId;
    expect(same(txs.get(botRef), botRef)).toEqual(same(siteTx, siteRef));
  });

  it("never triggers the site's form message", async () => {
    await doHold(guest());
    expect(outside.some((o) => o.url.includes("form-message"))).toBe(false);
  });

  it("the same key again: the same booking and page, one hold", async () => {
    for (const method of ["momo", "card"]) {
      const g = guest({ method, checkIn: day(method === "momo" ? 60 : 70), checkOut: day(method === "momo" ? 61 : 71) });
      const first = await doHold(g);
      expect(await doHold(g)).toEqual(first);
    }
    expect(holds()).toHaveLength(2);
    expect(sessions.size).toBe(1);
  });

  it("the same key twice at the same moment: one hold, both get the same page", async () => {
    const g = guest();
    const [a, b] = await Promise.all([doHold(g), doHold(g)]);
    expect(a.code).toBe(200);
    expect(b).toEqual(a);
    expect(holds()).toHaveLength(1);
  });

  it("a key whose hold is over never holds again", async () => {
    const g = guest();
    const { body } = await doHold(g);
    await doCancel(body.bookingId);
    expect(await doHold(g)).toMatchObject({ code: 409, body: { code: "key_used", bookingId: body.bookingId, status: "released" } });
    expect(holds()).toHaveLength(0);
  });

  it("a key of another phone: 409, and nothing of that booking is shown", async () => {
    const g = guest();
    await doHold(g);
    const { code, body } = await doHold({ ...g, phone: "+447700900123" });
    expect(code).toBe(409);
    expect(body).toEqual({ error: expect.any(String), code: "key_conflict" });
  });

  it("dates taken: 409 sold_out", async () => {
    await doHold(guest());
    expect(await doHold(guest({ rooms: 1 }))).toMatchObject({ code: 409, body: { code: "sold_out" } });
    expect(holds()).toHaveLength(1);
  });

  it("a second hold of one phone replaces the first, also on overlapping nights", async () => {
    const phone = "+233 24 999 0001";
    const first = (await doHold(guest({ phone, method: "card" }))).body;
    const second = await doHold(guest({ phone: "233249990001", checkIn: day(61), checkOut: day(64), rooms: 3, guests: 5 }));
    expect(second.code).toBe(200);
    expect(holds()).toHaveLength(1);
    expect(sessions.get("cs_test_1")!.status).toBe("expired");
    expect((await doStatus(first.bookingId)).body.status).toBe("released");
  });

  it("the new dates are taken: the guest keeps the hold they had", async () => {
    await doHold(guest({ checkIn: day(90), checkOut: day(91) }));
    const mine = (await doHold(guest({ phone: "+233249990002" }))).body;
    expect((await doHold(guest({ phone: "+233249990002", checkIn: day(90), checkOut: day(92) }))).body.code).toBe("sold_out");
    expect((await doStatus(mine.bookingId)).body.status).toBe("hold");
  });

  it("the old hold turns out paid: it stays, and no new one is made", async () => {
    const phone = "+233249990003";
    const { bookingId } = (await doHold(guest({ phone }))).body;
    pay(bookingId);
    expect(await doHold(guest({ phone, checkIn: day(70), checkOut: day(71) }))).toMatchObject({ code: 409, body: { code: "already_paid", bookingId } });
    expect(holds()).toHaveLength(1);
  });

  it("two different requests of one phone at the same moment leave one hold", async () => {
    const phone = "+233249990004";
    const answers = await Promise.all([doHold(guest({ phone })), doHold(guest({ phone, checkIn: day(70), checkOut: day(71) }))]);
    expect(holds()).toHaveLength(1);
    expect(answers.filter((a) => a.code === 200)).toHaveLength(1);
  });

  it("the payment page can't be made: 502 and the dates are free again", async () => {
    initializeDown = true;
    expect((await doHold(guest())).code).toBe(502);
    expect(holds()).toHaveLength(0);
  });

  it("no Paystack key: 503 before anything is held", async () => {
    vi.stubEnv("PAYSTACK_SECRET_KEY", "");
    expect((await doHold(guest())).code).toBe(503);
    expect(holds()).toHaveLength(0);
  });

  it.each([
    ["no key", { idempotency_key: undefined }], ["short key", { idempotency_key: "abc" }], ["rooms", { rooms: 4 }], ["rooms as text", { rooms: "1" }],
    ["past", { checkIn: day(-1) }], ["order", { checkOut: day(60) }], ["name", { name: "A" }], ["local phone", { phone: "0241234567" }],
    ["too many guests", { guests: 3 }], ["guests as text", { guests: "2" }], ["email", { email: "nope" }], ["method", { method: "cash" }],
  ])("bad input (%s): 400", async (_what, extra) => {
    expect(await doHold(guest(extra))).toMatchObject({ code: 400, body: { code: "invalid" } });
    expect(holds()).toHaveLength(0);
  });

  it("one phone is limited, many guests of one caller are not", async () => {
    const same = guest();
    for (let i = 0; i < 10; i++) expect((await doHold(same)).code).toBe(200);
    expect(await doHold(same)).toMatchObject({ code: 429, body: { code: "rate_limited" } });
    for (let i = 0; i < 40; i++) expect((await doHold(guest({ checkIn: day(100 + i), checkOut: day(101 + i) }))).code).toBe(200);
  });
});

describe("cancel", () => {
  it("frees the dates and closes the card page; again gives the same answer", async () => {
    const { bookingId } = (await doHold(guest({ method: "card" }))).body;
    expect(await doCancel(bookingId)).toEqual({ code: 200, body: { bookingId, status: "released" } });
    expect(sessions.get("cs_test_1")!.status).toBe("expired");
    expect(holds()).toHaveLength(0);
    expect(await doCancel(bookingId)).toEqual({ code: 200, body: { bookingId, status: "released" } });
  });

  it("a confirmed booking stays: 409", async () => {
    const { bookingId } = (await doHold(guest())).body;
    pay(bookingId);
    await paystackCalls(bookingId);
    expect(await doCancel(bookingId)).toMatchObject({ code: 409, body: { code: "already_paid", status: "confirmed" } });
    expect(eventOf(bookingId).extendedProperties.private.status).toBe("confirmed");
  });

  it("paid but not confirmed yet: 409, the hold stays and still confirms", async () => {
    const { bookingId } = (await doHold(guest())).body;
    pay(bookingId);
    expect(await doCancel(bookingId)).toMatchObject({ code: 409, body: { code: "already_paid", status: "hold" } });
    await paystackCalls(bookingId);
    expect((await doStatus(bookingId)).body.status).toBe("confirmed");
  });

  it("momo paid just after the check: says the money was taken", async () => {
    const { bookingId } = (await doHold(guest())).body;
    onVerify = () => { onVerify = null; pay(bookingId); };
    expect(await doCancel(bookingId)).toMatchObject({ code: 409, body: { code: "already_paid", status: "paid_not_confirmed" } });
  });

  it("card paid while the page is being closed: 409, the hold stays", async () => {
    const { bookingId } = (await doHold(guest({ method: "card" }))).body;
    stripe.expire.mockImplementationOnce(async (id) => {
      Object.assign(sessions.get(id)!, { status: "complete", payment_status: "paid" });
      throw new Error("not open");
    });
    expect(await doCancel(bookingId)).toMatchObject({ code: 409, body: { code: "already_paid" } });
    expect(holds()).toHaveLength(1);
  });

  it("Paystack can't say whether it is paid: 502, the hold stays", async () => {
    const { bookingId } = (await doHold(guest())).body;
    verifyDown = true;
    expect((await doCancel(bookingId)).code).toBe(502);
    expect(holds()).toHaveLength(1);
  });

  it("a site booking can't be read or cancelled", async () => {
    await site.POST(new NextRequest("https://aracuya.com/api/booking", {
      method: "POST", headers: { host: "aracuya.com" }, body: JSON.stringify(guest({ email: "a@b.co", phone: "+233241234567" })),
    }));
    const ref = holds()[0].extendedProperties.private.bookingId;
    expect((await doCancel(ref)).code).toBe(404);
    expect((await doStatus(ref)).code).toBe(404);
    expect(holds()).toHaveLength(1);
  });
});

describe("status", () => {
  it("hold, then confirmed", async () => {
    const { bookingId } = (await doHold(guest())).body;
    expect((await doStatus(bookingId)).body).toEqual({ bookingId, status: "hold" });
    pay(bookingId);
    await paystackCalls(bookingId);
    expect((await doStatus(bookingId)).body.status).toBe("confirmed");
  });

  it("expired after 30 minutes, also once the sweep deleted the hold", async () => {
    const { bookingId } = (await doHold(guest())).body;
    vi.setSystemTime(Date.now() + 31 * 60_000);
    expect((await doStatus(bookingId)).body.status).toBe("expired");
    const { releaseHold } = await import("@/lib/booking/calendar");
    await releaseHold(eventOf(bookingId).id);
    expect((await doStatus(bookingId)).body.status).toBe("expired");
  });

  it("paid_not_confirmed: late, too little, or after a cancel", async () => {
    const late = (await doHold(guest())).body.bookingId;
    vi.setSystemTime(Date.now() + 31 * 60_000);
    pay(late);
    await paystackCalls(late);
    expect((await doStatus(late)).body.status).toBe("paid_not_confirmed");

    const little = (await doHold(guest({ checkIn: day(70), checkOut: day(71) }))).body.bookingId;
    pay(little, { amount: 100 });
    await paystackCalls(little);
    expect((await doStatus(little)).body.status).toBe("paid_not_confirmed");

    const gone = (await doHold(guest({ checkIn: day(75), checkOut: day(76) }))).body.bookingId;
    await doCancel(gone);
    pay(gone);
    expect((await doStatus(gone)).body.status).toBe("paid_not_confirmed");
  });

  it("unknown id 404, malformed id 400, Paystack down 502", async () => {
    expect((await doStatus("ARC-FFFFFFFF")).code).toBe(404);
    expect((await doStatus("nope")).code).toBe(400);
    const { bookingId } = (await doHold(guest())).body;
    verifyDown = true;
    expect((await doStatus(bookingId)).code).toBe(502);
  });
});

describe("the placeholder email stays with the payment provider", () => {
  it("momo: unique per booking there, and nowhere else (GHL, Meta, Siteboard, Abeiku), also in the alerts", async () => {
    const a = (await doHold(guest())).body.bookingId;
    const b = (await doHold(guest({ checkIn: day(70), checkOut: day(71) }))).body.bookingId;
    expect(txs.get(a).customer.email).toBe(`${a.toLowerCase()}@no-email.aracuya.com`);
    expect(txs.get(b).customer.email).not.toBe(txs.get(a).customer.email);
    pay(a);
    await paystackCalls(a);
    pay(b, { amount: 1 });
    await paystackCalls(b);
    for (const host of ["leadconnector", "graph.facebook", "hub.clntacq", "abeiku.com"]) expect(outside.some((o) => o.url.includes(host)), host).toBe(true);
    expect(JSON.stringify(outside)).not.toContain("no-email");
    expect(JSON.stringify([...memory.__aracuyaMemoryEvents.values()])).not.toContain("no-email");

    const report = JSON.parse(outside.find((o) => o.url.includes("abeiku.com"))!.body);
    expect(report).toMatchObject({ booking_ref: a, guest_email: null, source: "whatsapp_bot", amount_paid: 1400 });
    const upsert = JSON.parse(outside.find((o) => o.url.includes("upsert"))!.body);
    expect(upsert).not.toHaveProperty("email");
    expect(outside.find((o) => o.url.includes("graph.facebook"))!.body).toContain('"action_source":"chat"');
  });

  it("card: no receipt address, and the report has no email", async () => {
    const { bookingId } = (await doHold(guest({ method: "card" }))).body;
    expect(stripe.create.mock.lastCall![0].customer_email).toBe(`${bookingId.toLowerCase()}@no-email.aracuya.com`);
    expect(stripe.create.mock.lastCall![0].payment_intent_data).not.toHaveProperty("receipt_email");
    const session = Object.assign(sessions.get("cs_test_1")!, { status: "complete", payment_status: "paid" });
    await finalizeStripeSession(session as never);
    expect((await doStatus(bookingId)).body.status).toBe("confirmed");
    expect(JSON.stringify(outside)).not.toContain("no-email");
    expect(JSON.parse(outside.find((o) => o.url.includes("abeiku.com"))!.body)).toMatchObject({ guest_email: null, source: "whatsapp_bot" });
  });
});
