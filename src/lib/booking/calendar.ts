// Google Calendar access for bookings (server-only).
//
// Auth: a Google service account that the Aracuya calendar is shared with
// ("Make changes and see all event details"). Env:
//   GOOGLE_SERVICE_ACCOUNT_EMAIL
//   GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY   (PEM; literal "\n" sequences are OK)
//   GOOGLE_BOOKING_CALENDAR_ID           (Aracuya: aracuyagh@gmail.com, the primary calendar)
// Optional:
//   BLOCKING_ICAL_URLS    Comma-separated OTA export links (Airbnb, VRBO, Booking.com).
//                         Google Calendar subscribes to these, but subscribed calendars
//                         can't be shared with a service account, so we read them
//                         directly. Every event = whole house.
//   BOOKING_CALENDAR_MOCK=1  serve sample data instead of calling Google
//                            (also the default in dev when Google isn't configured)
//   BOOKING_CALENDAR_WRITES=on|off
//                         Whether holds/bookings are written to the real calendar.
//                         Default: real payments yes, test payments (Stripe test
//                         mode, Paystack test mode) no, so testing never blocks real
//                         dates. In-memory bookings still count in availability.

import { createHash, randomUUID } from "node:crypto";
import { unstable_cache } from "next/cache";
import { google, type calendar_v3 } from "googleapis";
import { rooms } from "@/data/rooms";
import { utmSourceLabel } from "@/lib/referral";
import {
  addDays,
  eventToBlock,
  isCompleteICal,
  isExpiredHold,
  parseICalBlocks,
  rangeFits,
  nightlyFreeRooms,
  type CalendarBlock,
} from "./availability";

export const TOTAL_ROOMS = rooms[0].totalRooms;

export class CalendarNotConfiguredError extends Error {
  constructor() {
    super("Google Calendar is not configured for bookings");
  }
}

export class SoldOutError extends Error {
  constructor() {
    super("Those dates were just booked by someone else");
  }
}

function getConfig() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(/\\n/g, "\n");
  const calendarId = process.env.GOOGLE_BOOKING_CALENDAR_ID;
  if (!email || !key || !calendarId) return null;
  return { email, key, calendarId };
}

export function isMockCalendar(): boolean {
  if (process.env.BOOKING_CALENDAR_MOCK === "1") return true;
  return !getConfig() && process.env.NODE_ENV !== "production";
}

/**
 * Whether a booking goes to the real Google Calendar. Test payments
 * (Stripe or Paystack test mode) stay in memory unless
 * BOOKING_CALENDAR_WRITES=on; BOOKING_CALENDAR_WRITES=off keeps everything in memory.
 */
function writesToGoogle(testPayment: boolean): boolean {
  if (isMockCalendar()) return false;
  const flag = process.env.BOOKING_CALENDAR_WRITES;
  if (flag === "on") return true;
  if (flag === "off") return false;
  return !testPayment;
}

let client: calendar_v3.Calendar | null = null;

function getClient(): { calendar: calendar_v3.Calendar; calendarId: string } {
  const config = getConfig();
  if (!config) throw new CalendarNotConfiguredError();
  if (!client) {
    const auth = new google.auth.JWT({
      email: config.email,
      key: config.key,
      scopes: ["https://www.googleapis.com/auth/calendar.events"],
    });
    client = google.calendar({ version: "v3", auth });
  }
  return { calendar: client, calendarId: config.calendarId };
}

// ---------------------------------------------------------------------------
// In-memory calendar, used for writes when real writes are disabled.
// Per server instance only — good enough for local testing.

// Kept on globalThis: Next bundles route handlers and pages separately, so a
// module-level Map would give the API and the confirmation page different copies.
const memoryStore = globalThis as typeof globalThis & {
  __aracuyaMemoryEvents?: Map<string, calendar_v3.Schema$Event>;
  __aracuyaMemoryDeleted?: Map<string, calendar_v3.Schema$Event>;
};
const memoryEvents = (memoryStore.__aracuyaMemoryEvents ??= new Map());
/** What was deleted, as Google keeps it (status "cancelled"). */
const memoryDeleted = (memoryStore.__aracuyaMemoryDeleted ??= new Map());

function memoryEventsInRange(start: string, end: string): calendar_v3.Schema$Event[] {
  return [...memoryEvents.values()].filter(
    (e) => (e.start?.date ?? "") < end && (e.end?.date ?? "") > start
  );
}

// ---------------------------------------------------------------------------
// Reading

async function listGoogleEvents(start: string, end: string): Promise<calendar_v3.Schema$Event[]> {
  if (isMockCalendar()) return [];
  const { calendar, calendarId } = getClient();
  const events: calendar_v3.Schema$Event[] = [];
  let pageToken: string | undefined;

  do {
    const res = await calendar.events.list({
      calendarId,
      timeMin: `${start}T00:00:00Z`,
      // Timed events covering the last night end the following morning.
      timeMax: `${addDays(end, 1)}T00:00:00Z`,
      singleEvents: true,
      showDeleted: false,
      maxResults: 2500,
      pageToken,
    });
    events.push(...(res.data.items ?? []));
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  return events;
}

function icalFeedUrls(): string[] {
  return (process.env.BLOCKING_ICAL_URLS ?? "")
    .split(/[\s,]+/)
    .filter((u) => u.startsWith("http"));
}

const FEED_TRY_MS = 3_500; // two tries: 7 s at most

/**
 * One OTA feed as blocks, asked now. A network error, timeout, 5xx or
 * incomplete calendar gets one more try.
 */
async function readFeed(url: string): Promise<CalendarBlock[]> {
  const attempt = async (): Promise<{ ics?: string; why?: string | number }> => {
    try {
      // no-store: a cached fetch would keep bad answers, and read a stalled one to its end.
      const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(FEED_TRY_MS) });
      if (!res.ok) return { why: res.status };
      const ics = await res.text();
      return isCompleteICal(ics) ? { ics } : { why: "not a complete calendar" };
    } catch (err) {
      return { why: (err as Error).name === "TimeoutError" ? "timed out" : "network error" };
    }
  };

  let { ics, why } = await attempt();
  const refused = typeof why === "number" && why < 500; // asking again won't help
  if (ics === undefined && !refused) ({ ics, why } = await attempt());
  if (ics === undefined) {
    // Log only the host: these URLs contain private access tokens.
    throw new Error(`iCal fetch failed for ${new URL(url).host}: ${why}`);
  }
  return parseICalBlocks(ics, TOTAL_ROOMS);
}

/** readFeed through a 5-minute cache. A failed read is never stored. A copy past 5 minutes is served once more while it refreshes. */
function readFeedCached(url: string): Promise<CalendarBlock[]> {
  // Keyed by a hash, no arguments: Next logs the key when a refresh fails, and the address is private.
  const key = createHash("sha256").update(url).digest("hex");
  return unstable_cache(() => readFeed(url), ["ota-feed", key], { revalidate: 300 })();
}

/** Sample bookings relative to today so the widget can be exercised locally. */
function mockBlocks(): CalendarBlock[] {
  const today = new Date().toISOString().slice(0, 10);
  const span = (from: number, nights: number, roomCount: number): CalendarBlock => ({
    startNight: addDays(today, from),
    endNight: addDays(today, from + nights),
    rooms: roomCount,
  });
  return [
    span(3, 3, 2), // 2 rooms taken → night closed (one party a night)
    span(10, 4, TOTAL_ROOMS), // whole house (e.g. Airbnb)
    span(18, 2, 1), // 1 room taken → night closed too
    span(19, 1, 1), // overlaps
  ];
}

/**
 * All blocks touching nights [start, end) from Google Calendar, the OTA iCal
 * feeds (Airbnb, VRBO, Booking.com) and any in-memory test bookings.
 * `ignore` drops specific calendar events (used by the hold race check).
 * `freshFeeds` reads the feeds past the 5-minute cache (used when a booking starts or is entered by hand).
 * Throws if any source fails: availability must never silently over-report.
 */
export async function listBlocks(
  start: string,
  end: string,
  ignore?: (event: calendar_v3.Schema$Event) => boolean,
  freshFeeds = false
): Promise<CalendarBlock[]> {
  const now = Date.now();
  const toBlocks = (events: calendar_v3.Schema$Event[]) =>
    events
      .filter((e) => !ignore?.(e))
      .map((e) => eventToBlock(e, TOTAL_ROOMS, now))
      .filter((b): b is CalendarBlock => b !== null);

  const [, googleEvents, ...feeds] = await Promise.all([
    sweepExpiredHolds(now).catch((err) => console.error("[holds] sweep failed", err)),
    listGoogleEvents(start, end),
    ...icalFeedUrls().map(freshFeeds ? readFeed : readFeedCached),
  ]);
  return [
    ...(isMockCalendar() ? mockBlocks() : []),
    ...toBlocks(googleEvents),
    ...toBlocks(memoryEventsInRange(start, end)),
    ...feeds.flat(),
  ];
}

const SWEEP_EVERY_MS = 5 * 60_000;
let lastSweep = 0;

/**
 * Delete unpaid holds past their expiry, on any date, so they never linger on
 * the calendar. Runs with availability reads, at most every 5 min per instance,
 * and every 5 min from netlify/functions/hold-sweep.mts (force: its own timer).
 */
export async function sweepExpiredHolds(now: number = Date.now(), force = false): Promise<void> {
  if (isMockCalendar() || (!force && now - lastSweep < SWEEP_EVERY_MS)) return;
  lastSweep = now;
  const { calendar, calendarId } = getClient();
  const res = await calendar.events.list({
    calendarId,
    privateExtendedProperty: ["source=aracuya-site", "status=hold"],
    maxResults: 2500,
  });
  const expired = (res.data.items ?? []).filter((e) => isExpiredHold(e, now));
  await Promise.all(
    expired.map(({ id }) =>
      // Reads again: the guest may have paid since the list was made.
      deleteEventIf(id!, (event) => isExpiredHold(event, now)).catch((err) =>
        console.error("[holds] not deleted, left for the next sweep", err)
      )
    )
  );
}

export async function getFreeRooms(start: string, end: string) {
  return nightlyFreeRooms(await listBlocks(start, end), start, end, TOTAL_ROOMS);
}

// ---------------------------------------------------------------------------
// Writing: holds → confirmed bookings

export interface BookingDetails {
  bookingId: string;
  rooms: number;
  roomsLabel: string;
  checkIn: string;
  checkOut: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  guests: number;
  totalGhs: number;
  provider: "stripe" | "paystack";
  referral?: string;
  /** Browser details for the Meta Purchase event (metaBrowserProps). */
  meta?: BookingProps;
}

export type BookingProps = Record<string, string>;

function bookingDescription(d: BookingDetails, extra: string[] = []): string {
  return [
    `Booking ${d.bookingId} (booked on aracuya.com)`,
    `Guest: ${d.guestName}`,
    ...(d.guestEmail ? [`Email: ${d.guestEmail}`] : []),
    `Phone: ${d.guestPhone}`,
    `Guests: ${d.guests}`,
    `Rooms: ${d.roomsLabel}`,
    `Total: GH₵${d.totalGhs.toLocaleString("en-US")}`,
    `Payment: ${d.provider === "stripe" ? "card (Stripe)" : "MoMo or Ghana card (Paystack)"}`,
    ...(d.referral ? [`Referral: ${d.referral}`] : []),
    ...(utmSourceLabel(d.meta ?? {}) ? [`Source: ${utmSourceLabel(d.meta ?? {})}`] : []),
    // Price test (docs/price-test.md): the calendar's search and screen show the description, not the event's properties.
    ...(/\.p\d+$/.test(d.meta?.utm_term ?? "") ? [`Price test: ${d.meta!.utm_term}`] : []),
    ...extra,
  ].join("\n");
}

async function insertEvent(
  event: calendar_v3.Schema$Event,
  testPayment: boolean
): Promise<calendar_v3.Schema$Event> {
  if (!writesToGoogle(testPayment)) {
    const stored = { ...event, id: event.id ?? randomUUID().replace(/-/g, ""), etag: randomUUID(), created: new Date().toISOString() };
    // Like Google: an id can be used once.
    if (memoryEvents.has(stored.id)) throw Object.assign(new Error("duplicate event id"), { code: 409 });
    memoryEvents.set(stored.id, stored);
    return stored;
  }
  const { calendar, calendarId } = getClient();
  const res = await calendar.events.insert({ calendarId, requestBody: event });
  return res.data;
}

// Reads/updates go to wherever the event was created: memory first, then Google.

export async function getEvent(eventId: string): Promise<calendar_v3.Schema$Event | null> {
  const event = await getEventOrDeleted(eventId);
  return event?.status === "cancelled" ? null : event;
}

/** getEvent, but a deleted event comes back too, with status "cancelled" and `updated` = when it was deleted. */
export async function getEventOrDeleted(eventId: string): Promise<calendar_v3.Schema$Event | null> {
  const inMemory = memoryEvents.get(eventId) ?? memoryDeleted.get(eventId);
  if (inMemory) return inMemory;
  if (isMockCalendar() || !/^[a-v0-9]{5,1024}$/.test(eventId)) return null;
  const { calendar, calendarId } = getClient();
  try {
    const res = await calendar.events.get({ calendarId, eventId });
    return res.data;
  } catch (err) {
    if ((err as { code?: number }).code === 404 || (err as { code?: number }).code === 410) {
      return null;
    }
    throw err;
  }
}

/** The calendar event of a site booking, by its ref. A paid one wins over a hold with the same ref. */
export async function findBooking(bookingId: string): Promise<calendar_v3.Schema$Event | null> {
  let events = [...memoryEvents.values()].filter((e) => e.extendedProperties?.private?.bookingId === bookingId);
  if (!events.length && !isMockCalendar()) {
    const { calendar, calendarId } = getClient();
    const res = await calendar.events.list({
      calendarId,
      privateExtendedProperty: ["source=aracuya-site", `bookingId=${bookingId}`],
    });
    events = res.data.items ?? [];
  }
  return events.find((e) => e.extendedProperties?.private?.status === "confirmed") ?? events[0] ?? null;
}

/** The in-memory event, also a deleted one. Like Google, throws { code: 412 } when it was changed or deleted since `etag` was read. */
function memoryEvent(eventId: string, etag?: string | null): calendar_v3.Schema$Event | undefined {
  const current = memoryEvents.get(eventId) ?? memoryDeleted.get(eventId);
  if (etag && current && current.etag !== etag) {
    throw Object.assign(new Error("Precondition Failed"), { code: 412 });
  }
  return current;
}

const ifMatch = (etag?: string | null) => (etag ? { headers: { "If-Match": etag } } : {});

/**
 * `etag`: only when the event is still the version that was read; otherwise throws { code: 412 }.
 * Status "confirmed" brings a deleted event back. Returns the new version.
 */
async function patchEvent(
  eventId: string,
  patch: calendar_v3.Schema$Event,
  etag?: string | null
): Promise<calendar_v3.Schema$Event> {
  const current = memoryEvent(eventId, etag);
  if (current) {
    const next = { ...current, ...patch, etag: randomUUID() };
    (next.status === "cancelled" ? memoryDeleted : memoryEvents).set(eventId, next);
    return next;
  }
  const { calendar, calendarId } = getClient();
  return (await calendar.events.patch({ calendarId, eventId, requestBody: patch }, ifMatch(etag))).data;
}

/** `etag`: as for patchEvent. */
async function deleteEvent(eventId: string, etag?: string | null): Promise<void> {
  const inMemory = memoryEvent(eventId, etag);
  if (inMemory) {
    memoryDeleted.set(eventId, { ...inMemory, status: "cancelled", etag: randomUUID(), updated: new Date().toISOString() });
    memoryEvents.delete(eventId);
    return;
  }
  const { calendar, calendarId } = getClient();
  try {
    await calendar.events.delete({ calendarId, eventId }, ifMatch(etag));
  } catch (err) {
    const code = (err as { code?: number }).code;
    if (code !== 404 && code !== 410) throw err;
  }
}

const WRITE_TRIES = 4;

/** Delete the event only if `may` holds for the very version that is deleted: a payment confirmed in between wins. */
async function deleteEventIf(eventId: string, may: (event: calendar_v3.Schema$Event) => boolean): Promise<void> {
  for (let tries = 1; ; tries++) {
    const event = await getEvent(eventId);
    if (!event || !may(event)) return;
    try {
      return await deleteEvent(eventId, event.etag);
    } catch (err) {
      // 412: changed since we read it. Look again.
      if ((err as { code?: number }).code !== 412 || tries >= WRITE_TRIES) throw err;
    }
  }
}

/**
 * Block the dates while the guest pays. Inserts a hold, then re-checks
 * availability counting only events that existed before it; if two guests
 * raced for the same night, the later hold is removed and SoldOutError thrown.
 * `id`: a fixed event id. An id works once, also after a delete: a second insert throws { code: 409 }.
 */
export async function createHold(
  d: BookingDetails,
  holdMinutes: number,
  testPayment: boolean,
  id?: string
): Promise<string> {
  const expiresAt = new Date(Date.now() + holdMinutes * 60_000).toISOString();
  const props: BookingProps = {
    source: "aracuya-site",
    bookingId: d.bookingId,
    rooms: String(d.rooms),
    status: "hold",
    expiresAt,
    provider: d.provider,
    checkIn: d.checkIn,
    checkOut: d.checkOut,
    totalGhs: String(d.totalGhs),
    guestName: d.guestName.slice(0, 200),
    guestEmail: d.guestEmail.slice(0, 200),
    guestPhone: d.guestPhone.slice(0, 50),
    guests: String(d.guests),
    roomsLabel: d.roomsLabel,
    ...(d.referral ? { referral: d.referral.slice(0, 60) } : {}),
    ...d.meta,
  };

  const hold = await insertEvent({
    ...(id ? { id } : {}),
    summary: `HOLD · ${d.roomsLabel} · ${d.guestName} (awaiting payment)`,
    description: bookingDescription(d, [`Hold expires: ${expiresAt}`]),
    start: { date: d.checkIn },
    end: { date: d.checkOut },
    transparency: "opaque",
    colorId: "5", // yellow: pending
    extendedProperties: { private: props },
  }, testPayment);
  const holdId = hold.id!;
  const holdCreated = hold.created ?? new Date().toISOString();

  // Ignore our own hold and any hold placed after ours.
  const isLaterOrSelf = (e: calendar_v3.Schema$Event) => {
    if (e.id === holdId) return true;
    if (e.extendedProperties?.private?.status !== "hold") return false;
    const created = e.created ?? "";
    return created > holdCreated || (created === holdCreated && (e.id ?? "") > holdId);
  };

  try {
    const blocks = await listBlocks(d.checkIn, d.checkOut, isLaterOrSelf, true);
    const free = nightlyFreeRooms(blocks, d.checkIn, d.checkOut, TOTAL_ROOMS);
    if (!rangeFits(free, d.checkIn, d.checkOut, d.rooms)) {
      await deleteEvent(holdId);
      throw new SoldOutError();
    }
  } catch (err) {
    if (!(err instanceof SoldOutError)) await deleteEvent(holdId).catch(() => {});
    throw err;
  }
  return holdId;
}

/** `payPage`: how /pay finds the payment page again. Paystack's address, or the Stripe session (its address is too long to keep). */
export async function attachPaymentRef(eventId: string, paymentRef: string, payPage: string): Promise<void> {
  const event = await getEvent(eventId);
  if (!event) return;
  await patchEvent(eventId, {
    extendedProperties: { private: { ...event.extendedProperties?.private, paymentRef, payPage } },
  });
}

/**
 * Turn a hold into a confirmed booking. Idempotent: returns `false` if the
 * event was already confirmed (so callers only send emails once), also when
 * two calls run at the same moment.
 * Throws if the hold no longer exists.
 * `onlyEtag`: only this version may be confirmed; any other unconfirmed one throws { code: 412 }.
 */
export async function confirmBooking(
  eventId: string,
  payment: { paymentRef: string; paidLabel: string },
  onlyEtag?: string | null
): Promise<{ newlyConfirmed: boolean; props: BookingProps }> {
  for (let tries = 1; ; tries++) {
    const event = await getEvent(eventId);
    if (onlyEtag && event?.etag !== onlyEtag && event?.extendedProperties?.private?.status !== "confirmed") {
      throw Object.assign(new Error(`Booking event ${eventId} changed`), { code: 412 });
    }
    if (!event) throw new Error(`Booking event ${eventId} not found`);
    const props = { ...(event.extendedProperties?.private ?? {}) } as BookingProps;
    if (props.status === "confirmed") return { newlyConfirmed: false, props };

    const next: BookingProps = {
      ...props,
      status: "confirmed",
      expiresAt: "",
      paymentRef: payment.paymentRef,
      paid: payment.paidLabel,
    };
    const patch = {
      summary: `Aracuya · ${props.roomsLabel} · ${props.guestName} (paid ${payment.paidLabel})`,
      description: (event.description ?? "")
        .split("\n")
        .filter((line) => !line.startsWith("Hold expires:"))
        .concat(`Paid: ${payment.paidLabel} (${payment.paymentRef})`)
        .join("\n"),
      colorId: "10", // green: paid
      extendedProperties: { private: next },
    };
    try {
      await patchEvent(eventId, patch, event.etag);
      return { newlyConfirmed: true, props: next };
    } catch (err) {
      // 412: someone changed the event since we read it (the other caller, or an edit by hand). Look again.
      if ((err as { code?: number }).code !== 412 || tries >= WRITE_TRIES) throw err;
    }
  }
}

/** When the guest's hold ends (ms, NaN when unknown). confirmExpiredHold moves expiresAt and keeps the real end in ranOutAt. */
export const holdEnd = (p: BookingProps) => Date.parse(p.ranOutAt || p.expiresAt);

const RETAKE_MS = 5 * 60_000; // well past the 60 s a function may run; if it dies halfway the dates free themselves

/**
 * confirmBooking for a paid hold that ran out, whether it is still on the calendar or was swept.
 * Takes the dates again first and then checks them against every other event, newer holds too:
 * of two guests racing for a night, at least one sees the other.
 * Returns null, with the event as it was, when a night is taken or Google won't bring the event back.
 * Throws when a calendar or feed can't be read.
 */
export async function confirmExpiredHold(
  eventId: string,
  payment: { paymentRef: string; paidLabel: string }
): Promise<{ newlyConfirmed: boolean; props: BookingProps } | null> {
  for (let tries = 1; ; tries++) {
    const event = await getEventOrDeleted(eventId);
    const props = event?.extendedProperties?.private;
    if (!event || !props) return null;
    const deleted = event.status === "cancelled";
    if (props.status === "confirmed") return deleted ? null : { newlyConfirmed: false, props };

    try {
      let hold = event;
      // The webhook and the confirmation page at once: the second shares the first one's hold (same etag), so only one can confirm or undo it.
      const shared = !deleted && props.ranOutAt && Date.parse(props.expiresAt) > Date.now() + RETAKE_MS / 2;
      if (!shared) {
        const taken = {
          ...props,
          ranOutAt: props.ranOutAt || props.expiresAt,
          expiresAt: new Date(Date.now() + RETAKE_MS).toISOString(),
        };
        try {
          hold = await patchEvent(eventId, { status: "confirmed", extendedProperties: { private: taken } }, event.etag);
        } catch (err) {
          // Restoring a deleted event isn't promised by Google's docs: refused for good means the owner's alert, not endless retries.
          if (deleted && [400, 404, 410].includes((err as { code?: number }).code ?? 0)) return null;
          throw err;
        }
        if (hold.status === "cancelled") return null;
      }

      const undo = async () => {
        if (deleted) return deleteEvent(eventId, hold.etag);
        const p = hold.extendedProperties!.private!;
        await patchEvent(eventId, { extendedProperties: { private: { ...p, expiresAt: p.ranOutAt } } }, hold.etag);
      };
      let fits: boolean;
      try {
        const blocks = await listBlocks(props.checkIn, props.checkOut, (e) => e.id === eventId, true);
        const free = nightlyFreeRooms(blocks, props.checkIn, props.checkOut, TOTAL_ROOMS);
        fits = rangeFits(free, props.checkIn, props.checkOut, Number(props.rooms));
      } catch (err) {
        await undo().catch(() => {});
        throw err;
      }
      if (!fits) {
        await undo();
        return null;
      }
      return await confirmBooking(eventId, payment, hold.etag);
    } catch (err) {
      // 412: the other caller confirmed it or gave it back. Look again, from the start.
      // Google answers two writes at the same instant with 403 "Rate Limit Exceeded" instead: the same, after a moment.
      const { code, message } = err as { code?: number; message?: string };
      const busy = code === 429 || (code === 403 && /rate limit/i.test(message ?? ""));
      if ((code !== 412 && !busy) || tries >= WRITE_TRIES) throw err;
      if (busy) await new Promise((r) => setTimeout(r, 400 * tries));
    }
  }
}

/** Unpaid holds the WhatsApp bot made for this phone (E.164) that have not run out. */
export async function openBotHolds(phone: string): Promise<calendar_v3.Schema$Event[]> {
  const isOpen = (e: calendar_v3.Schema$Event) => {
    const p = e.extendedProperties?.private;
    return p?.status === "hold" && p.botPhone === phone && !isExpiredHold(e, Date.now());
  };
  const events = [...memoryEvents.values()];
  if (!isMockCalendar()) {
    const { calendar, calendarId } = getClient();
    const res = await calendar.events.list({
      calendarId,
      privateExtendedProperty: ["source=aracuya-site", "status=hold", `botPhone=${phone}`],
    });
    events.push(...(res.data.items ?? []));
  }
  return events.filter(isOpen);
}

/** Remove an unpaid hold. Never touches confirmed bookings. */
export async function releaseHold(eventId: string): Promise<void> {
  await deleteEventIf(eventId, (event) => event.extendedProperties?.private?.status === "hold");
}

// ---------------------------------------------------------------------------
// Bookings entered by hand: the manager's /booked page and Abeiku's Booked button.

/** The booking ref was used before and that booking was undone. */
export class BookingUndoneError extends Error {
  constructor() {
    super("This booking was undone. Enter it again as a new booking.");
  }
}

/** The same ref always lands on the same calendar event, so a repeat can never make a second one. */
const bookedEventId = (ref: string) => createHash("sha256").update(`booked:${ref}`).digest("hex");

/**
 * Close the nights for a booking that is already paid. `created` is false when
 * this ref was entered before (the first booking's props come back).
 * Throws SoldOutError when a night is taken.
 */
export async function createBooked(
  p: BookingProps,
  description: string
): Promise<{ created: boolean; props: BookingProps }> {
  const id = bookedEventId(p.bookingId);
  const first = await getEvent(id);
  if (first) return { created: false, props: first.extendedProperties?.private ?? {} };

  // Checked before the insert too: a deleted event's id can't be used again.
  const taken = await listBlocks(p.checkIn, p.checkOut, undefined, true);
  if (!rangeFits(nightlyFreeRooms(taken, p.checkIn, p.checkOut, TOTAL_ROOMS), p.checkIn, p.checkOut, 1)) {
    throw new SoldOutError();
  }

  let event: calendar_v3.Schema$Event;
  try {
    event = await insertEvent({
      id,
      summary: `Aracuya · ${p.roomsLabel} · ${p.guestName} (paid ${p.paid})`,
      description,
      start: { date: p.checkIn },
      end: { date: p.checkOut },
      transparency: "opaque",
      colorId: "10", // green: paid
      extendedProperties: { private: p },
    }, false);
  } catch (err) {
    if ((err as { code?: number }).code !== 409) throw err;
    // The same ref twice at the same moment, or a ref that was undone.
    const winner = await getEvent(id);
    if (!winner) throw new BookingUndoneError();
    return { created: false, props: winner.extendedProperties?.private ?? {} };
  }

  // Two bookings racing for a night: the one entered first stays (same rule as createHold).
  const created = event.created ?? new Date().toISOString();
  const isLaterOrSelf = (e: calendar_v3.Schema$Event) => {
    if (e.id === id) return true;
    if (e.extendedProperties?.private?.source !== "aracuya-site") return false;
    return (e.created ?? "") > created || (e.created === created && (e.id ?? "") > id);
  };
  try {
    const blocks = await listBlocks(p.checkIn, p.checkOut, isLaterOrSelf, true);
    if (!rangeFits(nightlyFreeRooms(blocks, p.checkIn, p.checkOut, TOTAL_ROOMS), p.checkIn, p.checkOut, 1)) {
      throw new SoldOutError();
    }
  } catch (err) {
    await deleteEvent(id).catch(() => {});
    throw err;
  }
  return { created: true, props: p };
}

/** Keep more on a hand-entered booking (what Meta answered). */
export async function noteBooked(p: BookingProps): Promise<void> {
  await patchEvent(bookedEventId(p.bookingId), { extendedProperties: { private: p } });
}

/** Free the dates of a hand-entered booking, within `minutes` of entering it. False when it is too late or not there. */
export async function undoBooked(ref: string, minutes: number): Promise<boolean> {
  const id = bookedEventId(ref);
  const props = (await getEvent(id))?.extendedProperties?.private;
  if (props?.provider !== "manual") return false;
  if (Date.now() - new Date(props.enteredAt).getTime() > minutes * 60_000) return false;
  await deleteEvent(id);
  return true;
}
