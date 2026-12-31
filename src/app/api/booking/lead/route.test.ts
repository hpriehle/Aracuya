// The WhatsApp Lead and the form-open InitiateCheckout: Meta gets the server's own price in GHS, never the browser's.

import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const sendMetaEvent = vi.fn(async () => {});
vi.mock("@/lib/meta/capi", () => ({ sendMetaEvent, metaBrowserProps: () => ({ metaFbp: "fb.1.2.3" }) }));
vi.mock("@/lib/booking/pricing", async (orig) => ({
  ...(await orig<typeof import("@/lib/booking/pricing")>()),
  getGhsPerUsd: async () => 10,
}));
const isStripeTestMode = vi.fn(() => false);
vi.mock("@/lib/payments/stripe", () => ({ isStripeTestMode }));
const sendLeadEmail = vi.fn(async (_lead: object, _test: boolean) => {});
const sendStartedAlert = vi.fn(async (_lead: object, _test: boolean) => {});
vi.mock("@/lib/booking/email", () => ({ sendLeadEmail, sendStartedAlert }));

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
});

describe("POST /api/booking/lead, a number typed in the form (START)", () => {
  const START = { rooms: 1, checkIn: "2027-06-01", checkOut: "2027-06-03", phone: "+233 24 123 4567", name: "", website: "" };
  const from = (ip: string) => ({ "x-forwarded-for": ip });

  it("goes to the owner with the server's own price, and never to Meta", async () => {
    sendMetaEvent.mockClear();
    sendLeadEmail.mockClear();
    expect((await post({ ...START, totalGhs: 1, eventId: "START-ABC123" }, from("10.0.1.1"))).status).toBe(200);
    isStripeTestMode.mockReturnValueOnce(true);
    await post({ ...START, name: "Ama", eventId: "START-ABC124" }, from("10.0.1.1"));
    const lead = { eventId: "START-ABC123", name: "", phone: "+233 24 123 4567", roomsLabel: "1 Room", checkIn: "2027-06-01", checkOut: "2027-06-03", totalGhs: 1400, source: "" };
    expect(sendStartedAlert.mock.calls).toEqual([[lead, false], [{ ...lead, eventId: "START-ABC124", name: "Ama" }, true]]);
    expect(sendMetaEvent).not.toHaveBeenCalled();
    expect(sendLeadEmail).not.toHaveBeenCalled();
  });

  it("refuses a half number, a filled honeypot and bad dates", async () => {
    sendStartedAlert.mockClear();
    for (const bad of [{ phone: "+233 24 123 456" }, { phone: "0241234567" }, { phone: "" }, { phone: 5 }, { website: "x" }, { checkIn: "2020-01-01" }]) {
      expect((await post({ ...START, ...bad, eventId: "START-ABC125" }, from("10.0.1.2"))).status).toBe(400);
    }
    expect(sendStartedAlert).not.toHaveBeenCalled();
  });

  it("stops after 5 from one address, without using up the limit of the Mobile Money requests", async () => {
    sendStartedAlert.mockClear();
    sendLeadEmail.mockClear();
    for (let i = 0; i < 7; i++) await post({ ...START, eventId: `START-FLOOD${i}` }, from("10.0.1.3"));
    expect(sendStartedAlert).toHaveBeenCalledTimes(5);
    await post({ ...LEAD, eventId: "LEAD-AFTER1" }, from("10.0.1.3"));
    expect(sendLeadEmail).toHaveBeenCalledTimes(1);
  });
});
