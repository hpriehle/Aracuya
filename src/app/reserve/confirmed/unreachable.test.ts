// The real Paystack and Stripe clients against a stand-in network: what the guest reads for each kind of answer.
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import Stripe from "stripe";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const confirm = vi.hoisted(() => ({ finalizePaystackTransaction: vi.fn(), finalizeStripeSession: vi.fn(), settleUnpaidPaystack: vi.fn() }));
vi.mock("@/lib/booking/confirm", async (orig) => ({ ...(await orig<object>()), ...confirm }));
vi.mock("@/lib/payments/stripe", async (orig) => ({
  ...(await orig<object>()),
  getStripe: () => new Stripe("sk_test_unit", { httpClient: Stripe.createFetchHttpClient((...a: Parameters<typeof fetch>) => fetch(...a)) }),
}));
vi.mock("@/lib/meta/capi", async (orig) => ({ ...(await orig<object>()), metaPurchaseSkipped: () => false }));
vi.mock("@/lib/meta/pixel", () => ({ MetaEvent: (p: { name: string }) => `[${p.name}]` }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ refresh: vi.fn() }) }));

import ConfirmedPage from "./page";
import { GET } from "./status/route";
import { untilSettled } from "./WaitingCheck";

const REF = "ARC-1A2B3C4D";
const network = vi.fn<typeof fetch>();
const html = async (searchParams: object) => renderToStaticMarkup(await ConfirmedPage({ searchParams: Promise.resolve(searchParams) })).replace(/&#x27;/g, "'");
const status = async () => {
  const res = await GET(new NextRequest(`http://localhost/reserve/confirmed/status?reference=${REF}`));
  return [res.status, (await res.json()).waiting];
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_test_unit");
  vi.stubGlobal("fetch", network);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const down: [string, () => Promise<Response>][] = [
  ["network error", async () => Promise.reject(new TypeError("fetch failed"))],
  ["time limit", async () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
  ["500", async () => Response.json({ status: false, message: "not found", error: { type: "api_error", message: "x" } }, { status: 500 })],
  ["429", async () => Response.json({ status: false, message: "Too many", error: { type: "rate_limit_error", message: "x" } }, { status: 429 })],
  ["a proxy's 404 page", async () => new Response("<html>", { status: 404 })],
];
const CANT_CHECK = "We can't check your payment right now";
const TODAY = "We couldn't find that booking";
const SELF_CHECK = "This page checks by itself";

it.each(down)("Paystack, %s: can't check, don't pay again, keeps checking", async (_name, answer) => {
  network.mockImplementation(answer);
  const page = await html({ reference: REF });
  expect(page).toContain(CANT_CHECK);
  expect(page).toContain("If you approved it, please don't pay again.");
  expect(page).toContain(SELF_CHECK);
  expect(page).toContain("Message us on WhatsApp");
  expect(page).toContain("Back to home");
  expect(page).not.toMatch(/Try again|href="\/reserve"|\[Purchase|find that booking/);
  expect(await status()).toEqual([502, undefined]);
});

it.each(down)("Stripe, %s: can't check, don't pay again, a button and no claim to check by itself", async (_name, answer) => {
  network.mockImplementation(answer);
  const page = await html({ session_id: "cs_test_1" });
  expect(page).toContain(CANT_CHECK);
  expect(page).toContain("If you approved it, please don't pay again.");
  expect(page).toMatch(/<button[^>]*>Check again<\/button>/);
  expect(page).toContain("Message us on WhatsApp");
  expect(page).not.toMatch(/Try again|href="\/reserve"|\[Purchase|find that booking|checks by itself/);
});

it.each([400, 404])("Paystack does not know the reference (%i): today's page, and the self-check ends on it", async (code) => {
  network.mockImplementation(async () => Response.json({ status: false, message: "Transaction reference not found" }, { status: code }));
  const page = await html({ reference: REF });
  expect(page).toContain(TODAY);
  expect(page).toMatch(/href="\/reserve"[^>]*>Try again/);
  expect(page).not.toMatch(/checks by itself|Check again/);
  expect(await status()).toEqual([200, false]);
});

it("Stripe does not know the session: today's page", async () => {
  network.mockImplementation(async () =>
    Response.json({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such checkout.session" } }, { status: 404 })
  );
  const page = await html({ session_id: "cs_test_1" });
  expect(page).toContain(TODAY);
  expect(page).toMatch(/href="\/reserve"[^>]*>Try again/);
  expect(page).not.toContain("Check again");
});

it.each([{}, { reference: "ARC-nope" }, { session_id: "nope" }])("no or a malformed link %o: today's page, nobody asked", async (query) => {
  const page = await html(query);
  expect(page).toContain(TODAY);
  expect(page).toMatch(/href="\/reserve"[^>]*>Try again/);
  expect(network).not.toHaveBeenCalled();
});

it.each([true, false])("the can't-check page goes through failed checks and ends on the first answer, waiting %s", async (waiting) => {
  vi.useFakeTimers();
  network
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ error: "Could not check" }, { status: 502 }))
    .mockResolvedValueOnce(Response.json({ waiting }));
  const settled = untilSettled(REF, new AbortController().signal, true);
  await vi.runAllTimersAsync();
  expect(await settled).toBe(true);
  expect(network).toHaveBeenCalledTimes(3);
});
