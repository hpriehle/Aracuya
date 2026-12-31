// GET /pay/<bookingId>?s=<rooms>-<checkin>-<checkout>: the link in the guest's WhatsApp (docs/form-whatsapp.md).
// Their own hold makes the dates look taken on /reserve, so this sends them back to the payment page
// they started, to their confirmation when paid, or to /reserve with the stay filled in when the hold is over.
// Reads only: it never creates, extends or releases a hold, and shows nothing about the guest.

import { NextRequest, NextResponse } from "next/server";
import { isBot } from "@/lib/ab/split";
import { isExpiredHold } from "@/lib/booking/availability";
import { findBooking } from "@/lib/booking/calendar";
import { siteOrigin } from "@/lib/booking/origin";
import { reservePath } from "@/lib/booking/pay-link";
import { verifyTransaction } from "@/lib/payments/paystack";
import { getStripe } from "@/lib/payments/stripe";

export const dynamic = "force-dynamic";

/** Where this booking stands: its confirmation, its open payment page, or null when there is nothing left to pay. */
async function openBooking(ref: string): Promise<string | null> {
  const event = await findBooking(ref);
  const props = event?.extendedProperties?.private;
  const held = !!event && props?.status === "hold" && !isExpiredHold(event, Date.now());

  // Paid by hand (/booked): there is no online payment for the confirmation page to show, and they must not pay again.
  if (props?.status === "confirmed" && props.provider === "manual") return "/contact";

  if (props?.provider === "stripe") {
    if (!props.payPage) return null;
    const session = await getStripe().checkout.sessions.retrieve(props.payPage);
    if (session.payment_status === "paid") return `/reserve/confirmed?session_id=${session.id}`;
    return held && session.status === "open" ? session.url : null;
  }

  // Asked even without a hold: Paystack's page has no time limit, and a guest who paid late must not be asked to pay again.
  // Only a paid booking may go to /reserve/confirmed: that page releases the hold of an unpaid one.
  const paid =
    props?.status === "confirmed" || (await verifyTransaction(ref).catch(() => null))?.status === "success";
  if (paid) return `/reserve/confirmed?reference=${ref}`;
  return held ? (props?.payPage ?? null) : null;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  let to: string | null = null;
  // A link preview gets the villa's own page, never the payment page.
  if (/^ARC-[0-9A-F]{8}$/.test(ref) && !isBot(request.headers.get("user-agent"))) {
    try {
      to = await openBooking(ref);
    } catch (err) {
      console.error("[pay]", ref, err);
    }
  }
  const res = NextResponse.redirect(new URL(to ?? reservePath(request.nextUrl.searchParams.get("s")), siteOrigin(request)));
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}
