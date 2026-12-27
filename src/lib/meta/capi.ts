// Meta Conversions API: the server-side Purchase for a paid booking.
// Env: META_PIXEL_ID, META_CAPI_TOKEN, optional META_TEST_EVENT_CODE.
// The browser pixel fires Purchase with the same event_id (the booking ref)
// on the confirmation page; Meta counts the pair once.

import { createHash } from "node:crypto";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import type { NextRequest } from "next/server";
import type { BookingProps } from "@/lib/booking/calendar";
import { siteOrigin } from "@/lib/booking/origin";
import { UTM_COOKIE, parseUtm } from "@/lib/referral";
import { PRICE_COOKIE, termNow } from "@/lib/ab/price";

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

/** The ad click (utm_*, fbclid) from the aracuya_utm cookie; the split's term carries the price this request is charged (termNow). */
export function visitUtm(request: NextRequest): Record<string, string> {
  const utm = parseUtm(new URLSearchParams(request.cookies.get(UTM_COOKIE)?.value ?? ""));
  if (utm.utm_term) utm.utm_term = termNow(utm.utm_term, request.cookies.get(PRICE_COOKIE)?.value, request.headers.get("user-agent"));
  return utm;
}

/** What Meta needs from the guest's browser, read when checkout starts and kept on the booking. */
export function metaBrowserProps(request: NextRequest): BookingProps {
  const props: BookingProps = {
    metaUrl: `${siteOrigin(request)}/reserve/confirmed`,
    metaIp:
      request.headers.get("x-nf-client-connection-ip") ??
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      "",
    metaUa: (request.headers.get("user-agent") ?? "").slice(0, 500),
    metaFbp: (request.cookies.get("_fbp")?.value ?? "").slice(0, 200),
    metaFbc: (request.cookies.get("_fbc")?.value ?? "").slice(0, 500),
    // The ad click that brought the guest (first touch), kept on the booking.
    ...visitUtm(request),
  };
  return Object.fromEntries(Object.entries(props).filter(([, v]) => v));
}

/** Test payments (Stripe test mode, sandbox) only reach Meta as test events. */
export function metaPurchaseSkipped(test: boolean): boolean {
  return test && !process.env.META_TEST_EVENT_CODE;
}

/** value/currency are left out for events without a price (Contact). */
type Payment = {
  value?: number;
  currency?: string;
  test?: boolean;
  /** When the sale happened (ms), for a booking reported later. Default: now. */
  time?: number;
  /** Meta's action_source. Default "website"; a booking the manager enters has no browser, so it is "chat". */
  actionSource?: string;
};
export type MetaResult = "sent" | "failed" | "skipped";

/**
 * Send one Purchase for a confirmed booking. Call it only when the booking is
 * newly confirmed. Never throws: a Meta failure must not break a booking.
 */
export const sendMetaPurchase = (booking: BookingProps, payment: Payment) =>
  sendMetaEvent("Purchase", booking, payment);

/** One server-side event (Purchase, Lead, InitiateCheckout) with the booking ref as event_id. Never throws. */
export async function sendMetaEvent(eventName: string, booking: BookingProps, payment: Payment): Promise<MetaResult> {
  const pixelId = process.env.META_PIXEL_ID;
  const token = process.env.META_CAPI_TOKEN;
  if (!pixelId || !token || !booking.bookingId || metaPurchaseSkipped(!!payment.test)) return "skipped";

  try {
    const phone = parsePhoneNumberFromString(booking.guestPhone ?? "");
    const names = (booking.guestName ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hashed = {
      em: booking.guestEmail?.trim().toLowerCase(),
      ph: phone?.number.slice(1), // E.164 without the "+"
      fn: names[0],
      ln: names.length > 1 ? names[names.length - 1] : undefined,
      country: phone?.country?.toLowerCase(),
    };
    const plain = {
      client_ip_address: booking.metaIp,
      client_user_agent: booking.metaUa,
      fbp: booking.metaFbp,
      fbc: booking.metaFbc,
    };
    const user_data = Object.fromEntries([
      ...Object.entries(hashed).filter(([, v]) => v).map(([k, v]) => [k, [sha256(v!)]]),
      ...Object.entries(plain).filter(([, v]) => v),
    ]);

    const testCode = process.env.META_TEST_EVENT_CODE;
    const res = await fetch(`https://graph.facebook.com/v26.0/${pixelId}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        data: [
          {
            event_name: eventName,
            event_time: Math.floor((payment.time ?? Date.now()) / 1000),
            event_id: booking.bookingId,
            action_source: payment.actionSource ?? "website",
            event_source_url: booking.metaUrl || "https://aracuya.com/reserve/confirmed",
            user_data,
            custom_data: {
              value: payment.value,
              currency: payment.currency,
              order_id: booking.bookingId,
              ...Object.fromEntries(Object.entries(booking).filter(([k]) => k.startsWith("utm_"))),
            },
          },
        ],
        ...(testCode ? { test_event_code: testCode } : {}),
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) console.error(`[meta] ${eventName} rejected`, res.status, (await res.text()).slice(0, 300));
    return res.ok ? "sent" : "failed";
  } catch (err) {
    console.error(`[meta] ${eventName} failed`, booking.bookingId, err);
    return "failed";
  }
}
