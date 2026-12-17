// POST /api/booking/lead — server-side Meta InitiateCheckout + Lead when a guest continues to
// WhatsApp to pay by MoMo. No hold, no booking: the manager
// books by hand. The browser pixel fires Lead with the same event_id.
//
// Body: { rooms, checkIn, checkOut, name, email, phone, eventId }

import { NextRequest, NextResponse } from "next/server";
import { QuoteError, quote } from "@/lib/booking/pricing";
import { metaBrowserProps, sendMetaEvent } from "@/lib/meta/capi";
import { siteOrigin } from "@/lib/booking/origin";
import { isStripeTestMode } from "@/lib/payments/stripe";

export const dynamic = "force-dynamic";

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const eventId = str(body?.eventId, 40);
  if (!/^LEAD-[0-9A-Z]{6,20}$/.test(eventId)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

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
    // Previews run on Stripe test keys: their leads only go to Meta as test events.
    const payment = { value: q.totalGhs, currency: "GHS", test: isStripeTestMode() };
    // The browser fires both with this event_id, so each pair counts once.
    await Promise.all([
      sendMetaEvent("InitiateCheckout", booking, payment),
      sendMetaEvent("Lead", booking, payment),
    ]);
  } catch (err) {
    if (err instanceof QuoteError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  return NextResponse.json({ ok: true });
}
