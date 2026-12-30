// Tell Abeiku (the partner system) that a guest filled in the booking form: Abeiku sends them
// the approved WhatsApp message with a link back to their payment page. See docs/form-whatsapp.md.
//
// Off unless FORM_WHATSAPP=on. Never throws, never takes more than 4 seconds, and never logs
// the guest's phone or name. Abeiku ignores a repeated booking_ref, so a retry can't send twice.

import { after } from "next/server";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import type { BookingDetails } from "./calendar";
import { payLink } from "./pay-link";

const DEFAULT_URL = "https://abeiku.com/api/public/referral/aracuya/form-message";
const TIMEOUT_MS = 4_000;
const RETRY_AFTER_MS = 300;

/** The first name for "Hello {name}", or "there" when what they typed isn't one. */
export function greetingName(guestName: string): string {
  const first = guestName.trim().replace(/^(?:(?:mr|mrs|ms|miss|madam|dr|prof|rev)\b\.?\s*)+/i, "").split(/\s+/)[0];
  return /^\p{L}[\p{L}\p{M}'’-]{1,29}$/u.test(first) ? first : "there";
}

/** "1 to 3 January", "30 January to 2 February". */
export function stayDates(checkIn: string, checkOut: string): string {
  const [from, to] = [checkIn, checkOut].map((d) => ({
    day: Number(d.slice(8)),
    month: new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }),
  }));
  const sameMonth = checkIn.slice(0, 7) === checkOut.slice(0, 7);
  return `${from.day}${sameMonth ? "" : ` ${from.month}`} to ${to.day} ${to.month}`;
}

export function buildFormMessage(d: BookingDetails) {
  return {
    booking_ref: d.bookingId,
    phone: (parsePhoneNumberFromString(d.guestPhone)?.number ?? d.guestPhone).replace(/\D/g, ""),
    name: greetingName(d.guestName),
    rooms: d.roomsLabel === "Entire House" ? "the Entire House" : d.roomsLabel,
    dates: stayDates(d.checkIn, d.checkOut),
    total: `GH₵${d.totalGhs.toLocaleString("en-US")}`,
    link: payLink(d),
  };
}

/** Starts now and never holds up the guest: after() keeps the function alive until it is done (Netlify: context.waitUntil). */
export function sendFormMessage(d: BookingDetails, testPayment: boolean): void {
  if (process.env.FORM_WHATSAPP === "on" && !testPayment) after(post(d));
}

async function post(d: BookingDetails): Promise<void> {
  const failed = (why: unknown) => console.error("[form-whatsapp] not sent", d.bookingId, why);
  try {
    const secret = process.env.ABEIKU_REFERRAL_SECRET;
    if (!secret) return failed("ABEIKU_REFERRAL_SECRET is not set");
    const init: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify(buildFormMessage(d)),
      signal: AbortSignal.timeout(TIMEOUT_MS), // one limit for both tries
    };
    const attempt = () => fetch(process.env.ABEIKU_FORM_MESSAGE_URL || DEFAULT_URL, init);

    let res = await attempt().catch((err) => {
      if (init.signal!.aborted) throw err;
      return null;
    });
    if (!res || res.status >= 500) {
      await new Promise((r) => setTimeout(r, RETRY_AFTER_MS));
      res = await attempt();
    }
    if (!res.ok) return failed(res.status);
    // Abeiku answers 200 { sent: false, reason } when WhatsApp refused it. Not its reason: that could name the guest.
    if ((await res.json().catch(() => null))?.sent === false) failed("Abeiku answered sent: false");
  } catch (err) {
    failed((err as Error).name);
  }
}
