import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { findTransaction, initializeTransaction, verifyTransaction } from "./paystack";

const start = () =>
  initializeTransaction({ email: "a@example.com", amountGhs: 700, reference: "ARC-1", callbackUrl: "", cancelUrl: "", metadata: {}, dashboardFields: [] });

beforeEach(() => vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_test_unit"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([["initialize", start], ["verify", () => verifyTransaction("ARC-1")]])("%s: one try, given up after 8 s", async (_name, call) => {
  const limit = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
  const hangs = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))));
  vi.stubGlobal("fetch", hangs);
  const answer = expect(call()).rejects.toThrow("timed out");
  limit.abort(new DOMException("timed out", "TimeoutError"));
  await answer;
  expect(timeout).toHaveBeenCalledWith(8_000);
  expect(hangs).toHaveBeenCalledTimes(1);
});

it("findTransaction: null only when Paystack says it does not know the reference", async () => {
  const answers = (status: number, message: string) => vi.stubGlobal("fetch", async () => Response.json({ status: false, message }, { status }));
  for (const status of [400, 404]) {
    answers(status, "Transaction reference not found");
    expect(await findTransaction("ARC-1")).toBeNull();
  }
  answers(401, "Invalid key");
  await expect(findTransaction("ARC-1")).rejects.toThrow("401");
  answers(500, "not found");
  await expect(findTransaction("ARC-1")).rejects.toThrow("500");
});
