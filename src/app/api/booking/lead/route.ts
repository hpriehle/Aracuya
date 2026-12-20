// POST /api/booking/lead — the server half (CAPI) of two browser pixel events, same event_id:
//   eventId "IC-…":   InitiateCheckout, when the guest form opens (value in the currency shown)
//   eventId "LEAD-…": Lead, when a guest continues to WhatsApp to pay by MoMo
// No hold, no booking: the manager books WhatsApp stays by hand.
//
// Body: { rooms, checkIn, checkOut, eventId, currency? (IC), name, email, phone (LEAD) }

import { NextRequest, NextResponse } from "next/server";
import { QuoteError, getGhsPerUsd, ghsToUsdCents, quote } from "@/lib/booking/pricing";
import { metaBrowserProps, sendMetaEvent } from "@/lib/meta/capi";
import { siteOrigin } from "@/lib/booking/origin";
import { isStripeTestMode } from "@/lib/payments/stripe";

export const dynamic = "force-dynamic";

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const eventId = str(body?.eventId, 40);
  if (!/^(IC|LEAD)-[0-9A-Z]{6,20}$/.test(eventId)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  try {
    // The value comes from the server's own price, not from the browser.
    const q = quote(body.rooms, body.checkIn, body.checkOut);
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
    if (eventId.startsWith("LEAD-")) {
      await sendMetaEvent("Lead", booking, { value: q.totalGhs, currency: "GHS", test });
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
