import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const paystack = vi.hoisted(() => ({ verifyTransaction: vi.fn() }));
vi.mock("@/lib/payments/paystack", async (orig) => ({ ...(await orig<object>()), ...paystack }));
const confirm = vi.hoisted(() => ({ finalizePaystackTransaction: vi.fn(), finalizeStripeSession: vi.fn(), settleUnpaidPaystack: vi.fn() }));
vi.mock("@/lib/booking/confirm", async (orig) => ({ ...(await orig<object>()), ...confirm }));
const retrieve = vi.hoisted(() => vi.fn());
vi.mock("@/lib/payments/stripe", async (orig) => ({ ...(await orig<object>()), getStripe: () => ({ checkout: { sessions: { retrieve } } }) }));
vi.mock("@/lib/meta/capi", async (orig) => ({ ...(await orig<object>()), metaPurchaseSkipped: () => false }));
vi.mock("@/lib/meta/pixel", () => ({ MetaEvent: (p: { name: string; eventId: string }) => `[${p.name} ${p.eventId}]` }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ refresh: vi.fn() }) }));

import ConfirmedPage from "./page";

const html = async (searchParams: object) =>
  renderToStaticMarkup(await ConfirmedPage({ searchParams: Promise.resolve(searchParams) })).replace(/&amp;/g, "&");
const waText = (page: string) => decodeURIComponent(page.match(/href="https:\/\/wa\.me\/\d+\?text=([^"]*)"/)![1]);

beforeEach(() => vi.clearAllMocks());

// PR #34 (Paystack) and PR #46 (WhatsApp links ask dates + guests) met on this page; neither tested the pair.
it("a Paystack-paid booking shows as confirmed and its WhatsApp link carries the dates", async () => {
  paystack.verifyTransaction.mockResolvedValue({
    status: "success",
    amount: 140000,
    currency: "GHS",
    channel: "mobile_money",
    customer: { email: "guest@example.com" },
    metadata: { bookingId: "ARC-1A2B3C4D", roomsLabel: "1 Room", checkIn: "2027-01-08", checkOut: "2027-01-10", nights: "2", guests: "2", totalGhs: "1400" },
  });
  confirm.finalizePaystackTransaction.mockResolvedValue({});
  const page = await html({ reference: "ARC-1A2B3C4D" });
  expect(page).toContain("ARC-1A2B3C4D");
  expect(page).toContain("GH₵1,400 by mobile money");
  expect(waText(page)).toBe("Hello Aracuya, I have a question.\nMy dates: Fri, January 8, 2027 to Sun, January 10, 2027\nGuests: 2");
});

it("a Paystack payment still waiting says so, and the WhatsApp link asks for dates and guests", async () => {
  paystack.verifyTransaction.mockResolvedValue({ status: "ongoing" });
  confirm.settleUnpaidPaystack.mockResolvedValue(true);
  const page = await html({ reference: "ARC-1A2B3C4D" });
  expect(page).toContain("Waiting for your approval");
  expect(waText(page)).toBe("Hello Aracuya, I have a question.\nMy dates: \nGuests: ");
});

const metadata = { bookingId: "ARC-1A2B3C4D", roomsLabel: "1 Room", checkIn: "2027-01-08", checkOut: "2027-01-10", nights: "2", guests: "2", totalGhs: "1400" };
const paidStates = [
  {
    provider: "Paystack",
    query: { reference: "ARC-1A2B3C4D" },
    pay: (booking: object | null) => {
      paystack.verifyTransaction.mockResolvedValue({ status: "success", amount: 140000, currency: "GHS", channel: "mobile_money", metadata });
      confirm.finalizePaystackTransaction.mockResolvedValue(booking);
    },
  },
  {
    provider: "Stripe",
    query: { session_id: "cs_test_1" },
    pay: (booking: object | null) => {
      retrieve.mockResolvedValue({ payment_status: "paid", amount_total: 14000, currency: "usd", metadata });
      confirm.finalizeStripeSession.mockResolvedValue(booking);
    },
  },
];
const SELF_CHECK = "This page checks by itself";
const OLD_LINE = "We&#x27;ll message you on WhatsApp with directions and arrival details.";

it.each(paidStates)("$provider, paid and confirmed: directions, one map link, one Purchase", async ({ query, pay }) => {
  pay({});
  const page = await html(query);
  expect(page).toContain("Your stay is confirmed");
  expect(page).toContain("Check-in is from 3 PM and check-out is by 11 AM.");
  expect(page).toContain("about 90 km west of Takoradi");
  expect(page).toContain("five to seven hours by road");
  expect(page.match(/href="https:\/\/maps\.app\.goo\.gl\/9zerxQJ4aBhSL2n48"/g)).toHaveLength(1);
  expect(page).toContain("Tell us on WhatsApp what time you expect to arrive.");
  expect(page).toContain("Message us on WhatsApp");
  expect(page).not.toContain(OLD_LINE);
  expect(page).not.toContain(SELF_CHECK);
  expect(page.match(/\[Purchase [^\]]*\]/g)).toEqual(["[Purchase ARC-1A2B3C4D]"]);
  expect(page).not.toMatch(/paystack|stripe/i);
});

it.each(paidStates)("$provider, paid but not confirmed: today's wording, no directions, no Purchase", async ({ query, pay }) => {
  pay(null);
  const page = await html(query);
  expect(page).toContain("Payment received");
  expect(page).toContain(OLD_LINE);
  expect(page).not.toMatch(/Getting here|maps\.app|\[Purchase/);
  expect(page).not.toContain(SELF_CHECK);
});

it("only the waiting state checks by itself", async () => {
  paystack.verifyTransaction.mockResolvedValue({ status: "ongoing" });
  confirm.settleUnpaidPaystack.mockResolvedValue(true);
  const waiting = await html({ reference: "ARC-1A2B3C4D" });
  expect(waiting).toContain(SELF_CHECK);
  expect(waiting).not.toMatch(/Getting here|\[Purchase/);

  confirm.settleUnpaidPaystack.mockResolvedValue(false);
  const unpaid = await html({ reference: "ARC-1A2B3C4D" });
  expect(unpaid).toContain("Payment not completed");
  expect(unpaid).not.toContain(SELF_CHECK);
  expect(unpaid).not.toMatch(/Getting here|\[Purchase/);
  expect(await html({})).not.toContain(SELF_CHECK);
});

it.each([
  ["confirmed", {}],
  ["not confirmed", null],
])("paid by Mobile Money without an email, %s: no email and no receipt sentence", async (_name, booking) => {
  const tx = { status: "success", amount: 140000, currency: "GHS", channel: "mobile_money", metadata };
  confirm.finalizePaystackTransaction.mockResolvedValue(booking);
  paystack.verifyTransaction.mockResolvedValue({ ...tx, customer: { email: "arc-1a2b3c4d@no-email.aracuya.com" } });
  expect(await html({ reference: "ARC-1A2B3C4D" })).not.toMatch(/no-email|receipt|email/i);
  paystack.verifyTransaction.mockResolvedValue({ ...tx, customer: { email: "guest@example.com" } });
  expect(await html({ reference: "ARC-1A2B3C4D" })).toContain("A receipt is on its way to guest@example.com.");
});

it("Stripe, paid while the calendar is down: the guest still sees the payment, no Purchase", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  retrieve.mockResolvedValue({ payment_status: "paid", amount_total: 14000, currency: "usd", metadata });
  confirm.finalizeStripeSession.mockRejectedValue(Object.assign(new Error("Google 503"), { code: 503 }));
  const page = await html({ session_id: "cs_test_1" });
  expect(page).toContain("Payment received");
  expect(page).toContain("ARC-1A2B3C4D");
  expect(page).toContain("$140.00 USD by card");
  expect(page).toContain("Back to home");
  expect(page).not.toMatch(/find that booking|Try again|\[Purchase/);

  // Stripe itself down: we don't know that they paid.
  retrieve.mockRejectedValue(new Error("Stripe down"));
  expect(await html({ session_id: "cs_test_1" })).toContain("check your payment right now");
  error.mockRestore();
});

it("Paystack, paid while the calendar is down: the guest still sees the payment, no Purchase", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  paystack.verifyTransaction.mockResolvedValue({ status: "success", amount: 140000, currency: "GHS", channel: "mobile_money", metadata });
  confirm.finalizePaystackTransaction.mockRejectedValue(Object.assign(new Error("Google 503"), { code: 503 }));
  const page = await html({ reference: "ARC-1A2B3C4D" });
  expect(page).toContain("Payment received");
  expect(page).toContain("ARC-1A2B3C4D");
  expect(page).toContain("GH₵1,400 by mobile money");
  expect(page).toContain("Back to home");
  expect(page).not.toMatch(/find that booking|Try again|\[Purchase/);
  error.mockRestore();
});

it.each([
  ["failed", "Payment not completed"],
  ["abandoned", "Payment not completed"],
  ["ongoing", "Waiting for your approval"],
])("Paystack, %s while the calendar is down: %s", async (status, title) => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  paystack.verifyTransaction.mockResolvedValue({ status });
  confirm.settleUnpaidPaystack.mockRejectedValue(Object.assign(new Error("Google 503"), { code: 503 }));
  const page = await html({ reference: "ARC-1A2B3C4D" });
  expect(page).toContain(title);
  expect(page).not.toContain("find that booking");
  error.mockRestore();
});

it("Paystack itself down: we don't know that they paid, so the page doesn't say so", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  paystack.verifyTransaction.mockRejectedValue(new Error("Paystack down"));
  const page = await html({ reference: "ARC-1A2B3C4D" });
  expect(page).toContain("check your payment right now");
  expect(page).not.toMatch(/Payment received|Payment not completed|Waiting for your approval/);
  error.mockRestore();
});
