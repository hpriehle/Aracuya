// Owner alerts (server-only): each one lands in the Siteboard Aracuya inbox as the guest's
// own conversation, answered there from the @aracuya.com address. Only when Siteboard does
// not take it does the same alert go out as an email through Resend, so none is lost.
//
// Env:
//   HUB_INGEST_TOKEN      the Siteboard hub's token (the same one as /api/collect)
//   HUB_LEAD_URL          optional: another hub endpoint (local checks)
//   RESEND_API_KEY        the backup email
//   BOOKING_NOTIFY_EMAIL  who gets the backup email (default harrison@riehle.co)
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

export interface HubLead {
  /** The hub keeps one lead per id, so a retry never duplicates. */
  externalId?: string;
  name: string;
  phone?: string;
  email?: string;
  message: string;
  page: string;
  isTest?: boolean;
}

/** One lead into the Siteboard Aracuya inbox. Throws when the hub does not take it within 3 seconds. */
export async function sendToHub(l: HubLead): Promise<void> {
  if (!process.env.HUB_INGEST_TOKEN) throw new Error("HUB_INGEST_TOKEN not set");
  const digits = waDigits(l.phone ?? "");
  const res = await fetch(process.env.HUB_LEAD_URL || "https://hub.clntacq.com/api/ingest/lead", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.HUB_INGEST_TOKEN}` },
    body: JSON.stringify({
      site: "aracuya",
      external_id: l.externalId,
      name: l.name,
      phone: digits ? `+${digits}` : l.phone,
      email: l.email || undefined,
      message: l.message,
      page: l.page,
      is_test: l.isTest,
    }),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`hub ${res.status}`);
}

/** To Siteboard; the email only when Siteboard fails or times out. Never throws on a failed alert. */
async function alert(lead: Omit<HubLead, "message" | "page">, subject: string, text: string, idempotencyKey?: string) {
  try {
    await sendToHub({ ...lead, message: `${subject}\n\n${text}`, page: "/reserve" });
  } catch (err) {
    console.error("[booking-alert] Siteboard failed, sending the backup email:", (err as Error).message);
    await send(
      process.env.BOOKING_NOTIFY_EMAIL ?? "harrison@riehle.co",
      subject,
      text,
      process.env.BOOKING_EMAIL_FROM ?? TEST_SENDER,
      idempotencyKey
    );
  }
}

export async function sendBookingEmails(p: BookingProps, paidLabel: string, testMode: boolean) {
  const prefix = testMode ? "[TEST] " : "";

  await alert(
    { externalId: p.bookingId, name: p.guestName, phone: p.guestPhone, email: p.guestEmail, isTest: testMode },
    `${prefix}New booking: ${p.roomsLabel}, ${formatDate(p.checkIn)} (${p.guestName})`,
    [
      ...summaryLines(p, paidLabel),
      "",
      `Guest: ${p.guestName}`,
      ...(p.guestEmail ? [`Email: ${p.guestEmail}`] : []),
      `Phone: ${p.guestPhone}`,
      ...(p.referral ? [`Referral: ${p.referral}`] : []),
      ...(utmSourceLabel(p) ? [`Source: ${utmSourceLabel(p)}`] : []),
      `Payment ref: ${p.paymentRef}`,
      "",
      "The dates are blocked on the Aracuya Villas Google Calendar.",
    ].join("\n")
  );
}

/** A booking entered by hand (the manager's /booked page or Abeiku's Booked button). */
export async function sendBookedAlert(p: BookingProps) {
  const told = p.meta === "sent";
  await alert(
    { externalId: p.bookingId, name: p.guestName, phone: p.guestPhone },
    `${told ? "" : "ACTION NEEDED: Facebook was not told. "}Booked: ${p.roomsLabel}, ${formatDate(p.checkIn)} (${p.guestName})`,
    [
      ...(told
        ? []
        : [
            p.meta === "skipped"
              ? "Facebook was NOT told about this booking: the Meta connection is not set up on the site."
              : "Facebook was NOT told about this booking: Meta refused the Purchase twice.",
            "The booking itself is fine and the dates are blocked.",
            "",
          ]),
      `Booking: ${p.bookingId}`,
      `Stay: ${formatDate(p.checkIn)} → ${formatDate(p.checkOut)}`,
      `Rooms: ${p.roomsLabel}`,
      ...(p.guests ? [`Guests: ${p.guests}`] : []),
      `Paid: ${p.paid}`,
      "",
      `Guest: ${p.guestName}`,
      `Phone: ${p.guestPhone}`,
      ...(utmSourceLabel(p) ? [`Source: ${utmSourceLabel(p)}`] : []),
      ...(p.utm_term ? [`Price test: ${p.utm_term}`] : []),
      "",
      "The dates are blocked on the Aracuya Villas Google Calendar.",
    ].join("\n"),
    `booked-${p.bookingId}`
  );
}

/** Something needs a human: e.g. a guest paid but their hold had vanished. */
export async function sendOwnerAlert(subject: string, lines: string[], guest: Omit<HubLead, "message" | "page">) {
  await alert(guest, `ACTION NEEDED: ${subject}`, lines.join("\n"));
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
 * details in Siteboard even when the WhatsApp message is never sent.
 */
export async function sendLeadEmail(l: LeadProps, testMode: boolean) {
  const dates = `${formatDate(l.checkIn)} → ${formatDate(l.checkOut)}`;
  const total = `GH₵${l.totalGhs.toLocaleString("en-US")}`;
  const reply = `Hello ${l.name}, this is Aracuya Villas. We received your booking request: ${l.roomsLabel}, ${dates}, ${total} by Mobile Money.`;

  await alert(
    { externalId: l.eventId, name: l.name, phone: l.phone, email: l.email, isTest: testMode },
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
    // Resend sends one backup email per key (kept 24 hours), across server instances.
    `lead-${l.eventId}`
  );
}

/**
 * A guest typed their number in the booking form: the owner gets it before any payment, to message them
 * when the payment fails or they leave. No name yet: Siteboard shows the number.
 */
export async function sendStartedAlert(l: Omit<LeadProps, "email" | "guests">, testMode: boolean) {
  const dates = `${formatDate(l.checkIn)} → ${formatDate(l.checkOut)}`;
  const total = `GH₵${l.totalGhs.toLocaleString("en-US")}`;
  const hello = `Hello${l.name ? ` ${l.name}` : ""}, this is Aracuya Villas. You started a booking with us: ${l.roomsLabel}, ${dates}. Can we help you finish it?`;

  await alert(
    { externalId: l.eventId, name: l.name, phone: l.phone, isTest: testMode },
    `${testMode ? "[TEST] " : ""}Started booking, not paid yet: ${l.name || l.phone}, ${dates}, ${l.roomsLabel}, ${total}`,
    [
      `Stay: ${dates}`,
      `Rooms: ${l.roomsLabel}`,
      `Total: ${total} (not paid)`,
      "",
      ...(l.name ? [`Guest: ${l.name}`] : []),
      `Phone: ${l.phone}`,
      `Message them: https://wa.me/${waDigits(l.phone)}?text=${encodeURIComponent(hello)}`,
      ...(l.source ? [`Source: ${l.source}`] : []),
      `Request: ${l.eventId}`,
      "",
      "They may still be paying: a paid booking arrives here as \"New booking\". Until then no payment is confirmed.",
    ].join("\n"),
    `started-${l.eventId}`
  );
}
