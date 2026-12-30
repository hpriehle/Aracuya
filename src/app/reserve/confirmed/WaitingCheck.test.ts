import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const verifyTransaction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/payments/paystack", async (orig) => ({ ...(await orig<object>()), verifyTransaction }));
const settleUnpaidPaystack = vi.hoisted(() => vi.fn());
vi.mock("@/lib/booking/confirm", () => ({ settleUnpaidPaystack }));

import { MAX_CHECKS, untilSettled } from "./WaitingCheck";
import { GET } from "./status/route";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps asking through a failed ask and stops once settled", async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json({ waiting: true }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ error: "Could not check" }, { status: 502 }))
    .mockResolvedValueOnce(Response.json({ waiting: false }));
  const settled = untilSettled("ARC-1A2B3C4D", new AbortController().signal);
  await vi.runAllTimersAsync();
  expect(await settled).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(4);
});

it("gives up at the limit", async () => {
  fetchMock.mockImplementation(async () => Response.json({ waiting: true }));
  const settled = untilSettled("ARC-1A2B3C4D", new AbortController().signal);
  await vi.runAllTimersAsync();
  expect(await settled).toBe(false);
  expect(fetchMock).toHaveBeenCalledTimes(MAX_CHECKS);
});

it("asks nothing more once the guest leaves the page", async () => {
  const leaving = new AbortController();
  const settled = untilSettled("ARC-1A2B3C4D", leaving.signal);
  leaving.abort();
  await vi.runAllTimersAsync();
  expect(await settled).toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();
});

const status = async (reference: string) => {
  const res = await GET(new NextRequest(`https://aracuya.com/reserve/confirmed/status?reference=${reference}`));
  return [res.status, (await res.json()).waiting];
};

it("the status route: paid and failed are settled, pending waits, an error is no answer", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  verifyTransaction.mockResolvedValue({ status: "success" });
  expect(await status("ARC-1A2B3C4D")).toEqual([200, false]);
  expect(settleUnpaidPaystack).not.toHaveBeenCalled();
  verifyTransaction.mockResolvedValue({ status: "ongoing" });
  settleUnpaidPaystack.mockResolvedValue(true);
  expect(await status("ARC-1A2B3C4D")).toEqual([200, true]);
  settleUnpaidPaystack.mockResolvedValue(false);
  expect(await status("ARC-1A2B3C4D")).toEqual([200, false]);
  verifyTransaction.mockRejectedValue(new Error("down"));
  expect(await status("ARC-1A2B3C4D")).toEqual([502, undefined]);
  expect(await status("nope")).toEqual([400, undefined]);
});
