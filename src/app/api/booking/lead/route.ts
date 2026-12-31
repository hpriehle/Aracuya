// POST /api/booking/lead — the server half (CAPI) of two browser pixel events, same event_id, and the guest's number:
//   eventId "IC-…":   InitiateCheckout, when the guest form opens (value in the currency shown)
//   eventId "LEAD-…": Lead, when a guest continues to WhatsApp to pay by MoMo
//   eventId "START-…": no Meta event. The guest typed their number in the form: the owner gets it in Siteboard
//                      before any payment, so someone can message them when it fails or they leave.
// No hold, no booking: the manager books WhatsApp stays by hand. A LEAD also puts the guest's
// details in the owner's Siteboard inbox (email as the backup), because the WhatsApp message itself is often never sent.
//
// Body: { rooms, checkIn, checkOut, eventId, currency? (IC), name, email, phone, guests (LEAD), phone, name?, website (START) }

import { NextRequest, NextResponse } from "next/server";
import { PRICE_COOKIE, priceArm } from "@/lib/ab/price";
import { QuoteError, getGhsPerUsd, ghsToUsdCents, quote } from "@/lib/booking/pricing";
import { metaBrowserProps, sendMetaEvent } from "@/lib/meta/capi";
import { siteOrigin } from "@/lib/booking/origin";
import { isStripeTestMode } from "@/lib/payments/stripe";
import { sendLeadEmail, sendStartedAlert } from "@/lib/booking/email";
import { isCompletePhone } from "@/lib/booking/phone";
import { waDigits } from "@/lib/booking/whatsapp";
import { UTM_COOKIE, parseUtm, utmSourceLabel } from "@/lib/referral";
import { rooms as roomData } from "@/data/rooms";

export const dynamic = "force-dynamic";

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// shortcut: per-instance memory, so the limit is per server instance; move to a shared store if lead emails get spammed.
const leadEmails = new Map<string, number[]>();
const WINDOW_MS = 10 * 60_000;
const MAX_LEAD_EMAILS = 5;
const EMAIL_TIMEOUT_MS = 5000;

/** Never fails the request, and is given up on after 5 seconds. */
const ownerAlert = (sent: Promise<void>) =>
  Promise.race([
    sent,
    new Promise<void>((_, reject) => setTimeout(() => reject(new Error("no answer in 5 seconds")), EMAIL_TIMEOUT_MS)),
  ]).catch((err) => console.error("[booking-lead] owner alert failed:", err));

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (leadEmails.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  leadEmails.set(ip, recent);
  return recent.length > MAX_LEAD_EMAILS;
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const eventId = str(body?.eventId, 40);
  if (!/^(IC|LEAD|START)-[0-9A-Z]{6,20}$/.test(eventId)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  try {
    // The value comes from the server's own price, not from the browser.
    const q = quote(body.rooms, body.checkIn, body.checkOut, priceArm(request.cookies.get(PRICE_COOKIE)?.value, request.headers.get("user-agent")));
    const booking = {
      ...metaBrowserProps(request),
      metaUrl: `${siteOrigin(request)}/reserve`,
      bookingId: eventId,
      guestName: str(body.name, 100),
      guestEmail: str(body.email, 200),
      guestPhone: str(body.phone, 30),
    };
    // Previews run on Stripe test keys: their events only go to Meta as test events.
    const test = isStripeTestMode();
    const name = booking.guestName.replace(/[\x00-\x1f\x7f]/g, " ");
    const ip =
      request.headers.get("x-nf-client-connection-ip") ??
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      "unknown";
    const stay = { roomsLabel: q.tier.label, checkIn: q.checkIn, checkOut: q.checkOut, totalGhs: q.totalGhs };
    const source = utmSourceLabel(parseUtm(new URLSearchParams(request.cookies.get(UTM_COOKIE)?.value ?? "")));
    if (eventId.startsWith("START-")) {
      if (str(body.website, 200) || !isCompletePhone(booking.guestPhone)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      // Its own count: saved numbers never use up the limit of the requests below.
      if (rateLimited(`start ${ip}`)) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
      await ownerAlert(sendStartedAlert({ eventId, name, phone: booking.guestPhone, ...stay, source }, test));
      return NextResponse.json({ ok: true });
    }
    if (eventId.startsWith("LEAD-")) {
      // The owner alert (Siteboard, or the backup email) runs alongside the Meta Lead.
      const guests = Number(body.guests);
      let email: Promise<void> | undefined;
      if (name && waDigits(booking.guestPhone) && !rateLimited(ip)) {
        email = ownerAlert(
          sendLeadEmail(
            {
              eventId,
              name,
              phone: booking.guestPhone,
              email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(booking.guestEmail) ? booking.guestEmail : "",
              guests: Number.isInteger(guests) && guests >= 1 && guests <= roomData[0].occupancy * q.tier.rooms ? guests : undefined,
              ...stay,
              source,
            },
            test
          )
        );
      }
      await sendMetaEvent("Lead", booking, { value: q.totalGhs, currency: "GHS", test });
      await email;
    } else if (body.currency === "USD") {
      const rate = await getGhsPerUsd().catch(() => null); // no exchange rate: skip the event
      if (rate) await sendMetaEvent("InitiateCheckout", booking, { value: ghsToUsdCents(q.totalGhs, rate) / 100, currency: "USD", test });
    } else {
      await sendMetaEvent("InitiateCheckout", booking, { value: q.totalGhs, currency: "GHS", test });
    }
  } catch (err) {
    if (err instanceof QuoteError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  return NextResponse.json({ ok: true });
}
