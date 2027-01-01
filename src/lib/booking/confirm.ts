// Turning a paid Stripe Checkout session or Paystack transaction into a
// confirmed booking.
// Called from the webhook and from the confirmation page (whichever runs
// first); confirmBooking() is idempotent so emails go out once.

import type Stripe from "stripe";
import {
  confirmBooking,
  confirmExpiredHold,
  getEvent,
  getEventOrDeleted,
  holdEnd,
  releaseHold,
  type BookingProps,
} from "./calendar";
import { sendBookingEmails, sendOwnerAlert } from "./email";
import { ghlBookingConfirmed } from "./ghl-booking";
import { todayInGhana } from "./pricing";
import { reportPaystackReferralBooking, reportReferralBooking } from "./referral-report";
import { realEmail } from "@/lib/bot/source";
import { sendMetaPurchase } from "@/lib/meta/capi";
import { isStripeTestMode } from "@/lib/payments/stripe";
import {
  endedUnpaid,
  isPaystackTestMode,
  paystackPaidLabel,
  transactionMetadata,
  type PaystackTransaction,
} from "@/lib/payments/paystack";

export function paidLabel(session: Stripe.Checkout.Session): string {
  const amount = (session.amount_total ?? 0) / 100;
  return `$${amount.toFixed(2)} ${(session.currency ?? "usd").toUpperCase()} by card`;
}

/** A bot booking has no browser behind it: Meta gets it as a chat sale. */
const chatSale = (p: BookingProps) => (p.botPhone ? { actionSource: "chat" } : {});

/**
 * A paid booking is off the calendar and nobody needs to act: it had been confirmed and a person
 * deleted it, or Google has forgotten the event and the stay is over.
 */
function needsNoAlert(
  event: Awaited<ReturnType<typeof getEventOrDeleted>>,
  m: Record<string, string>
): boolean {
  if (!event) return !!m.checkOut && m.checkOut < todayInGhana();
  const props = event.extendedProperties?.private;
  return event.status === "cancelled" && props?.status === "confirmed" && props.bookingId === m.bookingId;
}

export async function finalizeStripeSession(
  session: Stripe.Checkout.Session
): Promise<BookingProps | null> {
  if (session.payment_status !== "paid") return null;
  const eventId = session.metadata?.eventId;
  if (!eventId) return null;

  const label = paidLabel(session);
  const paymentRef =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : (session.payment_intent?.id ?? session.id);

  try {
    const { newlyConfirmed, props } = await confirmBooking(eventId, {
      paymentRef,
      paidLabel: label,
    });
    if (newlyConfirmed) {
      // The Abeiku report runs alongside the guest notices; it never throws.
      const referral = reportReferralBooking(session);
      const meta = sendMetaPurchase(props, {
        value: (session.amount_total ?? 0) / 100,
        currency: (session.currency ?? "usd").toUpperCase(),
        test: isStripeTestMode(),
        ...chatSale(props),
      });
      await ghlBookingConfirmed(props, label, isStripeTestMode());
      await sendBookingEmails(props, label, isStripeTestMode());
      await referral;
      await meta;
    }
    return props;
  } catch (err) {
    const m = session.metadata ?? {};
    // A Google error throws, here or in this look-up, so the webhook answers 500 and Stripe
    // retries. Only an event that is really gone gets the alert.
    const event = await getEventOrDeleted(eventId);
    if (event && event.status !== "cancelled") throw err;
    if (needsNoAlert(event, m)) return null;
    // The guest paid but the hold is gone (deleted by hand, or expired and
    // cleaned up). Don't guess at availability; get a human to sort it out.
    console.error("[booking] paid session without a hold", session.id, err);
    const email = realEmail(session.customer_details?.email ?? session.customer_email);
    await sendOwnerAlert(`paid booking ${m.bookingId} has no calendar hold`, [
      "A guest paid, but their calendar hold no longer exists, so the dates are NOT blocked.",
      "Check the calendar, add the booking by hand, or refund in Stripe.",
      "",
      `Booking: ${m.bookingId}`,
      `Stay: ${m.checkIn} → ${m.checkOut}`,
      `Rooms: ${m.roomsLabel}`,
      `Guest: ${m.guestName} (${email ?? "no email"}, ${m.guestPhone})`,
      `Paid: ${label}`,
      `Stripe session: ${session.id}`,
    ], {
      // Its own id: the hub keeps one lead per id, and the booking's own id is the confirmation's.
      externalId: `no-hold-${m.bookingId ?? session.id}`,
      name: m.guestName ?? "",
      phone: m.guestPhone,
      email,
      isTest: isStripeTestMode(),
    });
    return null;
  }
}

export async function releaseStripeSession(session: Stripe.Checkout.Session): Promise<void> {
  const eventId = session.metadata?.eventId;
  if (eventId) await releaseHold(eventId);
}

/** Why a paid Paystack transaction may not confirm this hold, or null when it may. */
export function paystackProblem(tx: PaystackTransaction, props: BookingProps): "wrong-amount" | "late-pay" | null {
  if (tx.currency !== "GHS" || tx.amount < Math.round(Number(props.totalGhs) * 100)) return "wrong-amount";
  // Paystack's page has no time limit. Once the hold has run out the dates
  // stop counting as taken, so someone else may have booked them since.
  return paidAt(tx) > holdEnd(props) ? "late-pay" : null;
}

const paidAt = (tx: PaystackTransaction) => Date.parse(tx.paid_at ?? "") || Date.now();

/**
 * The hold's time is up, or so nearly that it could end while we confirm: the dates must be checked again.
 * Bookings by the WhatsApp bot never are (docs/bot-api.md promises paid_not_confirmed for a late payment).
 */
const needsRecheck = (p: BookingProps) => !p.botPhone && holdEnd(p) <= Date.now() + 60_000;

/** May this paid hold, past its time, be confirmed if the dates are still free? Otherwise a person decides. */
function mayTakeAgain(
  tx: PaystackTransaction,
  event: NonNullable<Awaited<ReturnType<typeof getEventOrDeleted>>>,
  bookingId: string
): boolean {
  const p = event.extendedProperties?.private;
  return (
    p?.status === "hold" &&
    p.bookingId === bookingId &&
    needsRecheck(p) &&
    paystackProblem(tx, p) !== "wrong-amount" &&
    p.checkIn >= todayInGhana() &&
    paidAt(tx) - holdEnd(p) <= 24 * 60 * 60_000 &&
    // Deleted after its time: the sweep. Before it, or unknown: the guest cancelled, the payment failed or a person removed it.
    (event.status !== "cancelled" || Date.parse(event.updated ?? "") >= holdEnd(p))
  );
}

/**
 * Turn a Paystack payment into a confirmed booking. Called from the webhook
 * and from the confirmation page (whichever runs first) with a transaction
 * fetched from Paystack's API, never one taken from a request body.
 * Returns the booking, or null when it wasn't paid or needs a human.
 */
export async function finalizePaystackTransaction(tx: PaystackTransaction): Promise<BookingProps | null> {
  if (tx.status !== "success") return null;
  const m = transactionMetadata(tx);
  const eventId = m.eventId;
  if (!eventId) return null;

  const label = paystackPaidLabel(tx);
  const email = realEmail(tx.customer?.email);
  // A Google error throws, so the webhook answers 500 and Paystack retries
  // instead of the owner getting a false "no hold" alert.
  const found = await getEventOrDeleted(eventId);
  if (needsNoAlert(found, m)) return null;
  const event = found?.status === "cancelled" ? null : found;
  const props = event?.extendedProperties?.private;
  if (props?.status === "confirmed" && props.bookingId === m.bookingId) return props;

  // kind is part of the hub lead id: a retried webhook updates the same alert instead of adding one.
  const alertOwner = (kind: string, problem: string, explanation: string) =>
    sendOwnerAlert(`paid booking ${m.bookingId} ${problem}`, [
      explanation,
      "Check the calendar, add the booking by hand, or refund in Paystack.",
      "",
      `Booking: ${m.bookingId}`,
      `Stay: ${m.checkIn} → ${m.checkOut}`,
      `Rooms: ${m.roomsLabel}`,
      `Guest: ${m.guestName} (${email ?? "no email"}, ${m.guestPhone})`,
      `Paid: ${label}`,
      `Paystack reference: ${tx.reference}`,
    ], {
      externalId: `${kind}-${m.bookingId ?? tx.reference}`,
      name: m.guestName ?? "",
      phone: m.guestPhone,
      email,
      isTest: isPaystackTestMode(),
    });

  const payment = { paymentRef: tx.reference, paidLabel: label };
  // Null when a night is taken: the alerts below.
  const late = found && mayTakeAgain(tx, found, m.bookingId) ? await confirmExpiredHold(eventId, payment) : null;
  if (late) return announce(tx, label, late);

  if (!event || !props || props.bookingId !== m.bookingId || props.status !== "hold") {
    console.error("[booking] paid Paystack transaction without a hold", tx.reference);
    await alertOwner("no-hold", "has no calendar hold", "A guest paid, but their calendar hold no longer exists, so the dates are NOT blocked.");
    return null;
  }

  const problem = paystackProblem(tx, props);
  if (problem === "wrong-amount") {
    console.error("[booking] Paystack amount mismatch", tx.reference, tx.currency, tx.amount, props.totalGhs);
    await alertOwner("wrong-amount", "paid the wrong amount", `Expected GH₵${props.totalGhs}; Paystack received ${label}. The booking was NOT confirmed.`);
    return null;
  }

  if (problem === "late-pay" || needsRecheck(props)) {
    console.error("[booking] Paystack payment after the hold expired", tx.reference);
    await alertOwner(
      "late-pay",
      "arrived after the hold expired",
      `${problem ? "A guest paid after their 30-minute hold ran out." : "A guest paid in time, but the payment reached the site after their 30-minute hold ran out."} The dates may have been booked by someone else since, so this booking was NOT confirmed automatically.`
    );
    return null;
  }

  return announce(tx, label, await confirmBooking(eventId, payment));
}

/** The guest and owner notices of a Paystack booking, once. */
async function announce(
  tx: PaystackTransaction,
  label: string,
  { newlyConfirmed, props: confirmed }: Awaited<ReturnType<typeof confirmBooking>>
): Promise<BookingProps> {
  if (newlyConfirmed) {
    // The Abeiku report runs alongside the guest notices; it never throws.
    const referral = reportPaystackReferralBooking(tx);
    const meta = sendMetaPurchase(confirmed, {
      value: tx.amount / 100,
      currency: tx.currency,
      test: isPaystackTestMode(),
      ...chatSale(confirmed),
    });
    await ghlBookingConfirmed(confirmed, label, isPaystackTestMode());
    await sendBookingEmails(confirmed, label, isPaystackTestMode());
    await referral;
    await meta;
  }
  return confirmed;
}

/**
 * A guest came back from Paystack without a paid transaction. Failed or abandoned: their own
 * hold is released so the dates are free to try again (a later payment on the same reference
 * raises the "no calendar hold" alert). Anything else is still in progress (Mobile Money
 * waiting for the PIN): the hold stays. Returns whether the payment is still waiting.
 */
export async function settleUnpaidPaystack(tx: PaystackTransaction): Promise<boolean> {
  if (!endedUnpaid(tx)) return true;
  const m = transactionMetadata(tx);
  const props = m.eventId ? (await getEvent(m.eventId))?.extendedProperties?.private : null;
  if (props?.status === "hold" && props.bookingId === m.bookingId) await releaseHold(m.eventId);
  return false;
}
