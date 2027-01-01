// GET /api/booking/cancel?b=<bookingId>&e=<eventId>
// Stripe Checkout's "back" link and Paystack's "Cancel payment" link. Expires
// the Stripe session and frees the held dates right away instead of waiting
// for the hold to time out.
// Only ever releases unpaid holds; confirmed bookings are untouched, and so is
// a hold whose payment is still going through or can't be looked up.

import { NextRequest, NextResponse } from "next/server";
import { siteOrigin } from "@/lib/booking/origin";
import { getEvent, releaseHold } from "@/lib/booking/calendar";
import { getStripe } from "@/lib/payments/stripe";
import { endedUnpaid, findTransaction } from "@/lib/payments/paystack";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const bookingId = request.nextUrl.searchParams.get("b") ?? "";
  const eventId = request.nextUrl.searchParams.get("e") ?? "";
  const back = new URL("/reserve?payment=cancelled", siteOrigin(request));
  // Shows a paid booking, and for Paystack also a payment that is still waiting.
  const toConfirmed = (query: string) => NextResponse.redirect(new URL(`/reserve/confirmed?${query}`, siteOrigin(request)));

  try {
    const event = eventId ? await getEvent(eventId) : null;
    const props = event?.extendedProperties?.private;
    // Already paid and confirmed: "nothing was charged" would be false.
    if (props?.bookingId === bookingId && props.status === "confirmed") {
      if (props.provider === "paystack") return toConfirmed(`reference=${bookingId}`);
      // paymentRef is the payment intent by now; payPage keeps the session.
      if (props.payPage?.startsWith("cs_")) return toConfirmed(`session_id=${props.payPage}`);
    }
    if (props?.bookingId === bookingId && props.status === "hold") {
      // The guest finds their room and dates filled in. Nothing else about them goes in the address.
      if (props.rooms && props.checkIn && props.checkOut) {
        back.searchParams.set("rooms", props.rooms);
        back.searchParams.set("checkin", props.checkIn);
        back.searchParams.set("checkout", props.checkOut);
      }
      const sessionId = props.paymentRef;
      if (sessionId?.startsWith("cs_")) {
        const { sessions } = getStripe().checkout;
        let session = await sessions.retrieve(sessionId);
        // Expiring fails when the guest paid between the two calls: look again.
        if (session.status === "open") session = await sessions.expire(sessionId).catch(() => sessions.retrieve(sessionId));
        if (session.payment_status === "paid") return toConfirmed(`session_id=${sessionId}`);
        if (session.status !== "expired") return NextResponse.redirect(back); // could still be paid: keep the hold
      }
      if (props.provider === "paystack") {
        // A failed look-up throws: the hold stays and runs out by itself.
        if (!endedUnpaid(await findTransaction(bookingId))) return toConfirmed(`reference=${bookingId}`);
      }
      await releaseHold(eventId);
    }
  } catch (err) {
    // The hold still expires on its own; don't strand the guest on an error.
    console.error("[booking/cancel]", err);
  }
  return NextResponse.redirect(back);
}
