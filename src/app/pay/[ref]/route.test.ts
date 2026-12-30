// The link in the guest's WhatsApp, in every state of their booking, against the in-memory calendar.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { calendar_v3 } from "googleapis";

process.env.BOOKING_CALENDAR_MOCK = "1";
process.env.PAYSTACK_SECRET_KEY = "sk_test_unit";

const retrieve = vi.fn();
vi.mock("@/lib/payments/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/payments/stripe")>()),
  getStripe: () => ({ checkout: { sessions: { retrieve } } }),
}));

const { GET } = await import("./route");
const { attachPaymentRef, confirmBooking, createHold, releaseHold } = await import("@/lib/booking/calendar");
const { payLink } = await import("@/lib/booking/pay-link");

const memory = (globalThis as unknown as { __aracuyaMemoryEvents: Map<string, calendar_v3.Schema$Event> }).__aracuyaMemoryEvents;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const REF = "ARC-1A2B3C4D";
const PAYSTACK_PAGE = "https://checkout.paystack.com/abc";
const STRIPE_PAGE = "https://checkout.stripe.com/c/pay/cs_live_1#long";
const stay = { bookingId: REF, rooms: 2, checkIn: day(60), checkOut: day(62) };
const link = payLink(stay);
const FILLED = `https://aracuya.com/reserve?rooms=2&checkin=${stay.checkIn}&checkout=${stay.checkOut}`;
const PHONE = "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36";

/** Paystack's answer about the payment; null: it doesn't know the reference. */
let paystackStatus: string | null;
const paystack = vi.fn(async (_url: string) =>
  paystackStatus
    ? Response.json({ status: true, data: { status: paystackStatus, reference: REF } })
    : Response.json({ status: false, message: "not found" }, { status: 400 })
);

/** Opens the link, and proves that opening it left the calendar exactly as it was. */
async function open(url = link, userAgent = PHONE) {
  const before = JSON.stringify([...memory]);
  const ref = new URL(url).pathname.split("/")[2];
  const res = await GET(new NextRequest(url, { headers: { host: "aracuya.com", "user-agent": userAgent } }), {
    params: Promise.resolve({ ref }),
  });
  expect(JSON.stringify([...memory])).toBe(before);
  expect(res.status).toBe(307);
  expect(res.headers.get("x-robots-tag")).toContain("noindex");
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.text()).toBe("");
  return res.headers.get("location");
}

async function hold(provider: "paystack" | "stripe", minutes = 30) {
  const id = await createHold(
    { ...stay, roomsLabel: "2 Rooms", guestName: "Isaac", guestEmail: "i@example.com", guestPhone: "+233241234567", guests: 2, totalGhs: 2700, provider },
    30,
    true
  );
  if (provider === "paystack") await attachPaymentRef(id, REF, PAYSTACK_PAGE);
  else await attachPaymentRef(id, "cs_live_1", "cs_live_1");
  if (minutes < 0) {
    memory.get(id)!.extendedProperties!.private!.expiresAt = new Date(Date.now() + minutes * 60_000).toISOString();
  }
  return id;
}

beforeEach(() => {
  memory.clear();
  paystackStatus = "abandoned";
  paystack.mockClear();
  retrieve.mockReset().mockResolvedValue({ id: "cs_live_1", status: "open", payment_status: "unpaid", url: STRIPE_PAGE });
  vi.stubGlobal("fetch", paystack);
});
afterEach(() => void vi.restoreAllMocks());

describe("Mobile Money or Ghana card", () => {
  it.each(["abandoned", "failed", "ongoing", null])("held and unpaid (%s): the same payment page", async (status) => {
    paystackStatus = status;
    await hold("paystack");
    expect(await open()).toBe(PAYSTACK_PAGE);
  });
  it("paid, not confirmed yet: the confirmation", async () => {
    paystackStatus = "success";
    await hold("paystack");
    expect(await open()).toBe(`https://aracuya.com/reserve/confirmed?reference=${REF}`);
  });
  it("confirmed: the confirmation", async () => {
    await confirmBooking(await hold("paystack"), { paymentRef: REF, paidLabel: "GH₵2,700" });
    expect(await open()).toBe(`https://aracuya.com/reserve/confirmed?reference=${REF}`);
  });
  it("hold run out: /reserve with the stay", async () => {
    await hold("paystack", -1);
    expect(await open()).toBe(FILLED);
  });
  it("hold released: /reserve with the stay", async () => {
    await releaseHold(await hold("paystack"));
    expect(await open()).toBe(FILLED);
  });
  it("paid after the hold ended: the confirmation, never a second payment", async () => {
    await releaseHold(await hold("paystack"));
    paystackStatus = "success";
    expect(await open()).toBe(`https://aracuya.com/reserve/confirmed?reference=${REF}`);
  });
});

describe("card", () => {
  const CONFIRMED = "https://aracuya.com/reserve/confirmed?session_id=cs_live_1";
  const paid = { id: "cs_live_1", status: "complete", payment_status: "paid", url: null };

  it("held and unpaid: the open session's page", async () => {
    await hold("stripe");
    expect(await open()).toBe(STRIPE_PAGE);
    expect(retrieve).toHaveBeenCalledWith("cs_live_1");
  });
  it("paid, not confirmed yet: the confirmation", async () => {
    await hold("stripe");
    retrieve.mockResolvedValue(paid);
    expect(await open()).toBe(CONFIRMED);
  });
  it("confirmed: the confirmation", async () => {
    await confirmBooking(await hold("stripe"), { paymentRef: "pi_1", paidLabel: "$230" });
    retrieve.mockResolvedValue(paid);
    expect(await open()).toBe(CONFIRMED);
  });
  it("session run out, hold still there for its last minutes: /reserve with the stay", async () => {
    await hold("stripe");
    retrieve.mockResolvedValue({ id: "cs_live_1", status: "expired", payment_status: "unpaid", url: null });
    expect(await open()).toBe(FILLED);
  });
  it("hold run out or released: /reserve with the stay", async () => {
    const id = await hold("stripe", -1);
    expect(await open()).toBe(FILLED);
    await releaseHold(id);
    expect(await open()).toBe(FILLED);
  });
  it("the card company doesn't answer: /reserve, not an error page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await hold("stripe");
    retrieve.mockRejectedValue(new Error("down"));
    expect(await open()).toBe(FILLED);
  });
});

describe("other links", () => {
  it.each([
    ["unknown ref", "https://aracuya.com/pay/ARC-00000000"],
    ["not a ref", "https://aracuya.com/pay/hello"],
    ["stay cut short", `https://aracuya.com/pay/${REF}?s=2-2701`],
    ["dates gone by", `https://aracuya.com/pay/${REF}?s=2-200101-200103`],
    ["rooms we don't have", `https://aracuya.com/pay/${REF}?s=9${link.slice(-14)}`],
  ])("%s: plain /reserve", async (_name, url) => {
    paystackStatus = null;
    expect(await open(url)).toBe("https://aracuya.com/reserve");
  });
  it("paid by hand: never a page that asks for payment again", async () => {
    const id = await hold("paystack");
    Object.assign(memory.get(id)!.extendedProperties!.private!, { status: "confirmed", provider: "manual" });
    expect(await open()).toBe("https://aracuya.com/contact");
  });
  it.each(["WhatsApp/2.24.6.77 A", "facebookexternalhit/1.1"])("a link preview (%s) sees the villa, not the payment page", async (bot) => {
    await hold("paystack");
    expect(await open(link, bot)).toBe(FILLED);
    expect(paystack).not.toHaveBeenCalled();
  });
});
