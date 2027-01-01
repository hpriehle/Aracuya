// The WhatsApp bot's bookings: the site's own price, availability, hold and payment page,
// without a browser. Contract: docs/bot-api.md. Paid bookings confirm through the site's webhooks.
//
// The idempotency key fixes the booking ref, and the ref fixes the calendar event's id. Google takes
// an id once, also after a delete, so one key can never hold dates twice.

import { createHash } from "node:crypto";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import { rooms as roomData } from "@/data/rooms";
import { tiersFor } from "@/lib/ab/price";
import { isExpiredHold, nightlyFreeRooms, rangeFits } from "@/lib/booking/availability";
import {
  SoldOutError,
  TOTAL_ROOMS,
  attachPaymentRef,
  createHold,
  getEventOrDeleted,
  getFreeRooms,
  listBlocks,
  openBotHolds,
  releaseHold,
  type BookingDetails,
  type BookingProps,
} from "@/lib/booking/calendar";
import { paystackProblem } from "@/lib/booking/confirm";
import { ghlBookingStarted } from "@/lib/booking/ghl-booking";
import { CANCELLATION_POLICY } from "@/lib/booking/policy";
import { getGhsPerUsd, ghsToUsdCents, quote, type Quote } from "@/lib/booking/pricing";
import {
  HOLD_MINUTES as PAYSTACK_HOLD_MINUTES,
  PaystackNotConfiguredError,
  endedUnpaid,
  findTransaction,
  initializeTransaction,
  isPaystackTestMode,
} from "@/lib/payments/paystack";
import { CHECKOUT_MINUTES, HOLD_MINUTES as CARD_HOLD_MINUTES, getStripe, isStripeTestMode } from "@/lib/payments/stripe";
import { BOT_SOURCE, placeholderEmail } from "./source";

type CalendarEvent = NonNullable<Awaited<ReturnType<typeof getEventOrDeleted>>>;
export type BotStatus = "hold" | "confirmed" | "expired" | "released" | "paid_not_confirmed";

/** An answer that is not a success. `extra` goes into the response next to error and code. */
export class BotError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(message);
  }
}

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const refForKey = (key: string) => `ARC-${sha256(`bot-key:${key}`).slice(0, 8).toUpperCase()}`;
const eventIdFor = (bookingId: string) => sha256(`bot:${bookingId}`);
const propsOf = (e: CalendarEvent | null): BookingProps => e?.extendedProperties?.private ?? {};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// ---------------------------------------------------------------------------
// Availability

export async function botAvailability(checkIn: unknown, checkOut: unknown) {
  const quotes = tiersFor("base").map((t) => quote(t.rooms, checkIn, checkOut));
  const { nights, ...stay } = quotes[0];
  const free = await getFreeRooms(stay.checkIn, stay.checkOut);
  return {
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    nights,
    currency: "GHS",
    tiers: quotes
      .map((q) => ({
        rooms: q.tier.rooms,
        label: q.tier.label,
        available: rangeFits(free, q.checkIn, q.checkOut, q.tier.rooms),
        nightlyGhs: q.nightlyGhs,
        totalGhs: q.totalGhs,
      }))
      .sort((a, b) => a.rooms - b.rooms),
  };
}

// ---------------------------------------------------------------------------
// Status

/**
 * Was money taken, and will the webhook confirm the booking as long as its hold is on the calendar?
 * `pending`: not paid, but a Mobile Money charge is still going through.
 */
async function payment(bookingId: string, p: BookingProps): Promise<{ paid: boolean; confirms: boolean; pending?: boolean }> {
  if (p.provider === "stripe") {
    if (!p.payPage) return { paid: false, confirms: false };
    const session = await getStripe().checkout.sessions.retrieve(p.payPage);
    return { paid: session.payment_status === "paid", confirms: true };
  }
  const tx = await findTransaction(bookingId);
  return tx?.status === "success"
    ? { paid: true, confirms: !paystackProblem(tx, p) }
    : { paid: false, confirms: false, pending: !endedUnpaid(tx) };
}

async function statusOf(bookingId: string, event: CalendarEvent): Promise<BotStatus> {
  const p = propsOf(event);
  const deleted = event.status === "cancelled";
  if (!deleted && p.status === "confirmed") return "confirmed";
  const { paid, confirms } = await payment(bookingId, p);
  // Paid in time and the hold is still there: the webhook confirms it within seconds.
  if (paid) return !deleted && confirms ? "hold" : "paid_not_confirmed";
  if (!deleted) return isExpiredHold(event, Date.now()) ? "expired" : "hold";
  return Date.parse(event.updated ?? "") < Date.parse(p.expiresAt ?? "") ? "released" : "expired";
}

/** Only bookings the bot made: a site booking's event has another id. */
async function load(bookingId: unknown): Promise<{ bookingId: string; event: CalendarEvent }> {
  if (typeof bookingId !== "string" || !/^ARC-[0-9A-F]{8}$/.test(bookingId)) {
    throw new BotError(400, "invalid", "bookingId must look like ARC-1A2B3C4D");
  }
  const event = await getEventOrDeleted(eventIdFor(bookingId));
  if (!event) throw new BotError(404, "not_found", "The bot has no booking with this id");
  return { bookingId, event };
}

export async function botStatus(id: unknown): Promise<{ bookingId: string; status: BotStatus }> {
  const { bookingId, event } = await load(id);
  return { bookingId, status: await statusOf(bookingId, event) };
}

// ---------------------------------------------------------------------------
// Cancel

/** Release an unpaid hold and close its payment page. Throws already_paid when money was taken, also during the call. */
export async function botCancel(id: unknown): Promise<{ bookingId: string; status: BotStatus }> {
  const { bookingId, event } = await load(id);
  const p = propsOf(event);
  if (event.status !== "cancelled" && p.status === "hold") {
    if (p.provider === "stripe" && p.payPage) {
      const { sessions } = getStripe().checkout;
      if ((await sessions.retrieve(p.payPage)).status === "open") {
        await sessions.expire(p.payPage).catch(async (err) => {
          // Paid between the two calls: said below. Anything else is a real failure.
          if ((await sessions.retrieve(p.payPage)).status === "open") throw err;
        });
      }
    }
    // Paystack can't close its page: a later payment there is paid_not_confirmed and alerts the owner.
    const { paid, pending } = await payment(bookingId, p);
    // Waiting for the PIN: no final answer yet, so 502 "try again" and the hold stays (one that ran out answers "expired" below).
    if (pending && !isExpiredHold(event, Date.now())) throw new Error(`Payment of ${bookingId} is still going through`);
    if (!paid && !pending) await releaseHold(event.id!);
  }

  // Read again: the guest may have paid while this ran.
  const now = await botStatus(bookingId);
  const paid =
    now.status === "confirmed" || now.status === "paid_not_confirmed" || now.status === "hold";
  if (paid) throw new BotError(409, "already_paid", "This booking is paid, so it was not cancelled", now);
  return now;
}

// ---------------------------------------------------------------------------
// Hold

/** What the bot needs to send the guest to pay, read from the hold and its payment page. */
async function payDetails(bookingId: string, p: BookingProps) {
  const base = {
    bookingId,
    rooms: Number(p.rooms),
    checkIn: p.checkIn,
    checkOut: p.checkOut,
    totalGhs: Number(p.totalGhs),
  };
  if (p.provider !== "stripe") {
    return { ...base, payUrl: p.payPage, currency: "GHS", amount: base.totalGhs, expiresAt: p.expiresAt };
  }
  const session = await getStripe().checkout.sessions.retrieve(p.payPage);
  return {
    ...base,
    payUrl: session.url,
    currency: "USD",
    amount: (session.amount_total ?? 0) / 100,
    // The page closes 5 minutes before the hold ends.
    expiresAt: new Date(session.expires_at * 1000).toISOString(),
  };
}

/** The same key again: the booking it made, once its payment page is there. */
async function repeat(bookingId: string, phone: string) {
  for (let tries = 0; ; tries++) {
    const event = await getEventOrDeleted(eventIdFor(bookingId));
    const p = propsOf(event);
    if (event && p.botPhone && p.botPhone !== phone) {
      throw new BotError(409, "key_conflict", "This idempotency_key was used for another phone number");
    }
    if (event) {
      const status = await statusOf(bookingId, event);
      if (status !== "hold") {
        throw new BotError(409, "key_used", "The booking of this idempotency_key is no longer open. Use a new key to book again", { bookingId, status });
      }
      if (p.payPage) return payDetails(bookingId, p);
    }
    if (tries === 8) throw new BotError(503, "in_progress", "This booking is still being started. Send the same key again in a few seconds");
    await sleep(500);
  }
}

export async function botHold(body: Record<string, unknown>, origin: string) {
  const invalid = (message: string) => new BotError(400, "invalid", message);

  const key = body.idempotency_key;
  if (typeof key !== "string" || key.length < 8 || key.length > 200) {
    throw invalid("idempotency_key must be text of 8 to 200 characters");
  }
  const name = str(body.name, 100);
  if (name.length < 2) throw invalid("Please enter your name");
  // WhatsApp gives numbers with the country code and without the plus.
  const typed = str(body.phone, 30);
  const parsed = parsePhoneNumberFromString(typed.startsWith("+") ? typed : `+${typed}`);
  if (!parsed?.isPossible()) throw invalid("Please enter a valid phone number, with the right country code");
  const phone = parsed.number;
  if (body.email != null && typeof body.email !== "string") throw invalid("Please enter a valid email");
  const email = str(body.email, 200).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw invalid("Please enter a valid email");
  const method = body.method;
  if (method !== "card" && method !== "momo") throw invalid("method must be momo or card");

  const bookingId = refForKey(key);
  const eventId = eventIdFor(bookingId);
  if (await getEventOrDeleted(eventId)) return repeat(bookingId, phone);

  const q = quote(body.rooms, body.checkIn, body.checkOut);
  const maxGuests = roomData[0].occupancy * q.tier.rooms;
  const guests = body.guests;
  if (typeof guests !== "number" || !Number.isInteger(guests) || guests < 1 || guests > maxGuests) {
    throw invalid(`${q.tier.label} sleeps up to ${maxGuests} guests`);
  }

  // Everything that can fail without holding dates comes first, so a failure here doesn't use up the key.
  if (method === "momo" && !process.env.PAYSTACK_SECRET_KEY) throw new PaystackNotConfiguredError();
  if (method === "card") getStripe();
  const ghsPerUsd = method === "card" ? await getGhsPerUsd() : await getGhsPerUsd().catch(() => null);

  // The guest's own open hold doesn't count against the new dates, and stays when those are taken.
  const old = await openBotHolds(phone);
  const blocks = await listBlocks(q.checkIn, q.checkOut, (e) => old.some((o) => o.id === e.id), true);
  const soldOut = () => new BotError(409, "sold_out", "Those dates are no longer available");
  if (!rangeFits(nightlyFreeRooms(blocks, q.checkIn, q.checkOut, TOTAL_ROOMS), q.checkIn, q.checkOut, q.tier.rooms)) {
    throw soldOut();
  }
  for (const o of old) {
    if (o.id !== eventId) await botCancel(propsOf(o).bookingId);
  }

  const details: BookingDetails = {
    bookingId,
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
    // utm_source shows as "Source: whatsapp_bot" on the calendar, in the owner's alert and in Meta.
    meta: { utm_source: BOT_SOURCE, botPhone: phone },
  };
  const test = method === "card" ? isStripeTestMode() : isPaystackTestMode();
  try {
    await createHold(details, method === "card" ? CARD_HOLD_MINUTES : PAYSTACK_HOLD_MINUTES, test, eventId);
  } catch (err) {
    // The same key twice at the same moment: the other call made the hold.
    if ((err as { code?: number }).code === 409) return repeat(bookingId, phone);
    if (err instanceof SoldOutError) throw soldOut();
    throw err;
  }

  try {
    await keepOneHold(eventId, phone);
    await ghlBookingStarted(details, test);
    const page = await openPaymentPage(details, q, eventId, ghsPerUsd, origin);
    await attachPaymentRef(eventId, page.ref, page.payPage);
    const event = await getEventOrDeleted(eventId);
    if (event?.status === "cancelled") {
      // Cancelled while the page was being made: never hand out a page for released dates.
      if (method === "card") await getStripe().checkout.sessions.expire(page.payPage);
      throw new BotError(409, "key_used", "This booking was cancelled while it was being started", { bookingId, status: "released" });
    }
    return await payDetails(bookingId, propsOf(event));
  } catch (err) {
    await releaseHold(eventId).catch(() => {});
    throw err;
  }
}

/** Two requests of one phone at the same moment: the newest hold stays, whoever looks first. */
async function keepOneHold(eventId: string, phone: string) {
  const holds = await openBotHolds(phone);
  const age = (e: CalendarEvent) => `${e.created ?? ""} ${e.id}`;
  const own = holds.find((e) => e.id === eventId);
  for (const other of holds) {
    if (other.id === eventId) continue;
    if (own && age(other) > age(own)) {
      throw new BotError(409, "replaced", "A newer request of this phone number took over", { bookingId: propsOf(other).bookingId });
    }
    await botCancel(propsOf(other).bookingId);
  }
}

// shortcut: the payment pages repeat startCard and startPaystack of src/app/api/booking/route.ts, which another
// change owned when this was written; move both to one shared function the next time either changes.
async function openPaymentPage(d: BookingDetails, q: Quote, eventId: string, ghsPerUsd: number | null, origin: string) {
  const nightsLabel = `${q.nights} night${q.nights === 1 ? "" : "s"}`;
  const cancelUrl = `${origin}/api/booking/cancel?b=${d.bookingId}&e=${eventId}`;
  const email = d.guestEmail || placeholderEmail(d.bookingId);
  const metadata: Record<string, string> = {
    bookingId: d.bookingId,
    eventId,
    rooms: String(d.rooms),
    roomsLabel: d.roomsLabel,
    checkIn: d.checkIn,
    checkOut: d.checkOut,
    nights: String(q.nights),
    totalGhs: String(d.totalGhs),
    ...(ghsPerUsd ? { ghsPerUsd: String(ghsPerUsd) } : {}),
    guestName: d.guestName,
    guestPhone: d.guestPhone,
    guests: String(d.guests),
    source: BOT_SOURCE,
  };

  if (d.provider === "paystack") {
    const url = await initializeTransaction({
      email,
      amountGhs: d.totalGhs,
      reference: d.bookingId,
      callbackUrl: `${origin}/reserve/confirmed`,
      cancelUrl,
      metadata,
      dashboardFields: [
        { label: "Booking", value: d.bookingId },
        { label: "Stay", value: `${d.checkIn} to ${d.checkOut} (${nightsLabel})` },
        { label: "Rooms", value: d.roomsLabel },
        { label: "Guest", value: `${d.guestName}, ${d.guestPhone}` },
      ],
    });
    return { ref: d.bookingId, payPage: url };
  }

  const rate = ghsPerUsd!; // card: botHold got it or threw
  const session = await getStripe().checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    customer_email: email,
    client_reference_id: d.bookingId,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: ghsToUsdCents(d.totalGhs, rate),
          product_data: {
            name: `Aracuya · ${d.roomsLabel} · ${nightsLabel}`,
            description: `${d.checkIn} to ${d.checkOut} · GH₵${d.totalGhs.toLocaleString("en-US")} at ${rate.toFixed(2)} GHS/USD`,
          },
        },
      },
    ],
    metadata,
    payment_intent_data: {
      metadata,
      ...(d.guestEmail ? { receipt_email: d.guestEmail } : {}),
      description: `Aracuya booking ${d.bookingId}`,
      statement_descriptor_suffix: "ARACUYA",
    },
    custom_text: {
      submit: {
        message: `${CANCELLATION_POLICY} Payments for Aracuya are processed by Automaddie; your card statement will show AUTOMADDIE* ARACUYA.`,
      },
    },
    expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60,
    success_url: `${origin}/reserve/confirmed?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: cancelUrl,
  });
  return { ref: session.id, payPage: session.id };
}
