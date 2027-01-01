// What the guest typed in the booking form leaves the tab once they see a paid and confirmed booking, and only then.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

// A server render runs no effects: run them at once, as the browser does after it shows the page.
vi.mock("react", async (orig) => ({ ...(await orig<object>()), useEffect: (run: () => void) => void run() }));
const paystack = vi.hoisted(() => ({ verifyTransaction: vi.fn() }));
vi.mock("@/lib/payments/paystack", async (orig) => ({ ...(await orig<object>()), ...paystack }));
const confirm = vi.hoisted(() => ({ finalizePaystackTransaction: vi.fn(), finalizeStripeSession: vi.fn(), settleUnpaidPaystack: vi.fn() }));
vi.mock("@/lib/booking/confirm", async (orig) => ({ ...(await orig<object>()), ...confirm }));
const retrieve = vi.hoisted(() => vi.fn());
vi.mock("@/lib/payments/stripe", async (orig) => ({ ...(await orig<object>()), getStripe: () => ({ checkout: { sessions: { retrieve } } }) }));
vi.mock("@/lib/meta/pixel", () => ({ MetaEvent: () => null }));
vi.mock("./WaitingCheck", () => ({ WaitingCheck: () => null, CheckAgain: () => null }));

import { readDraft, writeDraft } from "@/lib/booking/draft";
import ConfirmedPage from "./page";

const PAYSTACK = { reference: "ARC-1A2B3C4D" };
const STRIPE = { session_id: "cs_test_1" };
const metadata = { bookingId: "ARC-1A2B3C4D", roomsLabel: "1 Room", checkIn: "2027-01-08", checkOut: "2027-01-10", nights: "2", guests: "2", totalGhs: "1400" };
const paystackPaid = () => paystack.verifyTransaction.mockResolvedValue({ status: "success", amount: 140000, currency: "GHS", channel: "mobile_money", metadata });
const stripePaid = () => retrieve.mockResolvedValue({ payment_status: "paid", amount_total: 14000, currency: "usd", metadata });

/** The name still in the tab after the guest saw the page. */
async function nameAfter(query: object, title: string) {
  writeDraft({ name: "Ama", national: "024 123 4567", email: "ama@example.com" });
  const html = renderToStaticMarkup(await ConfirmedPage({ searchParams: Promise.resolve(query) }));
  expect(html.replace(/&#x27;/g, "'")).toContain(title);
  return readDraft().name;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const stored = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) });
});

it("paid and confirmed: cleared", async () => {
  paystackPaid();
  confirm.finalizePaystackTransaction.mockResolvedValue({});
  expect(await nameAfter(PAYSTACK, "Your stay is confirmed")).toBeUndefined();
  stripePaid();
  confirm.finalizeStripeSession.mockResolvedValue({});
  expect(await nameAfter(STRIPE, "Your stay is confirmed")).toBeUndefined();
});

it("paid but not confirmed: kept", async () => {
  paystackPaid();
  confirm.finalizePaystackTransaction.mockResolvedValue(null);
  expect(await nameAfter(PAYSTACK, "Payment received")).toBe("Ama");
  stripePaid();
  confirm.finalizeStripeSession.mockResolvedValue(null);
  expect(await nameAfter(STRIPE, "Payment received")).toBe("Ama");
});

it("unpaid, still waiting, not reached or not found: kept", async () => {
  paystack.verifyTransaction.mockResolvedValue({ status: "ongoing" });
  confirm.settleUnpaidPaystack.mockResolvedValue(true);
  expect(await nameAfter(PAYSTACK, "Waiting for your approval")).toBe("Ama");
  confirm.settleUnpaidPaystack.mockResolvedValue(false);
  expect(await nameAfter(PAYSTACK, "Payment not completed")).toBe("Ama");
  paystack.verifyTransaction.mockRejectedValue(new Error("Paystack down"));
  expect(await nameAfter(PAYSTACK, "We can't check your payment right now")).toBe("Ama");
  retrieve.mockResolvedValue({ payment_status: "unpaid" });
  expect(await nameAfter(STRIPE, "Payment not completed")).toBe("Ama");
  retrieve.mockRejectedValue(new Error("Stripe down"));
  expect(await nameAfter(STRIPE, "We can't check your payment right now")).toBe("Ama");
  expect(await nameAfter({}, "We couldn't find that booking")).toBe("Ama");
});
