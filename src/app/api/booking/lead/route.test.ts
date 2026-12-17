// The WhatsApp Lead: Meta gets the server's own price in GHS, never the browser's.

import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const sendMetaEvent = vi.fn(async () => {});
vi.mock("@/lib/meta/capi", () => ({ sendMetaEvent, metaBrowserProps: () => ({ metaFbp: "fb.1.2.3" }) }));
vi.mock("@/lib/payments/stripe", () => ({ isStripeTestMode: () => false }));

const { POST } = await import("./route");

const post = (body: unknown) =>
  POST(new NextRequest("https://aracuya.com/api/booking/lead", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/booking/lead", () => {
  it("sends InitiateCheckout and Lead with the quoted total in GHS and the browser's event id", async () => {
    const res = await post({
      rooms: 1, checkIn: "2027-06-01", checkOut: "2027-06-03",
      name: "Ama", email: "ama@example.com", phone: "+233 24 123 4567",
      eventId: "LEAD-ABC123XYZ", value: 1,
    });
    expect(res.status).toBe(200);
    expect(sendMetaEvent).toHaveBeenCalledTimes(2);
    expect(sendMetaEvent).toHaveBeenCalledWith(
      "InitiateCheckout",
      expect.objectContaining({ bookingId: "LEAD-ABC123XYZ" }),
      { value: 1400, currency: "GHS", test: false }
    );
    expect(sendMetaEvent).toHaveBeenCalledWith(
      "Lead",
      expect.objectContaining({ bookingId: "LEAD-ABC123XYZ", guestPhone: "+233 24 123 4567", metaFbp: "fb.1.2.3", metaUrl: "https://aracuya.com/reserve" }),
      { value: 1400, currency: "GHS", test: false }
    );
  });

  it("refuses a bad event id or bad dates without calling Meta", async () => {
    sendMetaEvent.mockClear();
    expect((await post({ rooms: 1, checkIn: "2027-06-01", checkOut: "2027-06-03", eventId: "x" })).status).toBe(400);
    expect((await post({ rooms: 1, checkIn: "2027-06-03", checkOut: "2027-06-01", eventId: "LEAD-ABC123" })).status).toBe(400);
    expect(sendMetaEvent).not.toHaveBeenCalled();
  });
});
