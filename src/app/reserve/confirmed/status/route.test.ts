import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const verifyTransaction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/payments/paystack", async (orig) => ({ ...(await orig<object>()), verifyTransaction }));
const settleUnpaidPaystack = vi.hoisted(() => vi.fn());
vi.mock("@/lib/booking/confirm", async (orig) => ({ ...(await orig<object>()), settleUnpaidPaystack }));

import { GET } from "./route";

const ask = () => GET(new NextRequest("http://localhost/reserve/confirmed/status?reference=ARC-1A2B3C4D"));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it.each([
  ["failed", false],
  ["abandoned", false],
  ["ongoing", true],
])("%s while the calendar is down: waiting %s", async (status, waiting) => {
  verifyTransaction.mockResolvedValue({ status });
  settleUnpaidPaystack.mockRejectedValue(Object.assign(new Error("Google 503"), { code: 503 }));
  const res = await ask();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ waiting });
});

it("Paystack itself down: 502, so the page keeps waiting", async () => {
  verifyTransaction.mockRejectedValue(new Error("Paystack down"));
  expect((await ask()).status).toBe(502);
});
