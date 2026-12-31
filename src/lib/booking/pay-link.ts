// The link in the guest's WhatsApp: https://aracuya.com/pay/ARC-1A2B3C4D?s=1-270101-270103
// An ended hold is deleted from the calendar, so the link itself carries the rooms and dates.
// They only fill in the public booking form (like /reserve?checkin=), so they need no signature.

import type { BookingDetails } from "./calendar";
import { quote } from "./pricing";

const short = (date: string) => date.slice(2).replaceAll("-", "");
const long = (d: string) => `20${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4)}`;

export function payLink(d: Pick<BookingDetails, "bookingId" | "rooms" | "checkIn" | "checkOut">): string {
  return `https://aracuya.com/pay/${d.bookingId}?s=${d.rooms}-${short(d.checkIn)}-${short(d.checkOut)}`;
}

/** The booking page with that stay filled in, or empty when it can't be booked (dates passed, link cut short). */
export function reservePath(stay: string | null): string {
  const m = /^(\d)-(\d{6})-(\d{6})$/.exec(stay ?? "");
  if (!m) return "/reserve";
  try {
    const q = quote(Number(m[1]), long(m[2]), long(m[3]));
    return `/reserve?rooms=${q.tier.rooms}&checkin=${q.checkIn}&checkout=${q.checkOut}`;
  } catch {
    return "/reserve";
  }
}
