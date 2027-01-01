import { Metadata } from "next";
import Stripe from "stripe";
import Image from "next/image";
import Link from "next/link";
import { whatsappAskUrl } from "@/lib/booking/whatsapp";
import { finalizePaystackTransaction, finalizeStripeSession, paidLabel, settleUnpaidPaystack } from "@/lib/booking/confirm";
import { isPlaceholderEmail } from "@/lib/bot/source";
import { getStripe, isStripeTestMode } from "@/lib/payments/stripe";
import { endedUnpaid, isPaystackTestMode, PaystackError, paystackPaidLabel, transactionMetadata, verifyTransaction } from "@/lib/payments/paystack";
import { CANCELLATION_POLICY } from "@/lib/booking/policy";
import { metaPurchaseSkipped } from "@/lib/meta/capi";
import { MetaEvent } from "@/lib/meta/pixel";
import { ClearDraft } from "./ClearDraft";
import { CheckAgain, WaitingCheck } from "./WaitingCheck";

export const metadata: Metadata = {
  title: "Booking confirmed",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const MAP_URL = "https://maps.app.goo.gl/9zerxQJ4aBhSL2n48";

/** The provider gave no answer, so the guest may have paid. `unreachableAt` is new on every render: it restarts WaitingCheck. */
const unreachable = () => ({ paid: false as const, waiting: false, unreachableAt: Date.now() });

function formatDate(date: string): string {
  return new Date(date + "T12:00:00Z").toLocaleDateString("en-US", {
    weekday: "short",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Paystack bookings: Paystack sends the guest back with ?reference=<bookingId>. */
async function loadPaystackBooking(reference: string) {
  try {
    const tx = await verifyTransaction(reference);
    if (tx.status !== "success") {
      // A calendar error only delays freeing the dates (the hold runs out by itself); Paystack's answer stands.
      const waiting = await settleUnpaidPaystack(tx).catch((err) => {
        console.error("[reserve/confirmed] paystack hold not released", err);
        return !endedUnpaid(tx);
      });
      return { paid: false as const, waiting };
    }
    // The webhook normally confirms first; this covers it arriving late.
    // null = paid but needs a human (hold gone or expired); the owner has been alerted.
    // A calendar error must not hide the payment from a guest who paid; the webhook retries.
    const confirmed = await finalizePaystackTransaction(tx).then(
      (b) => b !== null,
      (err) => {
        console.error("[reserve/confirmed] paystack not confirmed yet", err);
        return false;
      }
    );
    const m = transactionMetadata(tx);
    return {
      paid: true as const,
      confirmed,
      bookingId: m.bookingId,
      roomsLabel: m.roomsLabel,
      checkIn: m.checkIn,
      checkOut: m.checkOut,
      guests: m.guests,
      nights: m.nights,
      totalGhs: Number(m.totalGhs),
      paid_label: paystackPaidLabel(tx),
      receiptEmail: tx.customer?.email,
      receiptNote: `A receipt is on its way to ${tx.customer?.email ?? "your email"}.`,
      // Same value, currency and id as the server-side Purchase (finalizePaystackTransaction).
      purchase: { value: tx.amount / 100, currency: tx.currency, test: isPaystackTestMode() },
    };
  } catch (err) {
    console.error("[reserve/confirmed] paystack", err);
    return err instanceof PaystackError && err.unknownReference ? null : unreachable();
  }
}

async function loadBooking(sessionId: string | undefined) {
  if (!sessionId?.startsWith("cs_")) return null;
  try {
    const session = await getStripe().checkout.sessions.retrieve(sessionId, {}, { timeout: 8_000, maxNetworkRetries: 1 });
    if (session.payment_status !== "paid") return { paid: false as const, waiting: false };
    // The webhook normally confirms first; this covers it arriving late.
    // null = paid but the hold was gone; the owner has been alerted.
    // A calendar error must not hide the payment from a guest who paid; the webhook retries.
    const confirmed = await finalizeStripeSession(session).then(
      (b) => b !== null,
      (err) => {
        console.error("[reserve/confirmed] not confirmed yet", err);
        return false;
      }
    );
    const m = session.metadata ?? {};
    return {
      paid: true as const,
      confirmed,
      bookingId: m.bookingId,
      roomsLabel: m.roomsLabel,
      checkIn: m.checkIn,
      checkOut: m.checkOut,
      guests: m.guests,
      nights: m.nights,
      totalGhs: Number(m.totalGhs),
      paid_label: paidLabel(session),
      receiptEmail: session.customer_details?.email ?? session.customer_email,
      receiptNote: `A receipt is on its way to ${session.customer_details?.email ?? session.customer_email ?? "your email"}.`,
      // Same value, currency and id as the server-side Purchase (finalizeStripeSession).
      purchase: {
        value: (session.amount_total ?? 0) / 100,
        currency: (session.currency ?? "usd").toUpperCase(),
        test: isStripeTestMode(),
      },
    };
  } catch (err) {
    console.error("[reserve/confirmed]", err);
    return err instanceof Stripe.errors.StripeError && err.statusCode === 404 ? null : unreachable();
  }
}

export default async function ConfirmedPage({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string; reference?: string }>;
}) {
  const { session_id, reference } = await searchParams;
  const paystackReference = reference && /^ARC-[0-9A-F]{8}$/.test(reference) ? reference : undefined;
  const booking = paystackReference ? await loadPaystackBooking(paystackReference) : await loadBooking(session_id);

  const unreachableAt = booking && "unreachableAt" in booking ? booking.unreachableAt : undefined;
  const mayBePaid = booking?.paid || booking?.waiting || unreachableAt;

  return (
    <section className="relative min-h-dvh w-full overflow-hidden">
      <div className="absolute inset-0 z-10 bg-black/60" />
      <Image
        src="/images/hero/aracuya-aerial-view.jpg"
        alt="Aracuya floating villa"
        fill
        priority
        quality={85}
        sizes="100vw"
        className="object-cover"
      />

      <div className="relative z-20 flex min-h-dvh items-center justify-center px-5 py-32">
        <div className="w-full max-w-md rounded-lg border border-white/10 bg-white/5 p-6 text-cream backdrop-blur-xl md:p-8" aria-live="polite">
          {booking?.paid ? (
            <>
              {booking.confirmed && <ClearDraft />}
              {booking.purchase && booking.confirmed && !metaPurchaseSkipped(booking.purchase.test) && (
                <MetaEvent
                  name="Purchase"
                  params={{ value: booking.purchase.value, currency: booking.purchase.currency }}
                  eventId={booking.bookingId}
                />
              )}
              <span className="block font-body text-[10px] font-medium uppercase tracking-[0.2em] text-cream/50">
                Booking {booking.bookingId}
              </span>
              <h1 className="mt-3 font-heading text-h3 font-light">
                {booking.confirmed ? "Your stay is confirmed" : "Payment received"}
              </h1>
              <p className="mt-3 font-body text-small text-cream/70">
                {booking.confirmed
                  ? "Thank you. We've received your payment and blocked your dates."
                  : "Thank you. We've received your payment and are confirming your dates by hand. We'll message you on WhatsApp shortly."}
                {" "}
                {!isPlaceholderEmail(booking.receiptEmail) && booking.receiptNote}
              </p>

              <dl className="my-6 space-y-3 border-y border-white/10 py-6 font-body text-small">
                {[
                  ["Check-in", formatDate(booking.checkIn)],
                  ["Check-out", formatDate(booking.checkOut)],
                  ["Rooms", booking.roomsLabel],
                  ["Nights", booking.nights],
                  ["Total", `GH₵${booking.totalGhs.toLocaleString("en-US")}`],
                  ["Paid", booking.paid_label],
                ].map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-4">
                    <dt className="text-cream/50">{label}</dt>
                    <dd className="text-right">{value}</dd>
                  </div>
                ))}
              </dl>

              {booking.confirmed ? (
                <>
                  <h2 className="font-heading text-xl font-light">Getting here</h2>
                  <p className="mt-3 font-body text-small text-cream/70">
                    Check-in is from 3 PM and check-out is by 11 AM.
                  </p>
                  <p className="mt-2 font-body text-small text-cream/70">
                    We are in Beyin, Western Region, about 90 km west of Takoradi. From Accra it is usually five to seven
                    hours by road.
                  </p>
                  <a
                    href={MAP_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block py-3 font-body text-small text-cream underline underline-offset-4"
                  >
                    Open the map
                  </a>
                  <p className="mt-3 font-body text-small text-cream/70">
                    Tell us on WhatsApp what time you expect to arrive.
                  </p>
                </>
              ) : (
                <p className="font-body text-xs text-cream/50">
                  We&apos;ll message you on WhatsApp with directions and arrival details.
                </p>
              )}
              <p className="mt-3 font-body text-xs text-cream/50">{CANCELLATION_POLICY}</p>
            </>
          ) : (
            <>
              <h1 className="font-heading text-h3 font-light">
                {booking?.waiting ? "Waiting for your approval" : unreachableAt ? "We can't check your payment right now" : booking ? "Payment not completed" : "We couldn't find that booking"}
              </h1>
              <p className="mt-3 font-body text-small text-cream/70">
                {booking?.waiting
                  ? "Your payment is still waiting for approval on your phone. Your dates are held for 30 minutes from when you started; we confirm the booking as soon as the payment goes through."
                  : unreachableAt
                  ? "We can't reach the payment service, so we can't see yet if your payment went through. If you approved it, please don't pay again."
                  : booking
                  ? "You weren't charged and your dates weren't booked."
                  : "If you were charged, message us and we'll sort it out right away."}
              </p>
              {booking?.waiting && reference && <WaitingCheck key="waiting" reference={reference} />}
              {unreachableAt && (paystackReference ? <WaitingCheck key={unreachableAt} reference={paystackReference} anyAnswer /> : <CheckAgain />)}
            </>
          )}

          <div className="mt-6 flex flex-col gap-3">
            <a
              href={booking?.paid ? whatsappAskUrl(`${formatDate(booking.checkIn)} to ${formatDate(booking.checkOut)}`, booking.guests) : whatsappAskUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-full items-center justify-center rounded bg-cream px-8 py-3.5 font-body text-small font-medium uppercase tracking-wide text-black transition-all duration-300 hover:bg-white"
            >
              Message us on WhatsApp
            </a>
            <Link
              href={mayBePaid ? "/" : "/reserve"}
              className="text-center font-body text-xs uppercase tracking-wide text-cream/50 hover:text-cream"
            >
              {mayBePaid ? "Back to home" : "Try again"}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
