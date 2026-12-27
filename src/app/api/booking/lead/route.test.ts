// The WhatsApp Lead and the form-open InitiateCheckout: Meta gets the server's own price in GHS, never the browser's.

import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const sendMetaEvent = vi.fn(async () => {});
vi.mock("@/lib/meta/capi", () => ({ sendMetaEvent, metaBrowserProps: () => ({ metaFbp: "fb.1.2.3" }) }));
vi.mock("@/lib/booking/pricing", async (orig) => ({
  ...(await orig<typeof import("@/lib/booking/pricing")>()),
  getGhsPerUsd: async () => 10,
}));
vi.mock("@/lib/payments/stripe", () => ({ isStripeTestMode: () => false }));
const sendLeadEmail = vi.fn(async (_lead: object, _test: boolean) => {});
vi.mock("@/lib/booking/email", () => ({ sendLeadEmail }));

const { POST } = await import("./route");

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(new NextRequest("https://aracuya.com/api/booking/lead", { method: "POST", body: JSON.stringify(body), headers }));
const LEAD = { rooms: 1, checkIn: "2027-06-01", checkOut: "2027-06-03", name: "Ama", phone: "+233 24 123 4567", guests: 2 };

describe("POST /api/booking/lead", () => {
  it("sends the Lead with the quoted total in GHS and the browser's event id", async () => {
    const res = await post({
      rooms: 1, checkIn: "2027-06-01", checkOut: "2027-06-03",
      name: "Ama", email: "ama@example.com", phone: "+233 24 123 4567",
      eventId: "LEAD-ABC123XYZ", value: 1,
    });
    expect(res.status).toBe(200);
    expect(sendMetaEvent).toHaveBeenCalledTimes(1);
    expect(sendMetaEvent).toHaveBeenCalledWith(
      "Lead",
      expect.objectContaining({ bookingId: "LEAD-ABC123XYZ", guestPhone: "+233 24 123 4567", metaFbp: "fb.1.2.3", metaUrl: "https://aracuya.com/reserve" }),
      { value: 1400, currency: "GHS", test: false }
    );
  });

  it("sends only InitiateCheckout for the form-open id, in the currency shown", async () => {
    sendMetaEvent.mockClear();
    await post({ rooms: 1, checkIn: "2027-06-01", checkOut: "2027-06-03", eventId: "IC-ABC123XYZ" });
    await post({ rooms: 1, checkIn: "2027-06-01", checkOut: "2027-06-03", eventId: "IC-ABC123XYZ", currency: "USD" });
    expect(sendMetaEvent.mock.calls).toEqual([
      ["InitiateCheckout", expect.objectContaining({ bookingId: "IC-ABC123XYZ" }), { value: 1400, currency: "GHS", test: false }],
      ["InitiateCheckout", expect.objectContaining({ bookingId: "IC-ABC123XYZ" }), { value: 140, currency: "USD", test: false }],
    ]);
  });

  it("refuses a bad event id or bad dates without calling Meta", async () => {
    sendMetaEvent.mockClear();
    expect((await post({ rooms: 1, checkIn: "2027-06-01", checkOut: "2027-06-03", eventId: "x" })).status).toBe(400);
    expect((await post({ rooms: 1, checkIn: "2027-06-03", checkOut: "2027-06-01", eventId: "LEAD-ABC123" })).status).toBe(400);
    expect(sendMetaEvent).not.toHaveBeenCalled();
  });

  it("emails the owner the Mobile Money request, with the ad it came from", async () => {
    sendLeadEmail.mockClear();
    sendMetaEvent.mockClear();
    const res = await post(
      { ...LEAD, email: "ama@example.com", eventId: "LEAD-MAIL01" },
      { cookie: "aracuya_utm=utm_source%3Dmeta%26utm_campaign%3Dcouples", "x-forwarded-for": "10.0.0.1" }
    );
    expect(res.status).toBe(200);
    expect(sendLeadEmail.mock.calls).toEqual([[
      {
        eventId: "LEAD-MAIL01", name: "Ama", phone: "+233 24 123 4567", email: "ama@example.com", guests: 2,
        roomsLabel: expect.any(String), checkIn: "2027-06-01", checkOut: "2027-06-03", totalGhs: 1400, source: "meta / couples",
      },
      false,
    ]]);
    expect(sendMetaEvent).toHaveBeenCalledTimes(1);
  });

  it("sends Meta the Lead and answers ok when the email fails", async () => {
    sendMetaEvent.mockClear();
    sendLeadEmail.mockRejectedValueOnce(new Error("resend down"));
    const res = await post({ ...LEAD, eventId: "LEAD-MAIL02" }, { "x-forwarded-for": "10.0.0.2" });
    expect(res.status).toBe(200);
    expect(sendMetaEvent).toHaveBeenCalledTimes(1);
  });

  it("sends no email for the form-open event, bad dates, a missing name or a phone that is not a number", async () => {
    sendLeadEmail.mockClear();
    const h = { "x-forwarded-for": "10.0.0.3" };
    await post({ ...LEAD, eventId: "IC-MAIL03" }, h);
    await post({ ...LEAD, checkIn: "2020-01-01", eventId: "LEAD-MAIL04" }, h);
    await post({ ...LEAD, name: " ", eventId: "LEAD-MAIL05" }, h);
    await post({ ...LEAD, phone: "call me", eventId: "LEAD-MAIL06" }, h);
    await post({ ...LEAD, phone: "+233", eventId: "LEAD-MAIL07" }, h);
    expect(sendLeadEmail).not.toHaveBeenCalled();
  });

  it("stops emailing after 5 requests from one address in 10 minutes, and still sends Meta the Lead", async () => {
    sendLeadEmail.mockClear();
    sendMetaEvent.mockClear();
    for (let i = 0; i < 7; i++) await post({ ...LEAD, eventId: `LEAD-FLOOD${i}` }, { "x-forwarded-for": "10.0.0.4" });
    expect(sendLeadEmail).toHaveBeenCalledTimes(5);
    expect(sendMetaEvent).toHaveBeenCalledTimes(7);
  });

  it("sends Meta the Lead at once and answers after 5 seconds when the email service never answers", async () => {
    sendMetaEvent.mockClear();
    sendLeadEmail.mockReturnValueOnce(new Promise(() => {}));
    vi.useFakeTimers();
    try {
      const pending = post({ ...LEAD, eventId: "LEAD-HANG01" }, { "x-forwarded-for": "10.0.0.5" });
      await vi.advanceTimersByTimeAsync(0);
      expect(sendMetaEvent).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5000);
      expect((await pending).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  // An open tab (docs/price-test.md): the WhatsApp request is stopped when the total on the screen is not the visitor's price of now.
  it("refuses a Mobile Money request at another total than the visitor's: no Lead, no owner alert, the new price in the answer", async () => {
    vi.stubEnv("PRICE_TEST_GHS", "800");
    sendMetaEvent.mockClear();
    sendLeadEmail.mockClear();
    const drawn = { cookie: "aracuya_price=test", "user-agent": "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36" };
    const stale = await post({ ...LEAD, eventId: "LEAD-OPENTAB001", shownGhs: 1400 }, drawn);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ priceChanged: true, totalGhs: 1600, nightlyGhs: 800 });
    expect(sendMetaEvent).not.toHaveBeenCalled();
    expect(sendLeadEmail).not.toHaveBeenCalled();
    expect((await post({ ...LEAD, eventId: "LEAD-OPENTAB002", shownGhs: 1600 }, drawn)).status).toBe(200);
    expect(sendLeadEmail).toHaveBeenCalledWith(expect.objectContaining({ totalGhs: 1600 }), false);
    vi.unstubAllEnvs();
  });
});
