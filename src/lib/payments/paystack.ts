// Paystack (server-only). Ghanaian payers pay here, in GHS, on Paystack's
// hosted checkout page: Mobile Money on every network (MTN, Telecel,
// AirtelTigo) and Ghana-issued cards.
// Docs: https://paystack.com/docs/api/transaction/
//
// Env: PAYSTACK_SECRET_KEY (sk_test_... / sk_live_...). Paystack signs its
// webhooks with this same key, so there is no separate webhook secret.

import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Paystack's checkout page never expires, so the hold can't be matched to it
 * the way Stripe's is. A payment that lands after the hold has run out is not
 * confirmed automatically (the dates may have been sold); the owner is alerted.
 */
export const HOLD_MINUTES = 30;

export class PaystackNotConfiguredError extends Error {
  constructor() {
    super("Paystack is not configured");
  }
}

export class PaystackError extends Error {
  /** `unknownReference`: Paystack itself answered 400 or 404. Anything else (5xx, 429, a proxy's page) says nothing about the payment. */
  constructor(message: string, readonly unknownReference: boolean) {
    super(message);
  }
}

function secretKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new PaystackNotConfiguredError();
  return key;
}

export function isPaystackTestMode(): boolean {
  return !process.env.PAYSTACK_SECRET_KEY?.startsWith("sk_live_");
}

/** Long enough for a slow answer; with the calendar calls around it well inside Netlify's 60 s per function. */
const API_TIMEOUT_MS = 8_000;

async function api<T>(path: string, init?: { method: "POST"; body: unknown }): Promise<T> {
  const res = await fetch(`https://api.paystack.co${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      "Content-Type": "application/json",
    },
    body: init ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: T } | null;
  if (!res.ok || !data?.status || !data.data) {
    throw new PaystackError(
      `Paystack ${path.split("/").slice(0, 3).join("/")} failed: ${res.status} ${data?.message ?? ""}`,
      (res.status === 400 || res.status === 404) && !!data?.message
    );
  }
  return data.data;
}

/** Start a payment. Returns the checkout URL to send the guest to. */
export async function initializeTransaction(params: {
  email: string;
  amountGhs: number;
  /** Our booking ID; Paystack hands it back as `reference`. */
  reference: string;
  /** Paystack appends ?trxref=&reference= when sending the guest back. */
  callbackUrl: string;
  /** Where Paystack's "Cancel payment" link goes. */
  cancelUrl: string;
  metadata: Record<string, string>;
  /** Shown on the transaction in the Paystack dashboard. */
  dashboardFields: { label: string; value: string }[];
}): Promise<string> {
  const data = await api<{ authorization_url: string }>("/transaction/initialize", {
    method: "POST",
    body: {
      email: params.email,
      amount: Math.round(params.amountGhs * 100), // pesewas
      currency: "GHS",
      reference: params.reference,
      callback_url: params.callbackUrl,
      channels: ["mobile_money", "card"],
      metadata: {
        ...params.metadata,
        cancel_action: params.cancelUrl,
        custom_fields: params.dashboardFields.map((f) => ({
          display_name: f.label,
          variable_name: f.label.toLowerCase().replace(/\W+/g, "_"),
          value: f.value,
        })),
      },
    },
  });
  return data.authorization_url;
}

export interface PaystackTransaction {
  id: number;
  /** "success" is the only paid state; others include "abandoned", "failed", "ongoing", "pending". */
  status: string;
  reference: string;
  /** Pesewas. */
  amount: number;
  currency: string;
  channel: string;
  paid_at: string | null;
  customer?: { email?: string };
  metadata?: unknown;
}

/** The source of truth for a payment: ask Paystack directly, never trust a callback body. */
export async function verifyTransaction(reference: string): Promise<PaystackTransaction> {
  return api<PaystackTransaction>(`/transaction/verify/${encodeURIComponent(reference)}`);
}

/** verifyTransaction, or null when Paystack does not know the reference (nothing was started). Any other failure throws: "unknown" is not "unpaid". */
export async function findTransaction(reference: string): Promise<PaystackTransaction | null> {
  try {
    return await verifyTransaction(reference);
  } catch (err) {
    if (/ failed: 40[04] .*not found/i.test((err as Error).message)) return null;
    throw err;
  }
}

/** Unpaid and over, so the dates may go. Every other unpaid status can still turn into a payment (Mobile Money waiting for the PIN). */
export function endedUnpaid(tx: PaystackTransaction | null): boolean {
  return !tx || tx.status === "failed" || tx.status === "abandoned";
}

/** Our metadata, as strings. Paystack sometimes returns it JSON-encoded. */
export function transactionMetadata(tx: PaystackTransaction): Record<string, string> {
  let m = tx.metadata;
  if (typeof m === "string") {
    try {
      m = JSON.parse(m);
    } catch {
      return {};
    }
  }
  if (!m || typeof m !== "object") return {};
  return Object.fromEntries(
    Object.entries(m as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string")
  );
}

/** e.g. "GH₵4,500 by mobile money". */
export function paystackPaidLabel(tx: PaystackTransaction): string {
  const how = tx.channel === "mobile_money" ? "mobile money" : tx.channel === "card" ? "card" : tx.channel;
  const test = isPaystackTestMode() ? " (test)" : "";
  return `GH₵${(tx.amount / 100).toLocaleString("en-US")} by ${how}${test}`;
}

/** Webhooks carry x-paystack-signature: HMAC-SHA512 of the raw body, keyed with the secret key. */
export function isValidWebhookSignature(rawBody: string, signature: string | null): boolean {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key || !signature) return false;
  const expected = Buffer.from(createHmac("sha512", key).update(rawBody).digest("hex"));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
