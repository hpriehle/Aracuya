// The Paystack webhook only acts on a body signed with our secret key
// (x-paystack-signature, HMAC-SHA512), and re-fetches the payment itself.

import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const finalizePaystackTransaction = vi.fn(async (_tx: unknown) => null);
vi.mock("@/lib/booking/confirm", () => ({ finalizePaystackTransaction }));

const { POST } = await import("./route");

const KEY = "sk_test_unit";
const TX = { status: "success", reference: "ARC-1A2B3C4D" };
const fetchMock = vi.fn();

function post(body: string, signature?: string) {
  return POST(
    new NextRequest("http://localhost/api/paystack/webhook", {
      method: "POST",
      body,
      headers: signature ? { "x-paystack-signature": signature } : {},
    })
  );
}
const sign = (body: string, key = KEY) => createHmac("sha512", key).update(body).digest("hex");
const charge = JSON.stringify({ event: "charge.success", data: { reference: "ARC-1A2B3C4D", status: "success" } });

beforeEach(() => {
  process.env.PAYSTACK_SECRET_KEY = KEY;
  finalizePaystackTransaction.mockClear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json({ status: true, data: TX }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/paystack/webhook", () => {
  it("signed charge.success: verifies the payment with Paystack, then finalizes it", async () => {
    const res = await post(charge, sign(charge));
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.paystack.co/transaction/verify/ARC-1A2B3C4D");
    expect(finalizePaystackTransaction).toHaveBeenCalledWith(TX);
  });

  it.each([
    ["no signature", undefined],
    ["a signature made with another key", sign(charge, "sk_test_other")],
    ["a signature for a different body", sign(charge + " ")],
    ["garbage", "not-hex"],
  ])("rejects %s with 400 and does nothing", async (_name, signature) => {
    const res = await post(charge, signature);
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(finalizePaystackTransaction).not.toHaveBeenCalled();
  });

  it("rejects everything when the secret key is not set", async () => {
    delete process.env.PAYSTACK_SECRET_KEY;
    expect((await post(charge, sign(charge, ""))).status).toBe(400);
  });

  it("the same event delivered twice is accepted twice (finalizing is idempotent)", async () => {
    expect((await post(charge, sign(charge))).status).toBe(200);
    expect((await post(charge, sign(charge))).status).toBe(200);
    expect(finalizePaystackTransaction).toHaveBeenCalledTimes(2);
  });

  it("ignores other signed events", async () => {
    const other = JSON.stringify({ event: "transfer.success", data: { reference: "x" } });
    expect((await post(other, sign(other))).status).toBe(200);
    expect(finalizePaystackTransaction).not.toHaveBeenCalled();
  });

  it("answers 500 so Paystack retries when finalizing fails", async () => {
    finalizePaystackTransaction.mockRejectedValueOnce(new Error("calendar down"));
    expect((await post(charge, sign(charge))).status).toBe(500);
  });
});
