// Tell Abeiku (the partner system) about every paid booking: Abeiku credits
// the partner when there is a ref code and shows all Aracuya bookings on one
// calendar. Contract agreed with the abeiku desk on 2026-11-14 (guest, room
// and no-ref fields added the same day); Abeiku is idempotent on
// booking_ref + event.
//
// The report carries the guest's email and phone. They go to Abeiku only and
// are never logged.
//
// Never throws and never waits more than 5 seconds in all, up to 2 retries
// included: a booking must not depend on Abeiku being up.

import type Stripe from "stripe";
import { realEmail } from "@/lib/bot/source";
import { transactionMetadata, type PaystackTransaction } from "@/lib/payments/paystack";

const DEFAULT_URL = "https://abeiku.com/api/public/referral/aracuya/booking";
const TIMEOUT_MS = 5_000;
const RETRY_AFTER_MS = [300, 900];

export interface ReferralReport {
  event: "paid";
  booking_ref: string;
  /** Partner ref code, or null for a booking that came in without one. */
  ref_code: string | null;
  check_in: string | null;
  check_out: string | null;
  nights: number | null;
  /**
   * Nights only, in USD. Aracuya adds no fees today, so for a card (USD) it
   * equals amount_paid. Paystack is paid in GH₵: this is the total converted
   * at the rate when the guest started paying, or null if no rate was known.
   */
  room_total_usd: number | null;
  total_ghs: number | null;
  ghs_per_usd: number | null;
  amount_paid: number;
  currency: string;
  paid_at: string;
  guest_name: string | null;
  guest_email: string | null;
  guest_phone: string | null;
  /** Aracuya is one listing booked by room count: id is "1", "2" or "3". */
  room: { id: string; name: string } | null;
  rooms_count: number | null;
  guests: number | null;
  /** "whatsapp_bot" for a booking the WhatsApp bot made, null for one made on the site. */
  source: string | null;
}

const num = (v: string | undefined) => {
  const n = Number(v);
  return v && Number.isFinite(n) ? n : null;
};

/** The report for a paid session, or null if it carries no booking. */
export function buildReferralReport(
  session: Stripe.Checkout.Session,
  paidAt: Date = new Date()
): ReferralReport | null {
  const m = session.metadata ?? {};
  if (!m.bookingId) return null;
  const amount = (session.amount_total ?? 0) / 100;
  return {
    event: "paid",
    booking_ref: m.bookingId,
    ref_code: m.refCode || null,
    check_in: m.checkIn || null,
    check_out: m.checkOut || null,
    nights: num(m.nights),
    room_total_usd: amount,
    total_ghs: num(m.totalGhs),
    ghs_per_usd: num(m.ghsPerUsd),
    amount_paid: amount,
    currency: session.currency ?? "usd",
    paid_at: paidAt.toISOString(),
    guest_name: m.guestName || null,
    guest_email: realEmail(session.customer_email || session.customer_details?.email) ?? null,
    guest_phone: m.guestPhone || null,
    room: m.rooms ? { id: m.rooms, name: m.roomsLabel || m.rooms } : null,
    rooms_count: num(m.rooms),
    guests: num(m.guests),
    source: m.source || null,
  };
}

/** The report for a paid Paystack transaction (GH₵), or null if it carries no booking. */
export function buildPaystackReferralReport(
  tx: PaystackTransaction,
  paidAt: Date = new Date()
): ReferralReport | null {
  const m = transactionMetadata(tx);
  if (!m.bookingId) return null;
  const totalGhs = num(m.totalGhs);
  const ghsPerUsd = num(m.ghsPerUsd);
  return {
    event: "paid",
    booking_ref: m.bookingId,
    ref_code: m.refCode || null,
    check_in: m.checkIn || null,
    check_out: m.checkOut || null,
    nights: num(m.nights),
    room_total_usd: totalGhs && ghsPerUsd ? Math.round((totalGhs / ghsPerUsd) * 100) / 100 : null,
    total_ghs: totalGhs,
    ghs_per_usd: ghsPerUsd,
    amount_paid: tx.amount / 100,
    currency: tx.currency.toLowerCase(),
    paid_at: paidAt.toISOString(),
    guest_name: m.guestName || null,
    guest_email: realEmail(tx.customer?.email) ?? null,
    guest_phone: m.guestPhone || null,
    room: m.rooms ? { id: m.rooms, name: m.roomsLabel || m.rooms } : null,
    rooms_count: num(m.rooms),
    guests: num(m.guests),
    source: m.source || null,
  };
}

/** `build` runs inside the try: a malformed payment must not break the booking either. */
async function send(build: () => ReferralReport | null, bookingRef: string | undefined): Promise<void> {
  try {
    const secret = process.env.ABEIKU_REFERRAL_SECRET;
    if (!secret) return;
    const report = build();
    if (!report) return;

    const init: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify(report),
      signal: AbortSignal.timeout(TIMEOUT_MS), // one limit for all tries
    };
    const attempt = async (retries: number[]): Promise<Response> => {
      const res = await fetch(process.env.ABEIKU_REFERRAL_URL || DEFAULT_URL, init).catch((err) => {
        if (!retries.length || init.signal!.aborted) throw err;
        return null;
      });
      if (res && (res.status < 500 || !retries.length)) return res;
      await new Promise((r) => setTimeout(r, retries[0]));
      return attempt(retries.slice(1));
    };
    const res = await attempt(RETRY_AFTER_MS);
    if (!res.ok) {
      // Status only: Abeiku's error body could echo the guest's email or phone.
      console.error("[referral] Abeiku report failed", report.booking_ref, res.status);
    }
  } catch (err) {
    console.error("[referral] Abeiku report failed", bookingRef, err);
  }
}

export function reportReferralBooking(session: Stripe.Checkout.Session): Promise<void> {
  return send(() => buildReferralReport(session), session.metadata?.bookingId);
}

export function reportPaystackReferralBooking(tx: PaystackTransaction): Promise<void> {
  return send(() => buildPaystackReferralReport(tx), tx.reference);
}
