// A booking that is already paid, entered by hand: the manager's /booked page and
// Abeiku's Booked button (POST /api/booked) both end here. The contract is in
// docs/booked-endpoint.md.
//
// Env: BOOKED_API_SECRET (the endpoint's Bearer secret), BOOKED_PAGE_TOKEN (the manager's private link).

import { createHash, timingSafeEqual } from "node:crypto";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import { splitPriceRef } from "@/lib/ab/price";
import { sendMetaPurchase } from "@/lib/meta/capi";
import { rangeFits } from "./availability";
import {
  BookingUndoneError,
  CalendarNotConfiguredError,
  SoldOutError,
  createBooked,
  getFreeRooms,
  noteBooked,
  type BookingProps,
} from "./calendar";
import { sendBookedAlert } from "./email";
import { QuoteError, quote } from "./pricing";
import { decodeRef } from "./ref-code";

export type BookedResult = { status: number; body: Record<string, unknown> };

/** A guest who already arrived can still be entered, this many days back. */
export const BOOKED_PAST_DAYS = 14;

const PAID_BY: Record<string, string> = { momo: "Mobile Money", cash: "cash", other: "other" };

/** Constant-time: both sides are hashed first, so the lengths never differ. An unset or short secret matches nothing. */
export function secretMatches(given: string | null | undefined, expected: string | undefined): boolean {
  if (!given || !expected || expected.length < 16) return false;
  const hash = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(hash(given), hash(expected));
}

const invalid = (field: string, error: string): BookedResult => ({
  status: 400,
  body: { error, code: "invalid", field },
});

/** "101", or "meta-siteboard-rounds" from before the codes (the Ref line the site puts in the WhatsApp message) → utm_source "meta", utm_campaign "siteboard-rounds". */
/** A Ref that ends in the price-test tag ("101800" or ".p800", docs/price-test.md) also gives utm_term "whatsapp.p800": the price the guest saw. */
function utmFromSiteRef(siteRef: string): BookingProps {
  const { ad, ghs } = splitPriceRef(decodeRef(siteRef));
  const [source, ...campaign] = ad.split("-");
  return {
    ...(source ? { utm_source: source } : {}),
    ...(campaign.length ? { utm_campaign: campaign.join("-") } : {}),
    ...(ghs ? { utm_term: `whatsapp.p${ghs}` } : {}),
  };
}

function result(p: BookingProps, extra: Record<string, unknown>): BookedResult {
  return {
    status: 200,
    body: {
      ok: true,
      status: "booked",
      booking_ref: p.bookingId,
      check_in: p.checkIn,
      check_out: p.checkOut,
      room: Number(p.rooms),
      room_label: p.roomsLabel,
      amount: Number(p.amount),
      currency: p.currency,
      meta: p.meta ?? "pending",
      ...extra,
    },
  };
}

/** Validate, close the nights on the calendar, tell Meta and the Siteboard inbox. Never throws. */
export async function markBooked(body: Record<string, unknown>): Promise<BookedResult> {
  const text = (v: unknown, max: number) => (typeof v === "string" && v.trim().length <= max ? v.trim() : null);

  const ref = text(body.booking_ref, 64);
  if (!ref || !/^[A-Za-z0-9_-]{4,64}$/.test(ref)) {
    return invalid("booking_ref", "booking_ref must be 4 to 64 letters, digits, - or _");
  }
  const name = text(body.guest_name, 100);
  if (!name || name.length < 2) return invalid("guest_name", "Enter the guest's name");
  // A number typed without a country code is a Ghana number.
  const phone = parsePhoneNumberFromString(text(body.phone, 30) ?? "", "GH");
  if (!phone?.isPossible()) {
    return invalid("phone", "Enter the guest's WhatsApp number, e.g. 024 123 4567 or +44 7700 900123");
  }

  let q;
  try {
    q = quote(body.room, body.check_in, body.check_out, "base", BOOKED_PAST_DAYS);
  } catch (err) {
    if (!(err instanceof QuoteError)) throw err;
    const field = /room|house/.test(err.message) ? "room" : /out/.test(err.message) ? "check_out" : "check_in";
    return invalid(field, err.message);
  }

  const guests = body.guests ?? null;
  if (guests !== null && (!Number.isInteger(guests) || (guests as number) < 1 || (guests as number) > 20)) {
    return invalid("guests", "guests must be a whole number from 1 to 20");
  }
  const amount = body.amount;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) {
    return invalid("amount", "Enter the amount paid, as a number above 0");
  }
  const currency = body.currency;
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
    return invalid("currency", "currency must be a 3-letter code such as GHS");
  }
  const siteRef = body.site_ref == null ? "" : text(body.site_ref, 100)?.replace(/[\x00-\x1f\x7f]/g, "");
  if (siteRef == null) return invalid("site_ref", "site_ref must be text, 100 characters at most");
  const bookedAt = body.booked_at == null ? Date.now() : typeof body.booked_at === "string" ? Date.parse(body.booked_at) : NaN;
  if (Number.isNaN(bookedAt) || bookedAt > Date.now() + 5 * 60_000) {
    return invalid("booked_at", "booked_at must be an ISO date and time, not in the future");
  }
  const paidBy = body.paid_by ?? null;
  if (paidBy !== null && !(typeof paidBy === "string" && paidBy in PAID_BY)) {
    return invalid("paid_by", "paid_by must be momo, cash or other");
  }
  if (body.test != null && typeof body.test !== "boolean") return invalid("test", "test must be true or false");
  const test = body.test === true;

  const money = `${currency === "GHS" ? "GH₵" : `${currency} `}${amount.toLocaleString("en-US")}`;
  const props: BookingProps = {
    source: "aracuya-site",
    bookingId: ref,
    rooms: String(q.tier.rooms),
    roomsLabel: q.tier.label,
    status: "confirmed",
    provider: "manual",
    checkIn: q.checkIn,
    checkOut: q.checkOut,
    guestName: name,
    guestPhone: phone.number,
    ...(guests !== null ? { guests: String(guests) } : {}),
    amount: String(amount),
    currency,
    // Abeiku's sync reads the total only from here.
    ...(currency === "GHS" ? { totalGhs: String(amount) } : {}),
    paid: paidBy ? `${money} by ${PAID_BY[paidBy as string]}` : money,
    ...(siteRef ? { siteRef } : {}),
    ...utmFromSiteRef(siteRef),
    bookedAt: new Date(bookedAt).toISOString(),
    enteredAt: new Date().toISOString(),
  };
  // Meta refuses events older than 7 days; an older booking is reported as of now.
  const recent = Date.now() - bookedAt < 7 * 86_400_000;
  const purchase = (p: BookingProps) =>
    sendMetaPurchase(p, { value: Number(p.amount), currency: p.currency, test, time: recent ? bookedAt : undefined, actionSource: "chat" });
  // A Purchase that failed is sent once more, with the same event_id.
  const tellMeta = async (p: BookingProps) => {
    const first = await purchase(p);
    return first === "failed" ? purchase(p) : first;
  };

  try {
    if (test) {
      // Nothing is written; Meta only gets it as a test event (META_TEST_EVENT_CODE).
      if (!rangeFits(await getFreeRooms(q.checkIn, q.checkOut), q.checkIn, q.checkOut, 1)) throw new SoldOutError();
      return result({ ...props, meta: await tellMeta(props) }, { repeat: false, test: true });
    }

    const { created, props: stored } = await createBooked(
      props,
      [
        `Booking ${ref} (entered by hand)`,
        `Guest: ${name}`,
        `Phone: ${phone.number}`,
        ...(guests !== null ? [`Guests: ${guests}`] : []),
        `Rooms: ${q.tier.label}`,
        `Paid: ${props.paid}`,
        ...(siteRef ? [`Ref: ${siteRef}`] : []),
        ...(props.utm_term ? [`Price test: ${props.utm_term}`] : []),
      ].join("\n")
    );
    if (!created) {
      // A repeat gets the first booking back. Only a Purchase that failed is sent again (same event_id).
      if (stored.meta !== "failed") return result(stored, { repeat: true });
      const retried = { ...stored, meta: await tellMeta(stored) };
      await noteBooked(retried).catch((err) => console.error("[booked] note failed", err));
      return result(retried, { repeat: true });
    }

    // The nights are closed. Nothing below can undo that.
    const done = { ...props, meta: await tellMeta(props) };
    // The alert goes after Meta: it says so when Facebook was not told.
    await Promise.all([
      sendBookedAlert(done).catch((err) => console.error("[booked] alert failed", err)),
      noteBooked(done).catch((err) => console.error("[booked] note failed", err)),
    ]);
    return result(done, { repeat: false });
  } catch (err) {
    if (err instanceof SoldOutError) {
      return { status: 409, body: { error: "Those dates are already booked", code: "dates_taken" } };
    }
    if (err instanceof BookingUndoneError) return { status: 409, body: { error: err.message, code: "ref_undone" } };
    if (err instanceof CalendarNotConfiguredError) {
      return { status: 503, body: { error: "The calendar is not set up", code: "calendar_unavailable" } };
    }
    console.error("[booked]", ref, err);
    return { status: 502, body: { error: "The calendar could not be reached. Try again.", code: "calendar_error" } };
  }
}
