// The aracuya_ref cookie becomes refCode in the Stripe Checkout metadata.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createSession = vi.fn<(args: { metadata: Record<string, string> }) => Promise<object>>(async () => ({
  id: "cs_test_1",
  url: "https://checkout.stripe.com/x",
}));

vi.mock("@/lib/booking/calendar", async (orig) => ({
  ...(await orig<typeof import("@/lib/booking/calendar")>()),
  getFreeRooms: vi.fn(async () => ({})),
  createHold: vi.fn(async () => "evt_1"),
  attachPaymentRef: vi.fn(async () => {}),
  releaseHold: vi.fn(async () => {}),
}));
vi.mock("@/lib/booking/availability", async (orig) => ({
  ...(await orig<typeof import("@/lib/booking/availability")>()),
  rangeFits: () => true,
}));
const sendMetaEvent = vi.fn(async (..._args: unknown[]) => {});
vi.mock("@/lib/meta/capi", async (orig) => ({
  ...(await orig<typeof import("@/lib/meta/capi")>()),
  sendMetaEvent,
}));
vi.mock("@/lib/booking/ghl-booking", () => ({ ghlBookingStarted: vi.fn(async () => {}) }));
vi.mock("@/lib/booking/pricing", async (orig) => ({
  ...(await orig<typeof import("@/lib/booking/pricing")>()),
  getGhsPerUsd: vi.fn(async () => 11.716),
}));
vi.mock("@/lib/payments/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/payments/stripe")>()),
  getStripe: () => ({ checkout: { sessions: { create: createSession } } }),
  isStripeTestMode: () => true,
}));

const { POST } = await import("./route");
const calendar = await import("@/lib/booking/calendar");

function day(offset: number) {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

let ipCounter = 0;
function book(cookie?: string, extra: Record<string, unknown> = {}) {
  return POST(
    new NextRequest("https://aracuya.com/api/booking", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36", // without one the visitor counts as a crawler
        "x-nf-client-connection-ip": `10.0.0.${++ipCounter}`,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify({
        rooms: 1,
        checkIn: day(60),
        checkOut: day(62),
        name: "Test Guest",
        email: "guest@example.com",
        phone: "+233 24 123 4567",
        guests: 2,
        method: "card",
        ...extra,
      }),
    })
  );
}

describe("POST /api/booking (card)", () => {
  beforeEach(() => createSession.mockClear());

  it("puts the ref code from the cookie into the Stripe metadata", async () => {
    const res = await book("aracuya_ref=Carmens-Travels");
    expect(res.status).toBe(200);
    const { metadata } = createSession.mock.calls[0][0];
    expect(metadata.refCode).toBe("Carmens-Travels");
    expect(metadata.nights).toBe("2");
    expect(metadata.ghsPerUsd).toBe("11.716");
  });

  it("leaves refCode out without a cookie", async () => {
    await book();
    expect(createSession.mock.calls[0][0].metadata).not.toHaveProperty("refCode");
  });

  it("ignores a tampered cookie", async () => {
    await book("aracuya_ref=%3Cscript%3E");
    expect(createSession.mock.calls[0][0].metadata).not.toHaveProperty("refCode");
  });

  it("puts the ad click from the aracuya_utm cookie into the Stripe metadata", async () => {
    await book("aracuya_utm=utm_source%3Dmeta%26utm_campaign%3Dsiteboard-rounds%26utm_content%3Dtest-ad%26fbclid%3DTEST");
    const { metadata } = createSession.mock.calls[0][0];
    expect(metadata).toMatchObject({
      utm_source: "meta",
      utm_campaign: "siteboard-rounds",
      utm_content: "test-ad",
      fbclid: "TEST",
    });
  });

  it("sends the server InitiateCheckout in USD with the browser's event id and the UTMs", async () => {
    sendMetaEvent.mockClear();
    await book("aracuya_utm=utm_source%3Dmeta%26utm_campaign%3Dsiteboard-rounds", { eventId: "IC-ABC123XYZ" });
    expect(sendMetaEvent).toHaveBeenCalledTimes(1);
    expect(sendMetaEvent).toHaveBeenCalledWith(
      "InitiateCheckout",
      expect.objectContaining({ bookingId: "IC-ABC123XYZ", guestEmail: "guest@example.com", utm_source: "meta", utm_campaign: "siteboard-rounds" }),
      { value: Math.ceil((1400 / 11.716) * 100) / 100, currency: "USD", test: true } // 2 nights × GH₵700
    );
  });

  it("sends no InitiateCheckout without a valid event id", async () => {
    sendMetaEvent.mockClear();
    await book(undefined, { eventId: "<script>" });
    expect(sendMetaEvent).not.toHaveBeenCalled();
  });
});

// The switch: Mobile Money is paid on the site only when PAYSTACK_SECRET_KEY is set.
describe("POST /api/booking (Mobile Money / Ghana card)", () => {
  const { createHold, releaseHold, attachPaymentRef } = vi.mocked(calendar);
  const fetchMock = vi.fn();

  beforeEach(() => {
    createHold.mockClear();
    releaseHold.mockClear();
    attachPaymentRef.mockClear();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () =>
      Response.json({ status: true, data: { authorization_url: "https://checkout.paystack.com/abc" } })
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.PAYSTACK_SECRET_KEY = "sk_test_unit";
  });

  it("no key: refuses without holding dates or calling Paystack (the site sends these guests to WhatsApp)", async () => {
    delete process.env.PAYSTACK_SECRET_KEY;
    const res = await book(undefined, { method: "momo" });
    expect(res.status).toBe(503);
    expect(createHold).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("no key: the card still goes to Stripe", async () => {
    delete process.env.PAYSTACK_SECRET_KEY;
    const res = await book();
    expect(await res.json()).toEqual({ url: "https://checkout.stripe.com/x" });
  });

  it("key set: holds the dates for 30 minutes and sends the guest to Paystack, charged in GH₵", async () => {
    const res = await book("aracuya_ref=Carmens-Travels; aracuya_utm=utm_source%3Dmeta", { method: "momo" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "https://checkout.paystack.com/abc" });

    const [details, minutes, test] = createHold.mock.calls[0];
    expect(details).toMatchObject({ provider: "paystack", totalGhs: 1400, referral: "Carmens-Travels" });
    expect(minutes).toBe(30);
    expect(test).toBe(true);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.paystack.co/transaction/initialize");
    expect(init.headers.Authorization).toBe("Bearer sk_test_unit");
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({
      email: "guest@example.com",
      amount: 140000, // 2 nights × GH₵700, in pesewas
      currency: "GHS",
      reference: details.bookingId,
      channels: ["mobile_money", "card"],
      callback_url: "https://aracuya.com/reserve/confirmed",
    });
    expect(sent.metadata).toMatchObject({
      bookingId: details.bookingId,
      eventId: "evt_1",
      nights: "2",
      totalGhs: "1400",
      ghsPerUsd: "11.716",
      refCode: "Carmens-Travels",
      utm_source: "meta",
      cancel_action: `https://aracuya.com/api/booking/cancel?b=${details.bookingId}&e=evt_1`,
    });
    expect(attachPaymentRef).toHaveBeenCalledWith("evt_1", details.bookingId);
    expect(releaseHold).not.toHaveBeenCalled();
  });

  // Price test (docs/price-test.md): Paystack is asked for the price the visitor was shown.
  it.each([
    ["test on, arm test", "800", "test", 1600, "ab-couples-page.p800"],
    ["test on, arm base", "800", "base", 1400, "ab-couples-page.p700"],
    ["test off, still holding the test cookie", "", "test", 1400, "ab-couples-page"],
  ])("%s: the hold, the Paystack amount and the tag carry that arm's price", async (_name, setting, arm, total, term) => {
    vi.stubEnv("PRICE_TEST_GHS", setting);
    const res = await book(`aracuya_price=${arm}; aracuya_utm=utm_source%3Dmeta%26utm_term%3Dab-couples-page.p800`, { method: "momo", shownGhs: total });
    vi.unstubAllEnvs();
    expect(res.status).toBe(200);
    expect(createHold.mock.calls[0][0]).toMatchObject({ totalGhs: total, meta: { utm_term: term } });
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.amount).toBe(total * 100);
    expect(sent.metadata).toMatchObject({ totalGhs: String(total), utm_term: term });
  });

  // An open tab (docs/price-test.md): the total on the guest's screen is not the one they would be charged.
  it.each([
    ["a tab opened before the draw shows today's price", "800", "test", 1400, 1600, 800],
    ["a tab from before this check sends no total", "800", "test", undefined, 1600, 800],
    ["a base-arm tab cannot book at the test price", "800", "base", 1600, 1400, 700],
    ["a tab left open while the test was switched off", "", "test", 1600, 1400, 700],
    ["a tab left open while the price went from 800 to 850", "850", "test", 1600, 1700, 850],
  ])("%s: stopped with the new price, nothing held, nothing asked of Paystack or Stripe", async (_name, setting, arm, shownGhs, totalGhs, nightlyGhs) => {
    createSession.mockClear(); // the card tests above leave their calls
    vi.stubEnv("PRICE_TEST_GHS", setting);
    const answers = [await book(`aracuya_price=${arm}`, { method: "momo", shownGhs }), await book(`aracuya_price=${arm}`, { method: "card", shownGhs })];
    vi.unstubAllEnvs();
    for (const res of answers) {
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ priceChanged: true, totalGhs, nightlyGhs });
    }
    expect(createHold).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });

  it("Paystack refuses the payment: the hold is released", async () => {
    fetchMock.mockImplementation(async () => Response.json({ status: false, message: "Invalid key" }, { status: 401 }));
    const res = await book(undefined, { method: "momo" });
    expect(res.status).toBe(502);
    expect(releaseHold).toHaveBeenCalledWith("evt_1");
  });
});
