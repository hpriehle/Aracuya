// Every paid booking is reported to Abeiku (ref_code null when there is none),
// and Abeiku being down never stops the booking from confirming.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const confirmBooking = vi.fn();
const ghlBookingConfirmed = vi.fn(async () => {});
const sendBookingEmails = vi.fn(async () => {});

const getEvent = vi.fn();
const releaseHold = vi.fn(async (_id: string) => {});
// Payments after the hold ran out are tested with the real calendar.ts, in calendar.test.ts.
vi.mock("./calendar", () => ({
  confirmBooking, getEvent, getEventOrDeleted: getEvent, releaseHold,
  holdEnd: (p: Record<string, string>) => Date.parse(p.expiresAt),
}));
const sendOwnerAlert = vi.fn(async (..._args: unknown[]) => {});
vi.mock("./email", () => ({ sendBookingEmails, sendOwnerAlert }));
vi.mock("./ghl-booking", () => ({ ghlBookingConfirmed }));
vi.mock("@/lib/payments/stripe", () => ({ isStripeTestMode: () => true }));
const sendMetaPurchase = vi.fn(async () => {});
vi.mock("@/lib/meta/capi", () => ({ sendMetaPurchase }));

const { finalizePaystackTransaction, finalizeStripeSession, settleUnpaidPaystack } = await import("./confirm");

const PROPS = { bookingId: "ARC-1A2B3C4D", status: "confirmed" };

function session(meta: Record<string, string> = {}): Stripe.Checkout.Session {
  return {
    id: "cs_test_1",
    payment_status: "paid",
    payment_intent: "pi_1",
    amount_total: 5975,
    currency: "usd",
    customer_email: "ama@example.com",
    metadata: {
      bookingId: "ARC-1A2B3C4D",
      eventId: "evt_1",
      checkIn: "2027-03-15",
      checkOut: "2027-03-16",
      nights: "1",
      totalGhs: "700",
      ghsPerUsd: "11.716",
      rooms: "2",
      roomsLabel: "2 Rooms",
      guestName: "Ama Mensah",
      guestPhone: "+233 24 000 0000",
      guests: "3",
      refCode: "Carmens-Travels",
      ...meta,
    },
  } as unknown as Stripe.Checkout.Session;
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
  confirmBooking.mockResolvedValue({ newlyConfirmed: true, props: PROPS });
  process.env.ABEIKU_REFERRAL_SECRET = "test-secret";
  delete process.env.ABEIKU_REFERRAL_URL;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("finalizeStripeSession → Meta", () => {
  it("sends one Purchase with the amount charged, only when newly confirmed", async () => {
    sendMetaPurchase.mockClear();
    await finalizeStripeSession(session());
    expect(sendMetaPurchase).toHaveBeenCalledTimes(1);
    expect(sendMetaPurchase).toHaveBeenCalledWith(PROPS, { value: 59.75, currency: "USD", test: true });

    confirmBooking.mockResolvedValue({ newlyConfirmed: false, props: PROPS });
    await finalizeStripeSession(session());
    expect(sendMetaPurchase).toHaveBeenCalledTimes(1);
  });
});

describe("finalizeStripeSession → Abeiku", () => {
  it("POSTs the agreed report when it confirms a paid booking with a ref code", async () => {
    expect(await finalizeStripeSession(session())).toEqual(PROPS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://abeiku.com/api/public/referral/aracuya/booking");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer test-secret");
    expect(init.headers["Content-Type"]).toBe("application/json");
    const body = JSON.parse(init.body);
    expect(body).toEqual({
      event: "paid",
      booking_ref: "ARC-1A2B3C4D",
      ref_code: "Carmens-Travels",
      check_in: "2027-03-15",
      check_out: "2027-03-16",
      nights: 1,
      room_total_usd: 59.75,
      total_ghs: 700,
      ghs_per_usd: 11.716,
      amount_paid: 59.75,
      currency: "usd",
      paid_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      guest_name: "Ama Mensah",
      guest_email: "ama@example.com",
      guest_phone: "+233 24 000 0000",
      room: { id: "2", name: "2 Rooms" },
      rooms_count: 2,
      guests: 3,
      source: null,
    });
    expect(ghlBookingConfirmed).toHaveBeenCalled();
    expect(sendBookingEmails).toHaveBeenCalled();
  });

  it("uses ABEIKU_REFERRAL_URL when set", async () => {
    process.env.ABEIKU_REFERRAL_URL = "http://localhost:4000/hook";
    await finalizeStripeSession(session());
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:4000/hook");
  });

  it("does not report on the second call (already confirmed)", async () => {
    confirmBooking.mockResolvedValue({ newlyConfirmed: false, props: PROPS });
    expect(await finalizeStripeSession(session())).toEqual(PROPS);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a booking without a ref code, with ref_code null", async () => {
    const { refCode: _drop, ...noRef } = session().metadata!;
    await finalizeStripeSession({ ...session(), metadata: noRef } as Stripe.Checkout.Session);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.ref_code).toBeNull();
    expect(body.booking_ref).toBe("ARC-1A2B3C4D");
    expect(body.guest_name).toBe("Ama Mensah");
    expect(body.room).toEqual({ id: "2", name: "2 Rooms" });
  });

  it("an empty ref code is also sent as null", async () => {
    await finalizeStripeSession(session({ refCode: "" }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).ref_code).toBeNull();
  });

  it("Entire House: room id 3; email falls back to what the guest typed at Stripe", async () => {
    const s = session({ rooms: "3", roomsLabel: "Entire House" });
    await finalizeStripeSession({
      ...s,
      customer_email: null,
      customer_details: { email: "kofi@example.com" },
    } as unknown as Stripe.Checkout.Session);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.room).toEqual({ id: "3", name: "Entire House" });
    expect(body.rooms_count).toBe(3);
    expect(body.guest_email).toBe("kofi@example.com");
  });

  it("missing guest and room fields are null, never invented", async () => {
    const { rooms, roomsLabel, guestName, guestPhone, guests, ...rest } = session().metadata!;
    void [rooms, roomsLabel, guestName, guestPhone, guests];
    await finalizeStripeSession({ ...session(), customer_email: null, metadata: rest } as Stripe.Checkout.Session);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({
      guest_name: null,
      guest_email: null,
      guest_phone: null,
      room: null,
      rooms_count: null,
      guests: null,
    });
  });

  it("never logs the guest's email or phone when Abeiku fails", async () => {
    fetchMock.mockResolvedValue(new Response("bad email ama@example.com phone +233 24 000 0000", { status: 422 }));
    await finalizeStripeSession(session());
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).not.toContain("ama@example.com");
    expect(logged).not.toContain("+233");
  });

  it("skips silently when ABEIKU_REFERRAL_SECRET is unset", async () => {
    delete process.env.ABEIKU_REFERRAL_SECRET;
    expect(await finalizeStripeSession(session())).toEqual(PROPS);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("does not report unpaid sessions", async () => {
    await finalizeStripeSession({ ...session(), payment_status: "unpaid" } as Stripe.Checkout.Session);
    expect(confirmBooking).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Abeiku down (network error): booking still confirms, error logged", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expect(await finalizeStripeSession(session())).toEqual(PROPS);
    expect(sendBookingEmails).toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith("[referral] Abeiku report failed", "ARC-1A2B3C4D", expect.any(TypeError));
  });

  it("Abeiku returns 500: booking still confirms, error logged", async () => {
    fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
    expect(await finalizeStripeSession(session())).toEqual(PROPS);
    expect(console.error).toHaveBeenCalledWith("[referral] Abeiku report failed", "ARC-1A2B3C4D", 500);
  });

  it("Abeiku hangs: gives up after 5s and the booking still confirms", async () => {
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)))
    );
    const t0 = Date.now();
    expect(await finalizeStripeSession(session())).toEqual(PROPS);
    const took = Date.now() - t0;
    expect(took).toBeGreaterThanOrEqual(4900);
    expect(took).toBeLessThan(6500);
    expect(console.error).toHaveBeenCalled();
  }, 10_000);
});

describe("finalizePaystackTransaction", () => {
  const hold = (over: Record<string, string> = {}) => ({
    extendedProperties: {
      private: {
        bookingId: "ARC-1A2B3C4D",
        status: "hold",
        totalGhs: "700",
        expiresAt: "2027-01-01T10:30:00Z",
        ...over,
      },
    },
  });
  const tx = (over: Record<string, unknown> = {}, meta: Record<string, string> = {}) => ({
    id: 1,
    status: "success",
    reference: "ARC-1A2B3C4D",
    amount: 70000,
    currency: "GHS",
    channel: "mobile_money",
    paid_at: "2027-01-01T10:05:00Z",
    customer: { email: "ama@example.com" },
    metadata: { ...session().metadata, ...meta },
    ...over,
  });

  afterEach(() => vi.useRealTimers());
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T10:06:00Z") }); // the hold is still running
    getEvent.mockReset();
    getEvent.mockResolvedValue(hold());
    confirmBooking.mockClear();
    ghlBookingConfirmed.mockClear();
    sendBookingEmails.mockClear();
    sendOwnerAlert.mockClear();
    sendMetaPurchase.mockClear();
  });

  it("confirms a paid MoMo booking: calendar, GHL tag, guest notices, one Meta Purchase and the Abeiku report, in GH₵", async () => {
    expect(await finalizePaystackTransaction(tx())).toEqual(PROPS);
    expect(confirmBooking).toHaveBeenCalledWith("evt_1", {
      paymentRef: "ARC-1A2B3C4D",
      paidLabel: "GH₵700 by mobile money (test)",
    });
    expect(ghlBookingConfirmed).toHaveBeenCalledTimes(1);
    expect(sendBookingEmails).toHaveBeenCalledTimes(1);
    // Same shape as the Stripe Purchase: the booking (its id is the event id) + value, currency, test.
    expect(sendMetaPurchase).toHaveBeenCalledTimes(1);
    expect(sendMetaPurchase).toHaveBeenCalledWith(PROPS, { value: 700, currency: "GHS", test: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer test-secret");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      event: "paid",
      booking_ref: "ARC-1A2B3C4D",
      ref_code: "Carmens-Travels",
      check_in: "2027-03-15",
      check_out: "2027-03-16",
      nights: 1,
      room_total_usd: 59.75,
      total_ghs: 700,
      ghs_per_usd: 11.716,
      amount_paid: 700,
      currency: "ghs",
      paid_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      guest_name: "Ama Mensah",
      guest_email: "ama@example.com",
      guest_phone: "+233 24 000 0000",
      room: { id: "2", name: "2 Rooms" },
      rooms_count: 2,
      guests: 3,
      source: null,
    });
  });

  // Price test: the hold carries the arm's total (2 nights × GH₵800), and that is what must have been paid.
  it("a test-arm booking paid in full: Purchase and the Abeiku report carry the arm's price", async () => {
    getEvent.mockResolvedValue(hold({ totalGhs: "1600" }));
    expect(await finalizePaystackTransaction(tx({ amount: 160000 }, { totalGhs: "1600" }))).toEqual(PROPS);
    expect(sendMetaPurchase).toHaveBeenCalledWith(PROPS, { value: 1600, currency: "GHS", test: true });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ total_ghs: 1600, amount_paid: 1600 });
  });

  it("no ref code and no exchange rate: ref_code and room_total_usd are null", async () => {
    await finalizePaystackTransaction(tx({}, { refCode: "", ghsPerUsd: "" }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      ref_code: null,
      room_total_usd: null,
      ghs_per_usd: null,
      total_ghs: 700,
    });
  });

  it("reads metadata Paystack returns JSON-encoded", async () => {
    await finalizePaystackTransaction(tx({ metadata: JSON.stringify(session().metadata) }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).ref_code).toBe("Carmens-Travels");
  });

  it("already confirmed (webhook and confirmation page both run): no second Purchase, report or email", async () => {
    getEvent.mockResolvedValue(hold({ status: "confirmed" }));
    expect(await finalizePaystackTransaction(tx())).toMatchObject({ status: "confirmed" });
    expect(confirmBooking).not.toHaveBeenCalled();
    expect(sendBookingEmails).not.toHaveBeenCalled();
    expect(sendMetaPurchase).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("two deliveries racing past the check: the calendar says not newly confirmed, so nothing is sent twice", async () => {
    confirmBooking.mockResolvedValue({ newlyConfirmed: false, props: PROPS });
    expect(await finalizePaystackTransaction(tx())).toEqual(PROPS);
    expect(sendBookingEmails).not.toHaveBeenCalled();
    expect(sendMetaPurchase).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Abeiku down: the booking still confirms", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
    expect(await finalizePaystackTransaction(tx())).toEqual(PROPS);
    expect(sendBookingEmails).toHaveBeenCalled();
  });

  it("not paid (abandoned): nothing happens, no alert", async () => {
    expect(await finalizePaystackTransaction(tx({ status: "abandoned" }))).toBeNull();
    expect(confirmBooking).not.toHaveBeenCalled();
    expect(sendOwnerAlert).not.toHaveBeenCalled();
  });

  it.each([
    ["paid less than the total", "wrong-amount", tx({ amount: 69900 }), hold()],
    ["paid in another currency", "wrong-amount", tx({ currency: "NGN" }), hold()],
    ["a test-arm booking (GH₵1,600 held) paid at the base price", "wrong-amount", tx({ amount: 140000 }), hold({ totalGhs: "1600" })],
    ["paid after the hold expired", "late-pay", tx({ paid_at: "2027-01-01T10:31:00Z" }), hold()],
    ["the hold is gone (swept)", "no-hold", tx(), null],
    ["the hold belongs to another booking", "no-hold", tx(), hold({ bookingId: "ARC-FFFFFFFF" })],
  ])("does not confirm when %s; the owner gets one alert in the Aracuya inbox", async (_name, kind, t, event) => {
    getEvent.mockResolvedValue(event);
    expect(await finalizePaystackTransaction(t)).toBeNull();
    expect(confirmBooking).not.toHaveBeenCalled();
    expect(sendMetaPurchase).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendOwnerAlert).toHaveBeenCalledTimes(1);
    // The hub keeps one lead per id, so a retried webhook does not add a second alert.
    expect(sendOwnerAlert.mock.calls[0][2]).toMatchObject({ externalId: `${kind}-ARC-1A2B3C4D`, isTest: true });
  });
});

describe("a paid booking that is off the calendar", () => {
  const ID = "ARC-1A2B3C4D";
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const deleted = (status: string, bookingId = ID) => ({
    status: "cancelled",
    extendedProperties: { private: { bookingId, status, totalGhs: "700" } },
  });
  const paystack = (meta: Record<string, string>) =>
    finalizePaystackTransaction({
      id: 1, status: "success", reference: ID, amount: 70000, currency: "GHS", channel: "card",
      paid_at: new Date().toISOString(), metadata: { ...session().metadata, ...meta },
    });
  const stripe = (meta: Record<string, string>) => finalizeStripeSession(session(meta));

  beforeEach(() => {
    getEvent.mockReset();
    confirmBooking.mockReset();
    confirmBooking.mockRejectedValue(new Error("Booking event evt_1 not found"));
    for (const fn of [sendOwnerAlert, sendBookingEmails, ghlBookingConfirmed, sendMetaPurchase]) fn.mockClear();
  });

  describe.each([["Paystack", paystack], ["Stripe", stripe]])("%s", (provider, finalize) => {
    it.each([
      ["confirmed before and removed by a person", deleted("confirmed"), day(5)],
      ["unknown to Google and the stay is over", null, day(-1)],
    ])("stays silent when it was %s", async (_name, event, checkOut) => {
      getEvent.mockResolvedValue(event);
      // null: the guest's page keeps saying what it says today.
      expect(await finalize({ checkOut })).toBeNull();
      for (const fn of [sendOwnerAlert, sendBookingEmails, ghlBookingConfirmed, sendMetaPurchase, fetchMock]) {
        expect(fn).not.toHaveBeenCalled();
      }
      if (provider === "Paystack") expect(confirmBooking).not.toHaveBeenCalled();
    });

    it.each([
      ["deleted while still a hold", deleted("hold"), day(5)],
      ["deleted while still a hold, stay over", deleted("hold"), day(-1)],
      ["another booking's deleted event", deleted("confirmed", "ARC-FFFFFFFF"), day(5)],
      ["unknown to Google, stay ahead", null, day(5)],
      ["unknown to Google, check-out today", null, day(0)],
      ["unknown to Google, no check-out date known", null, ""],
    ])("still alerts: %s", async (_name, event, checkOut) => {
      getEvent.mockResolvedValue(event);
      expect(await finalize({ checkOut })).toBeNull();
      expect(sendOwnerAlert).toHaveBeenCalledTimes(1);
      expect(sendOwnerAlert.mock.calls[0][0]).toBe(`paid booking ${ID} has no calendar hold`);
      expect(sendOwnerAlert.mock.calls[0][2]).toMatchObject({ externalId: `no-hold-${ID}` });
      expect(sendBookingEmails).not.toHaveBeenCalled();
    });
  });

  it("Paystack: a Google error throws, so the webhook retries", async () => {
    getEvent.mockRejectedValue(new Error("calendar down"));
    await expect(paystack({ checkOut: day(-1) })).rejects.toThrow("calendar down");
    expect(sendOwnerAlert).not.toHaveBeenCalled();
  });

  const google503 = Object.assign(new Error("Google 503"), { code: 503 });
  const live = { status: "confirmed", extendedProperties: { private: { bookingId: ID, status: "hold" } } };
  it.each([
    ["on the read", () => getEvent.mockRejectedValue(google503)],
    ["on the patch (the hold is still there)", () => getEvent.mockResolvedValue(live)],
  ])("Stripe: a Google 503 %s throws, so the webhook retries; no alert", async (_name, lookUp) => {
    confirmBooking.mockRejectedValue(google503);
    lookUp();
    await expect(stripe({ checkOut: day(5) })).rejects.toThrow("Google 503");
    for (const fn of [sendOwnerAlert, sendBookingEmails, ghlBookingConfirmed, sendMetaPurchase, fetchMock]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
});

describe("settleUnpaidPaystack (the guest came back from Paystack unpaid)", () => {
  const event = (status: string, bookingId = "ARC-1A2B3C4D") => ({ extendedProperties: { private: { bookingId, status } } });
  const tx = (status: string) => ({
    id: 1, status, reference: "ARC-1A2B3C4D", amount: 70000, currency: "GHS", channel: "mobile_money", paid_at: null,
    metadata: { bookingId: "ARC-1A2B3C4D", eventId: "evt_1" },
  });

  beforeEach(() => {
    getEvent.mockReset();
    getEvent.mockResolvedValue(event("hold"));
    releaseHold.mockClear();
  });

  it.each(["failed", "abandoned"])("%s: the hold is released, so the same dates can be booked again", async (status) => {
    expect(await settleUnpaidPaystack(tx(status))).toBe(false);
    expect(releaseHold).toHaveBeenCalledWith("evt_1");
  });

  it.each(["pending", "ongoing", "processing"])("%s (waiting for the PIN): the hold stays and the guest is told to wait", async (status) => {
    expect(await settleUnpaidPaystack(tx(status))).toBe(true);
    expect(releaseHold).not.toHaveBeenCalled();
  });

  it.each([
    ["a confirmed booking", event("confirmed")],
    ["another booking's hold", event("hold", "ARC-FFFFFFFF")],
    ["a hold that is already gone", null],
  ])("failed, but never releases %s", async (_name, ev) => {
    getEvent.mockResolvedValue(ev);
    expect(await settleUnpaidPaystack(tx("failed"))).toBe(false);
    expect(releaseHold).not.toHaveBeenCalled();
  });
});
