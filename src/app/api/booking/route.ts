// POST /api/booking — validate, price, hold the dates, start payment.
//
// Body: { rooms, checkIn, checkOut, name, email, phone, guests, method, website, eventId }
//   method:     "card" (Stripe, USD: cards issued outside Ghana)
//             | "momo" (Paystack, GHS: Mobile Money on any network, Ghana cards)
//   email:      optional
//   website:    honeypot, must be empty
//   eventId:    optional "IC-…": send InitiateCheckout via CAPI with this id. The site no longer sends
//               it (the event fires when the guest form opens, see /api/booking/lead).
// Response: { url } — redirect the browser there to pay

import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { siteOrigin } from "@/lib/booking/origin";
import { phoneError } from "@/lib/booking/phone";
import { sendFormMessage } from "@/lib/booking/form-message";
import { placeholderEmail } from "@/lib/bot/source";
import { ghlBookingStarted } from "@/lib/booking/ghl-booking";
import { CANCELLATION_POLICY } from "@/lib/booking/policy";
import { rooms as roomData } from "@/data/rooms";
import { rangeFits } from "@/lib/booking/availability";
import { REF_COOKIE, parseRefCode } from "@/lib/referral";
import { metaBrowserProps, sendMetaEvent, visitUtm } from "@/lib/meta/capi";
import {
  CalendarNotConfiguredError,
  SoldOutError,
  attachPaymentRef,
  createHold,
  getFreeRooms,
  releaseHold,
  type BookingDetails,
} from "@/lib/booking/calendar";
import { PRICE_COOKIE, priceArm } from "@/lib/ab/price";
import { QuoteError, ghsToUsdCents, getGhsPerUsd, quote, type Quote } from "@/lib/booking/pricing";
import {
  CHECKOUT_MINUTES,
  HOLD_MINUTES as CARD_HOLD_MINUTES,
  StripeNotConfiguredError,
  getStripe,
  isStripeTestMode,
} from "@/lib/payments/stripe";
import {
  HOLD_MINUTES as PAYSTACK_HOLD_MINUTES,
  PaystackNotConfiguredError,
  initializeTransaction,
  isPaystackTestMode,
} from "@/lib/payments/paystack";

export const dynamic = "force-dynamic";

const property = roomData[0];

// Best-effort per-instance rate limit: each attempt holds real dates.
const attempts = new Map<string, number[]>();
const WINDOW_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (attempts.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  attempts.set(ip, recent);
  return recent.length > MAX_ATTEMPTS;
}

/** With Paystack on guests book on the site only; WhatsApp is for questions. */
const orWhatsApp = () => (process.env.PAYSTACK_SECRET_KEY ? "message us on WhatsApp" : "book on WhatsApp");

/** Never a bare "Invalid request": a real guest's autofill can fill the trap, and must read what to do next. */
const unreadable = () => fail(400, `Something went wrong. Please try again or ${orWhatsApp()}.`);

function fail(status: number, error: string) {
  return NextResponse.json({ error }, { status });
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return unreadable();
  }

  if (str(body.website, 200)) return unreadable();

  const ip =
    request.headers.get("x-nf-client-connection-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown";
  if (rateLimited(ip)) {
    return fail(429, `Too many booking attempts. Please wait a few minutes or ${orWhatsApp()}.`);
  }

  // Guest details
  const name = str(body.name, 100);
  const email = str(body.email, 200).toLowerCase();
  const phone = str(body.phone, 30);
  const guests = Number(body.guests);
  if (name.length < 2) return fail(400, "Please enter your name");
  const noEmail = body.email == null || (typeof body.email === "string" && !email);
  if (!noEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail(400, "Please enter a valid email");
  const badPhone = phoneError(phone);
  if (badPhone) return fail(400, badPhone);
  if (!/^\+?[\d\s()-]{7,20}$/.test(phone)) return fail(400, "Please enter a valid phone number, with the right country code");

  // Price (server-side only)
  let q: Quote;
  try {
    q = quote(body.rooms, body.checkIn, body.checkOut, priceArm(request.cookies.get(PRICE_COOKIE)?.value, request.headers.get("user-agent")));
  } catch (err) {
    if (err instanceof QuoteError) return fail(400, err.message);
    throw err;
  }
  const maxGuests = property.occupancy * q.tier.rooms;
  if (!Number.isInteger(guests) || guests < 1 || guests > maxGuests) {
    return fail(400, `${q.tier.label} sleeps up to ${maxGuests} guests`);
  }

  // Payment method
  const method = body.method;
  if (method !== "card" && method !== "momo") return fail(400, "Choose a payment method");
  // No Paystack key: the site offers Mobile Money on WhatsApp instead; never hold dates for it.
  if (method === "momo" && !process.env.PAYSTACK_SECRET_KEY) {
    return fail(503, "Online booking is temporarily unavailable. Please book on WhatsApp.");
  }

  // Server half of the browser's InitiateCheckout (same event_id); runs alongside the booking.
  const icId = str(body.eventId, 40);
  const initiate = /^IC-[0-9A-Z]{6,20}$/.test(icId)
    ? (method === "card" ? getGhsPerUsd().then((r) => ghsToUsdCents(q.totalGhs, r) / 100) : Promise.resolve(q.totalGhs))
        .then((value) =>
          sendMetaEvent(
            "InitiateCheckout",
            { ...metaBrowserProps(request), metaUrl: `${siteOrigin(request)}/reserve`, bookingId: icId, guestName: name, guestEmail: email, guestPhone: phone },
            method === "card"
              ? { value, currency: "USD", test: isStripeTestMode() }
              : { value, currency: "GHS", test: isPaystackTestMode() }
          )
        )
        .catch(() => {}) // no exchange rate: skip the event, never the booking
    : Promise.resolve();

  try {
    const free = await getFreeRooms(q.checkIn, q.checkOut);
    if (!rangeFits(free, q.checkIn, q.checkOut, q.tier.rooms)) {
      return fail(409, "Sorry, those dates are no longer available.");
    }

    const details: BookingDetails = {
      bookingId: `ARC-${randomBytes(4).toString("hex").toUpperCase()}`,
      rooms: q.tier.rooms,
      roomsLabel: q.tier.label,
      checkIn: q.checkIn,
      checkOut: q.checkOut,
      guestName: name,
      guestEmail: email,
      guestPhone: phone,
      guests,
      totalGhs: q.totalGhs,
      provider: method === "card" ? "stripe" : "paystack",
      referral: parseRefCode(request.cookies.get(REF_COOKIE)?.value) ?? undefined,
      meta: metaBrowserProps(request),
    };

    const response =
      method === "momo"
        ? await startPaystack(request, details, q)
        : await startCard(request, details, q, email, name, phone, guests);
    sendFormMessage(details, method === "momo" ? isPaystackTestMode() : isStripeTestMode());
    return response;
  } catch (err) {
    if (err instanceof SoldOutError) {
      return fail(409, "Sorry, someone just booked those dates. Please choose others.");
    }
    if (
      err instanceof CalendarNotConfiguredError ||
      err instanceof StripeNotConfiguredError ||
      err instanceof PaystackNotConfiguredError
    ) {
      console.error("[booking] not configured:", (err as Error).message);
      return fail(503, `Online booking is temporarily unavailable. Please ${orWhatsApp()}.`);
    }
    console.error("[booking] failed:", err);
    return fail(502, `Something went wrong starting payment. Please try again or ${orWhatsApp()}.`);
  } finally {
    await initiate;
  }
}

async function startCard(
  request: NextRequest,
  details: BookingDetails,
  q: Quote,
  email: string,
  name: string,
  phone: string,
  guests: number
) {
  const stripe = getStripe();
  const ghsPerUsd = await getGhsPerUsd();
  const usdCents = ghsToUsdCents(q.totalGhs, ghsPerUsd);
  const eventId = await createHold(details, CARD_HOLD_MINUTES, isStripeTestMode());
  await ghlBookingStarted(details, isStripeTestMode());

  try {
    const origin = siteOrigin(request);
    const nightsLabel = `${q.nights} night${q.nights === 1 ? "" : "s"}`;
    const metadata = {
      bookingId: details.bookingId,
      eventId,
      rooms: String(details.rooms),
      roomsLabel: details.roomsLabel,
      checkIn: q.checkIn,
      checkOut: q.checkOut,
      nights: String(q.nights),
      totalGhs: String(q.totalGhs),
      ghsPerUsd: String(ghsPerUsd),
      guestName: name,
      guestPhone: phone,
      guests: String(guests),
      // Partner ref code (from a ?ref link); reported to Abeiku once paid.
      ...(details.referral ? { refCode: details.referral } : {}),
      // Ad click (utm_*, fbclid) from the aracuya_utm cookie.
      ...visitUtm(request),
    };

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: email || placeholderEmail(details.bookingId), // Stripe asks the guest for one when none is given
      client_reference_id: details.bookingId,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: usdCents,
            product_data: {
              name: `Aracuya · ${q.tier.label} · ${nightsLabel}`,
              description: `${q.checkIn} to ${q.checkOut} · GH₵${q.totalGhs.toLocaleString("en-US")} at ${ghsPerUsd.toFixed(2)} GHS/USD`,
            },
          },
        },
      ],
      metadata,
      payment_intent_data: {
        metadata,
        ...(email ? { receipt_email: email } : {}),
        description: `Aracuya booking ${details.bookingId}`,
        // The Stripe account is Automaddie's. The suffix is per payment, so only
        // Aracuya bookings read "AUTOMADDIE* ARACUYA" on card statements.
        statement_descriptor_suffix: "ARACUYA",
      },
      // The page header shows the account name (Automaddie); explain it.
      custom_text: {
        submit: {
          message: `${CANCELLATION_POLICY} Payments for Aracuya are processed by Automaddie; your card statement will show AUTOMADDIE* ARACUYA.`,
        },
      },
      expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60,
      success_url: `${origin}/reserve/confirmed?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/api/booking/cancel?b=${details.bookingId}&e=${eventId}`,
    });

    await attachPaymentRef(eventId, session.id, session.id);
    return NextResponse.json({ url: session.url });
  } catch (err) {
    await releaseHold(eventId).catch(() => {});
    throw err;
  }
}

async function startPaystack(request: NextRequest, details: BookingDetails, q: Quote) {
  const eventId = await createHold(details, PAYSTACK_HOLD_MINUTES, isPaystackTestMode());
  await ghlBookingStarted(details, isPaystackTestMode());
  try {
    const origin = siteOrigin(request);
    const nightsLabel = `${q.nights} night${q.nights === 1 ? "" : "s"}`;
    const ghsPerUsd = await getGhsPerUsd().catch(() => null);
    const url = await initializeTransaction({
      email: details.guestEmail || placeholderEmail(details.bookingId),
      amountGhs: q.totalGhs,
      reference: details.bookingId,
      callbackUrl: `${origin}/reserve/confirmed`,
      cancelUrl: `${origin}/api/booking/cancel?b=${details.bookingId}&e=${eventId}`,
      metadata: {
        bookingId: details.bookingId,
        eventId,
        rooms: String(details.rooms),
        roomsLabel: details.roomsLabel,
        checkIn: q.checkIn,
        checkOut: q.checkOut,
        nights: String(q.nights),
        totalGhs: String(q.totalGhs),
        guestName: details.guestName,
        guestPhone: details.guestPhone,
        guests: String(details.guests),
        // Partner ref code (from a ?ref link); reported to Abeiku once paid.
        ...(details.referral ? { refCode: details.referral } : {}),
        // Only for the Abeiku report's USD figure; the guest is charged in GH₵.
        ...(ghsPerUsd ? { ghsPerUsd: String(ghsPerUsd) } : {}),
        // Ad click (utm_*, fbclid) from the aracuya_utm cookie.
        ...visitUtm(request),
      },
      dashboardFields: [
        { label: "Booking", value: details.bookingId },
        { label: "Stay", value: `${q.checkIn} to ${q.checkOut} (${nightsLabel})` },
        { label: "Rooms", value: details.roomsLabel },
        { label: "Guest", value: `${details.guestName}, ${details.guestPhone}` },
      ],
    });
    await attachPaymentRef(eventId, details.bookingId, url);
    return NextResponse.json({ url });
  } catch (err) {
    await releaseHold(eventId).catch(() => {});
    throw err;
  }
}
