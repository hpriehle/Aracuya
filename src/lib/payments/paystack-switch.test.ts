// The browser's Mobile Money switch (NEXT_PUBLIC_PAYSTACK) follows PAYSTACK_SECRET_KEY at build time.

import { beforeEach, expect, it, vi } from "vitest";

const load = async () => (await import("../../../next.config")).default.env?.NEXT_PUBLIC_PAYSTACK;

beforeEach(() => vi.resetModules());

it("no key: off, so Mobile Money stays the WhatsApp request", async () => {
  delete process.env.PAYSTACK_SECRET_KEY;
  expect(await load()).toBe("");
});

it("key set: on, so Mobile Money and Ghana cards pay through Paystack", async () => {
  process.env.PAYSTACK_SECRET_KEY = "sk_test_unit";
  expect(await load()).toBe("on");
});
