// Paystack's "Cancel payment" link: an unpaid hold is released, a paid one is not.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getEvent = vi.fn();
const releaseHold = vi.fn(async (_id: string) => {});
vi.mock("@/lib/booking/calendar", () => ({ getEvent, releaseHold }));
vi.mock("@/lib/payments/stripe", () => ({ getStripe: vi.fn() }));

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
});
