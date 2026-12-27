// The Christmas page's payment wording follows the Paystack switch, like the booking form on it.

import { afterEach, beforeEach, expect, it, vi } from "vitest";

const load = async () => (await import("./pay-text")).PAY_TEXT;
beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllEnvs());

it("Paystack off: card or WhatsApp, today's wording", async () => {
  vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "");
  expect(await load()).toEqual({
    description: "Book direct by card or on WhatsApp.",
    button: "Book by card",
    calendar: "then pay by card to book.",
  });
});

it("Paystack on: nothing says card only", async () => {
  vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "on");
  expect(await load()).toEqual({
    description: "Book direct online or on WhatsApp.",
    button: "Book online",
    calendar: "then pay online by card, Mobile Money or Ghana card to book.",
  });
});
