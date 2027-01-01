// The "Cancel payment" link of Paystack and Stripe: an unpaid hold is released; a paid one, or one still being paid, is not.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getEvent = vi.fn();
const releaseHold = vi.fn(async (_id: string) => {});
vi.mock("@/lib/booking/calendar", () => ({ getEvent, releaseHold }));
const sessions = { retrieve: vi.fn(), expire: vi.fn() };
vi.mock("@/lib/payments/stripe", () => ({ getStripe: () => ({ checkout: { sessions } }) }));

const { GET } = await import("./route");

const fetchMock = vi.fn();
const cancel = () => GET(new NextRequest("https://aracuya.com/api/booking/cancel?b=ARC-1A2B3C4D&e=evt_1"));
const paystack = (status: string) =>
  fetchMock.mockImplementation(async () => Response.json({ status: true, data: { status, reference: "ARC-1A2B3C4D" } }));

beforeEach(() => {
  process.env.PAYSTACK_SECRET_KEY = "sk_test_unit";
  releaseHold.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  getEvent.mockResolvedValue({
    extendedProperties: { private: { bookingId: "ARC-1A2B3C4D", status: "hold", provider: "paystack", paymentRef: "ARC-1A2B3C4D" } },
  });
});

describe("GET /api/booking/cancel (Paystack)", () => {
  it.each(["abandoned", "failed"])("%s payment: the hold is released and the guest goes back to /reserve", async (status) => {
    paystack(status);
    const res = await cancel();
    expect(releaseHold).toHaveBeenCalledWith("evt_1");
    expect(res.headers.get("location")).toBe("https://aracuya.com/reserve?payment=cancelled");
  });

  it("never attempted (Paystack does not know the reference): the hold is released", async () => {
    fetchMock.mockImplementation(async () => Response.json({ status: false, message: "Transaction reference not found" }, { status: 400 }));
    await cancel();
    expect(releaseHold).toHaveBeenCalledWith("evt_1");
  });

  it("paid after all: the hold is kept and the guest lands on the confirmation", async () => {
    paystack("success");
    const res = await cancel();
    expect(releaseHold).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe("https://aracuya.com/reserve/confirmed?reference=ARC-1A2B3C4D");
  });

  it("a confirmed booking is never released, and the guest lands on the confirmation, not on 'cancelled'", async () => {
    getEvent.mockResolvedValue({ extendedProperties: { private: { bookingId: "ARC-1A2B3C4D", status: "confirmed", provider: "paystack" } } });
    const res = await cancel();
    expect(releaseHold).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe("https://aracuya.com/reserve/confirmed?reference=ARC-1A2B3C4D");
  });

  it.each(["ongoing", "pending", "processing", "queued", "something-new"])(
    "%s (Mobile Money waiting for the PIN): the hold is kept and the guest sees the waiting page",
    async (status) => {
      paystack(status);
      const res = await cancel();
      expect(releaseHold).not.toHaveBeenCalled();
      expect(res.headers.get("location")).toBe("https://aracuya.com/reserve/confirmed?reference=ARC-1A2B3C4D");
    }
  );

  it.each([
    ["5xx", async () => Response.json({ status: false, message: "down" }, { status: 503 })],
    ["a 404 that is not about the reference", async () => new Response("<html>", { status: 404 })],
    ["unreachable", async () => Promise.reject(new TypeError("fetch failed"))],
    ["timed out", async () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
  ])("look-up fails (%s): the hold is kept and the guest goes back to /reserve", async (_name, answer) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockImplementation(answer);
    const res = await cancel();
    expect(releaseHold).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe("https://aracuya.com/reserve?payment=cancelled");
    error.mockRestore();
  });
});

describe("GET /api/booking/cancel: the stay goes back with the guest", () => {
  const PLAIN = "https://aracuya.com/reserve?payment=cancelled";
  const FILLED = `${PLAIN}&rooms=1&checkin=2027-01-08&checkout=2027-01-10`;
  const stay = { rooms: "1", checkIn: "2027-01-08", checkOut: "2027-01-10", guestName: "Ama Mensah", guestEmail: "ama@example.com", guestPhone: "+233 24 123 4567" };
  const known = (over: Record<string, string> = {}) =>
    getEvent.mockResolvedValue({
      extendedProperties: { private: { bookingId: "ARC-1A2B3C4D", status: "hold", provider: "paystack", paymentRef: "ARC-1A2B3C4D", ...stay, ...over } },
    });
  const location = async () => (await cancel()).headers.get("location");

  it("Paystack, unpaid: room and dates only, never name, number or email", async () => {
    known();
    paystack("abandoned");
    expect(await location()).toBe(FILLED);
    expect(releaseHold).toHaveBeenCalledWith("evt_1");
  });

  it("Stripe, unpaid: the same", async () => {
    known({ provider: "stripe", paymentRef: "cs_test_1" });
    sessions.retrieve.mockResolvedValue({ status: "open", payment_status: "unpaid" });
    sessions.expire.mockResolvedValue({ status: "expired", payment_status: "unpaid" });
    expect(await location()).toBe(FILLED);
  });

  it("the payment can't be looked up: the hold is kept, the stay is still filled in", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    known();
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expect(await location()).toBe(FILLED);
    expect(releaseHold).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("another booking's id, no event, or a calendar error: today's address", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    known({ bookingId: "ARC-FFFFFFFF" });
    expect(await location()).toBe(PLAIN);
    getEvent.mockResolvedValue(null);
    expect(await location()).toBe(PLAIN);
    getEvent.mockRejectedValue(new Error("calendar down"));
    expect(await location()).toBe(PLAIN);
    error.mockRestore();
  });

  it("still being paid: the waiting page, as before", async () => {
    known();
    paystack("ongoing");
    expect(await location()).toBe("https://aracuya.com/reserve/confirmed?reference=ARC-1A2B3C4D");
  });
});

describe("GET /api/booking/cancel (Stripe)", () => {
  const BACK = "https://aracuya.com/reserve?payment=cancelled";
  const CONFIRMED = "https://aracuya.com/reserve/confirmed?session_id=cs_test_1";
  const booking = (over: Record<string, string>) =>
    getEvent.mockResolvedValue({
      extendedProperties: { private: { bookingId: "ARC-1A2B3C4D", status: "hold", provider: "stripe", paymentRef: "cs_test_1", payPage: "cs_test_1", ...over } },
    });
  const open = { status: "open", payment_status: "unpaid" };
  const paid = { status: "complete", payment_status: "paid" };

  beforeEach(() => {
    sessions.retrieve.mockReset();
    sessions.expire.mockReset().mockResolvedValue({ status: "expired", payment_status: "unpaid" });
    booking({});
  });

  it("not paid: the page is closed, the hold released, and the guest goes back to /reserve", async () => {
    sessions.retrieve.mockResolvedValue(open);
    const res = await cancel();
    expect(sessions.expire).toHaveBeenCalledWith("cs_test_1");
    expect(releaseHold).toHaveBeenCalledWith("evt_1");
    expect(res.headers.get("location")).toBe(BACK);
  });

  it("paid, not confirmed yet: the hold is kept and the guest lands on the confirmation", async () => {
    sessions.retrieve.mockResolvedValue(paid);
    const res = await cancel();
    expect(releaseHold).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe(CONFIRMED);
  });

  it("paid while the page was being closed: the same", async () => {
    sessions.retrieve.mockResolvedValueOnce(open).mockResolvedValue(paid);
    sessions.expire.mockRejectedValue(new Error("not open"));
    const res = await cancel();
    expect(releaseHold).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe(CONFIRMED);
  });

  it("the page can't be closed: it can still be paid, so the hold is kept", async () => {
    sessions.retrieve.mockResolvedValue(open);
    sessions.expire.mockRejectedValue(new Error("Stripe down"));
    const res = await cancel();
    expect(releaseHold).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe(BACK);
  });

  it("confirmed: the confirmation by its session, as paymentRef is the payment intent by then", async () => {
    booking({ status: "confirmed", paymentRef: "pi_1" });
    const res = await cancel();
    expect(releaseHold).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe(CONFIRMED);
  });

  it("confirmed without a known session: back to /reserve, as before", async () => {
    booking({ status: "confirmed", paymentRef: "pi_1", payPage: "" });
    expect((await cancel()).headers.get("location")).toBe(BACK);
  });
});
