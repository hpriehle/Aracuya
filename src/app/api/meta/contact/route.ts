// POST /api/meta/contact — the server-side Meta Contact when a visitor taps a WhatsApp link.
// The browser pixel fires Contact with the same event_id, so Meta counts the pair once.
// The ad's utm_* come from the aracuya_utm cookie (metaBrowserProps).
//
// Body: { eventId, path }

import { NextRequest, NextResponse } from "next/server";
import { metaBrowserProps, sendMetaEvent } from "@/lib/meta/capi";
import { siteOrigin } from "@/lib/booking/origin";
import { isStripeTestMode } from "@/lib/payments/stripe";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const eventId = typeof body?.eventId === "string" ? body.eventId : "";
  if (!/^CONTACT-[0-9A-Z]{6,20}$/.test(eventId)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const path = typeof body.path === "string" && /^\/[\w\-/]{0,100}$/.test(body.path) ? body.path : "/";

  await sendMetaEvent(
    "Contact",
    { ...metaBrowserProps(request), metaUrl: `${siteOrigin(request)}${path}`, bookingId: eventId },
    // Previews run on Stripe test keys: their events only go to Meta as test events.
    { test: isStripeTestMode() }
  );
  return NextResponse.json({ ok: true });
}
