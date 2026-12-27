// The arm reaches Meta and the booking: the cookie the proxy writes on a landing is sent back to the
// real routes, and the arm must be in what they send out (the Conversions API body, the Stripe metadata).
// Only the outside world is replaced: Meta's endpoint (fetch), Stripe, the calendar, the owner alert.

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
vi.mock("@/lib/booking/ghl-booking", () => ({ ghlBookingStarted: vi.fn(async () => {}) }));
vi.mock("@/lib/booking/pricing", async (orig) => ({
  ...(await orig<typeof import("@/lib/booking/pricing")>()),
  getGhsPerUsd: vi.fn(async () => 11.716),
}));
vi.mock("@/lib/payments/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/payments/stripe")>()),
  getStripe: () => ({ checkout: { sessions: { create: createSession } } }),
  isStripeTestMode: () => false,
}));
vi.mock("@/lib/booking/email", () => ({ sendLeadEmail: vi.fn(async () => {}) }));

vi.stubEnv("META_PIXEL_ID", "1234567890");
vi.stubEnv("META_CAPI_TOKEN", "test-token");
const toMeta = vi.fn(async (..._args: [string, RequestInit]) => new Response("{}", { status: 200 }));
vi.stubGlobal("fetch", toMeta);

const { proxy } = await import("@/proxy");
const booking = await import("@/app/api/booking/route");
const lead = await import("@/app/api/booking/lead/route");
const contact = await import("@/app/api/meta/contact/route");

const FB = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 [FB_IAB/FB4A;]";
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const STAY = { rooms: 1, checkIn: day(60), checkOut: day(62) };

/** Land on the page as a new visitor and return the cookies the browser would send from then on. */
async function land(audience: string, draw: number) {
  vi.spyOn(Math, "random").mockReturnValue(draw);
  const res = await proxy(
    new NextRequest(`https://aracuya.com/stay/${audience}?utm_source=meta&utm_campaign=jan&utm_content=${audience}-ad&fbclid=F1`, {
      headers: { "user-agent": FB },
    })
  );
  vi.restoreAllMocks();
  return res.cookies.getAll().map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ");
}
const post = (url: string, cookie: string, body: object) =>
  new NextRequest(`https://aracuya.com${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, "user-agent": FB, "x-nf-client-connection-ip": "10.1.1.1" },
    body: JSON.stringify(body),
  });
/** The events posted to Meta's Conversions API since the last reset. */
const metaEvents = () =>
  toMeta.mock.calls
    .filter(([url]) => String(url).startsWith("https://graph.facebook.com/"))
    .map(([, init]) => JSON.parse(String(init.body)).data[0]);

describe.each([
  ["couples", 0.9, "ab-couples-control"],
  ["groups", 0.1, "ab-groups-page"],
])("a visitor who landed on /stay/%s (draw %s)", (audience, draw, term) => {
  beforeEach(() => {
    toMeta.mockClear();
    createSession.mockClear();
  });

  it("Conversions API InitiateCheckout carries the arm", async () => {
    const res = await lead.POST(post("/api/booking/lead", await land(audience, draw), { ...STAY, eventId: "IC-ABC123XYZ" }));
    expect(res.status).toBe(200);
    expect(metaEvents()).toEqual([
      expect.objectContaining({
        event_name: "InitiateCheckout",
        custom_data: expect.objectContaining({ utm_term: term, utm_source: "meta", utm_content: `${audience}-ad` }),
      }),
    ]);
  });

  it("Conversions API Contact (a WhatsApp tap) carries the arm", async () => {
    await contact.POST(post("/api/meta/contact", await land(audience, draw), { eventId: "CONTACT-ABC123XYZ", path: `/stay/${audience}` }));
    expect(metaEvents()).toEqual([
      expect.objectContaining({ event_name: "Contact", custom_data: expect.objectContaining({ utm_term: term }) }),
    ]);
  });

  it("Conversions API Lead (Mobile Money on WhatsApp) carries the arm", async () => {
    await lead.POST(
      post("/api/booking/lead", await land(audience, draw), { ...STAY, eventId: "LEAD-ABC123XYZ", name: "Ama", phone: "+233 24 123 4567", guests: 2 })
    );
    expect(metaEvents()).toEqual([
      expect.objectContaining({ event_name: "Lead", custom_data: expect.objectContaining({ utm_term: term }) }),
    ]);
  });

  it("a card booking stores the arm with the ad", async () => {
    const res = await booking.POST(
      post("/api/booking", await land(audience, draw), {
        ...STAY, name: "Test Guest", email: "guest@example.com", phone: "+233 24 123 4567", guests: 2, method: "card",
      })
    );
    expect(res.status).toBe(200);
    expect(createSession.mock.calls[0][0].metadata).toMatchObject({ utm_term: term, utm_source: "meta", utm_campaign: "jan", fbclid: "F1" });
  });
});
