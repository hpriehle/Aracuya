import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const paystack = vi.hoisted(() => ({ verifyTransaction: vi.fn() }));
vi.mock("@/lib/payments/paystack", async (orig) => ({ ...(await orig<object>()), ...paystack }));
const confirm = vi.hoisted(() => ({ finalizePaystackTransaction: vi.fn(), settleUnpaidPaystack: vi.fn() }));
vi.mock("@/lib/booking/confirm", async (orig) => ({ ...(await orig<object>()), ...confirm }));
vi.mock("@/lib/meta/pixel", () => ({ MetaEvent: () => null }));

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
