// Booking emails via Resend (server-only).
//
// Env:
//   RESEND_API_KEY
//   BOOKING_NOTIFY_EMAIL  who hears about new bookings (default harrison@riehle.co)
//   BOOKING_EMAIL_FROM    optional sender on a domain verified in Resend
//
// Owner notifications only. Guest emails (and later WhatsApp) are sent by GHL
// workflows triggered from ghl-booking.ts.

import { Resend } from "resend";
import type { BookingProps } from "./calendar";
import { utmSourceLabel } from "@/lib/referral";
import { waDigits } from "./whatsapp";

const TEST_SENDER = "Aracuya Bookings <onboarding@resend.dev>";

function formatDate(date: string): string {
  return new Date(date + "T12:00:00Z").toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function summaryLines(p: BookingProps, paidLabel: string): string[] {
  return [
    `Booking: ${p.bookingId}`,
    `Stay: ${formatDate(p.checkIn)} → ${formatDate(p.checkOut)}`,
    `Rooms: ${p.roomsLabel}`,
    `Guests: ${p.guests}`,
    `Total: GH₵${Number(p.totalGhs).toLocaleString("en-US")} (paid ${paidLabel})`,
  ];
}

async function send(to: string, subject: string, text: string, from: string, idempotencyKey?: string) {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.warn("[booking-email] RESEND_API_KEY not set; skipped:", subject);
    return;
  }
  const { error } = await new Resend(key).emails.send({ from, to, subject, text }, { idempotencyKey });
  if (error) console.error("[booking-email] send failed:", subject, error);
}

export async function sendBookingEmails(p: BookingProps, paidLabel: string, testMode: boolean) {
  const owner = process.env.BOOKING_NOTIFY_EMAIL ?? "harrison@riehle.co";
  const from = process.env.BOOKING_EMAIL_FROM ?? TEST_SENDER;
  const prefix = testMode ? "[TEST] " : "";

  await send(
    owner,
    `${prefix}New booking: ${p.roomsLabel}, ${formatDate(p.checkIn)} (${p.guestName})`,
    [
      ...summaryLines(p, paidLabel),
      "",
      `Guest: ${p.guestName}`,
      `Email: ${p.guestEmail}`,
      `Phone: ${p.guestPhone}`,
      ...(p.referral ? [`Referral: ${p.referral}`] : []),
      ...(utmSourceLabel(p) ? [`Source: ${utmSourceLabel(p)}`] : []),
      `Payment ref: ${p.paymentRef}`,
      "",
      "The dates are blocked on the Aracuya Villas Google Calendar.",
    ].join("\n"),
    from
  );
}

/** Something needs a human: e.g. a guest paid but their hold had vanished. */
export async function sendOwnerAlert(subject: string, lines: string[]) {
  const owner = process.env.BOOKING_NOTIFY_EMAIL ?? "harrison@riehle.co";
  await send(owner, `ACTION NEEDED: ${subject}`, lines.join("\n"), process.env.BOOKING_EMAIL_FROM ?? TEST_SENDER);
}

export interface LeadProps {
  eventId: string;
  name: string;
  phone: string;
  email?: string;
  guests?: number;
  roomsLabel: string;
  checkIn: string;
  checkOut: string;
  totalGhs: number;
  /** "meta / siteboard-rounds / test-ad" (utmSourceLabel), or "". */
  source?: string;
}

/**
 * A guest chose Mobile Money and left the site for WhatsApp: the owner gets their
 * details even when the WhatsApp message is never sent.
 */
export async function sendLeadEmail(l: LeadProps, testMode: boolean) {
  const owner = process.env.BOOKING_NOTIFY_EMAIL ?? "harrison@riehle.co";
  const dates = `${formatDate(l.checkIn)} → ${formatDate(l.checkOut)}`;
  const total = `GH₵${l.totalGhs.toLocaleString("en-US")}`;
  const reply = `Hello ${l.name}, this is Aracuya Villas. We received your booking request: ${l.roomsLabel}, ${dates}, ${total} by Mobile Money.`;

  await send(
    owner,
    `${testMode ? "[TEST] " : ""}New Mobile Money request: ${l.name}, ${dates}, ${l.roomsLabel}, ${total}`,
    [
      `${l.name} filled in the booking form and tapped "Continue on WhatsApp". If no WhatsApp message arrived, reply here:`,
      `https://wa.me/${waDigits(l.phone)}?text=${encodeURIComponent(reply)}`,
      "",
      `Stay: ${dates}`,
      `Rooms: ${l.roomsLabel}`,
      ...(l.guests ? [`Guests: ${l.guests}`] : []),
      `Total: ${total} (not paid)`,
      "",
      `Guest: ${l.name}`,
      `Phone: ${l.phone}`,
      ...(l.email ? [`Email: ${l.email}`] : []),
      ...(l.source ? [`Source: ${l.source}`] : []),
      `Request: ${l.eventId}`,
      "",
      "Nothing is paid and no dates are held: check the calendar before confirming.",
    ].join("\n"),
    process.env.BOOKING_EMAIL_FROM ?? TEST_SENDER,
    // Resend sends one email per key (kept 24 hours), across server instances.
    `lead-${l.eventId}`
  );
}
