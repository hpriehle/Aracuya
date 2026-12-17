// The WhatsApp-tap Contact: same event_id as the browser, the page it came from, never a bad id.

import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const sendMetaEvent = vi.fn(async () => {});
vi.mock("@/lib/meta/capi", () => ({ sendMetaEvent, metaBrowserProps: () => ({ metaFbp: "fb.1.2.3", utm_source: "meta" }) }));
vi.mock("@/lib/payments/stripe", () => ({ isStripeTestMode: () => false }));

const { POST } = await import("./route");

const post = (body: unknown) =>
  POST(new NextRequest("https://aracuya.com/api/meta/contact", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/meta/contact", () => {
  it("sends Contact with the browser's event id, the page and the ad UTMs", async () => {
    expect((await post({ eventId: "CONTACT-ABC123XYZ", path: "/reserve" })).status).toBe(200);
    expect(sendMetaEvent).toHaveBeenCalledWith(
      "Contact",
      { metaFbp: "fb.1.2.3", utm_source: "meta", metaUrl: "https://aracuya.com/reserve", bookingId: "CONTACT-ABC123XYZ" },
      { test: false }
    );
  });

  it("refuses a bad event id and ignores a strange path", async () => {
    sendMetaEvent.mockClear();
    expect((await post({ eventId: "LEAD-ABC123" })).status).toBe(400);
    expect(sendMetaEvent).not.toHaveBeenCalled();
    await post({ eventId: "CONTACT-ABC123", path: "https://evil.example" });
    expect(sendMetaEvent).toHaveBeenCalledWith("Contact", expect.objectContaining({ metaUrl: "https://aracuya.com/" }), { test: false });
  });
});
