import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nightlyFreeRooms } from "./availability";

const list = vi.fn();
const del = vi.fn();
const get = vi.fn();
const patch = vi.fn();
const insert = vi.fn();
vi.mock("googleapis", () => ({
  google: {
    auth: { JWT: class {} },
    calendar: () => ({ events: { list, delete: del, get, patch, insert } }),
  },
}));
// What a confirmed booking or an alert sends (used by the late payment tests).
const sent = vi.hoisted(() => ({
  emails: vi.fn(async (..._a: unknown[]) => {}), alert: vi.fn(async (..._a: unknown[]) => {}),
  ghl: vi.fn(async (..._a: unknown[]) => {}), report: vi.fn(async (..._a: unknown[]) => {}), meta: vi.fn(async (..._a: unknown[]) => {}),
}));
vi.mock("./email", () => ({ sendBookingEmails: sent.emails, sendOwnerAlert: sent.alert }));
vi.mock("./ghl-booking", () => ({ ghlBookingConfirmed: sent.ghl }));
vi.mock("./referral-report", () => ({ reportPaystackReferralBooking: sent.report, reportReferralBooking: vi.fn() }));
vi.mock("@/lib/meta/capi", () => ({ sendMetaPurchase: sent.meta }));

const NOW = Date.parse("2026-12-17T12:00:00Z");
const holdEvent = (id: string, expiresAt: string) => ({
  id,
  extendedProperties: { private: { source: "aracuya-site", status: "hold", expiresAt } },
});

describe("sweepExpiredHolds", () => {
  beforeEach(() => {
    vi.resetModules();
    list.mockReset();
    del.mockReset().mockResolvedValue({});
    get.mockReset();
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = "sa@example.com";
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = "key";
    process.env.GOOGLE_BOOKING_CALENDAR_ID = "cal";
    delete process.env.BOOKING_CALENDAR_MOCK;
  });

  it("deletes only expired site holds, at most every 5 minutes", async () => {
    list.mockResolvedValue({
      data: {
        items: [
          holdEvent("stale", "2026-12-17T11:00:00Z"),
          holdEvent("live", "2026-12-17T12:20:00Z"),
          { id: "paid", extendedProperties: { private: { source: "aracuya-site", status: "confirmed" } } },
        ],
      },
    });
    get.mockResolvedValue({ data: holdEvent("stale", "2026-12-17T11:00:00Z") });
    const { sweepExpiredHolds } = await import("./calendar");

    await sweepExpiredHolds(NOW);
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ privateExtendedProperty: ["source=aracuya-site", "status=hold"] })
    );
    expect(del.mock.calls.map(([a]) => a.eventId)).toEqual(["stale"]);

    await sweepExpiredHolds(NOW + 60_000); // throttled
    expect(list).toHaveBeenCalledTimes(1);
    await sweepExpiredHolds(NOW + 5 * 60_000);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("reads each hold again and keeps one that was paid, extended, removed or unreadable since the list", async () => {
    const old = "2026-12-17T11:00:00Z";
    const now: Record<string, object> = {
      paid1: { id: "paid1", extendedProperties: { private: { source: "aracuya-site", status: "confirmed", expiresAt: "" } } },
      later1: holdEvent("later1", "2026-12-17T12:20:00Z"),
      gone1: { ...holdEvent("gone1", old), status: "cancelled" },
      stale1: holdEvent("stale1", old),
    };
    list.mockResolvedValue({ data: { items: ["fails1", ...Object.keys(now)].map((id) => holdEvent(id, old)) } });
    get.mockImplementation(async ({ eventId }) => {
      if (eventId === "fails1") throw new Error("calendar down");
      return { data: now[eventId] };
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { sweepExpiredHolds } = await import("./calendar");

    await sweepExpiredHolds(NOW);
    expect(del.mock.calls.map(([a]) => a.eventId)).toEqual(["stale1"]);
    expect(error).toHaveBeenCalledTimes(1);

    // The next sweep gets the one that could not be read.
    get.mockResolvedValue({ data: holdEvent("fails1", old) });
    list.mockResolvedValue({ data: { items: [holdEvent("fails1", old)] } });
    await sweepExpiredHolds(NOW, true);
    expect(del.mock.calls.map(([a]) => a.eventId)).toEqual(["stale1", "fails1"]);
    error.mockRestore();
  });
});

describe("createHold: one party a night", () => {
  it("refuses a second party's 1 Room hold on a night that already has one", async () => {
    vi.resetModules();
    process.env.BOOKING_CALENDAR_MOCK = "1"; // in-memory calendar
    const { createHold, getFreeRooms, SoldOutError } = await import("./calendar");
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const party = (bookingId: string, checkIn: string, checkOut: string) => ({
      bookingId,
      rooms: 1,
      roomsLabel: "1 Room",
      checkIn,
      checkOut,
      guestName: "Test Guest",
      guestEmail: "guest@example.com",
      guestPhone: "+233 24 123 4567",
      guests: 2,
      totalGhs: 700,
      provider: "stripe" as const,
    });

    await createHold(party("A", day(60), day(62)), 15, true);
    expect(await getFreeRooms(day(60), day(63))).toEqual({ [day(60)]: 0, [day(61)]: 0, [day(62)]: 3 });
    await expect(createHold(party("B", day(61), day(63)), 15, true)).rejects.toBeInstanceOf(SoldOutError);
    expect((await getFreeRooms(day(62), day(63)))[day(62)]).toBe(3); // B's hold was removed
  });
});

// How /pay/<ref> finds the booking on the real calendar.
describe("findBooking", () => {
  beforeEach(() => {
    list.mockReset();
    delete process.env.BOOKING_CALENDAR_MOCK; // set by the test above
  });
  const hold = { id: "h", extendedProperties: { private: { status: "hold" } } };
  const paid = { id: "p", extendedProperties: { private: { status: "confirmed" } } };

  it("asks Google for this site's event with that ref; a paid one wins", async () => {
    list.mockResolvedValueOnce({ data: { items: [hold, paid] } }).mockResolvedValueOnce({ data: {} });
    const { findBooking } = await import("./calendar");
    expect((await findBooking("ARC-1A2B3C4D"))?.id).toBe("p");
    expect(list.mock.calls[0][0].privateExtendedProperty).toEqual(["source=aracuya-site", "bookingId=ARC-1A2B3C4D"]);
    expect(await findBooking("ARC-00000000")).toBeNull();
  });
});

describe("bot holds on Google", () => {
  beforeEach(() => {
    vi.resetModules();
    list.mockReset();
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = "sa@example.com";
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = "key";
    process.env.GOOGLE_BOOKING_CALENDAR_ID = "cal";
    delete process.env.BOOKING_CALENDAR_MOCK;
  });

  it("a deleted event is null for getEvent and readable for getEventOrDeleted", async () => {
    get.mockResolvedValue({ data: { id: "abcde", status: "cancelled" } });
    const { getEvent, getEventOrDeleted } = await import("./calendar");
    expect(await getEvent("abcde")).toBeNull();
    expect(await getEventOrDeleted("abcde")).toMatchObject({ status: "cancelled" });
    get.mockRejectedValue(Object.assign(new Error("gone"), { code: 404 }));
    expect(await getEventOrDeleted("abcde")).toBeNull();
  });

  it("openBotHolds asks for this phone's holds and leaves out the ones that ran out", async () => {
    const mine = (id: string, minutes: number) => ({
      id,
      extendedProperties: { private: { status: "hold", botPhone: "+233241234567", expiresAt: new Date(Date.now() + minutes * 60_000).toISOString() } },
    });
    list.mockResolvedValue({ data: { items: [mine("live", 5), mine("old", -5)] } });
    const { openBotHolds } = await import("./calendar");
    expect((await openBotHolds("+233241234567")).map((e) => e.id)).toEqual(["live"]);
    expect(list.mock.calls[0][0].privateExtendedProperty).toEqual(["source=aracuya-site", "status=hold", "botPhone=+233241234567"]);
  });
});

// The webhook and the confirmation page both confirm, often at the same moment.
describe("confirmBooking: confirmed once", () => {
  const ID = "abcde12345";
  const PAID = { paymentRef: "pi_1", paidLabel: "$60" };
  const googleError = (code: number) => Object.assign(new Error(`Google ${code}`), { code });
  /** One event, kept the way Google keeps it: every change gives a new etag, and If-Match is enforced. */
  let event: { id: string; etag: string; status?: string; description?: string; extendedProperties: { private: Record<string, string> } };
  let version = 0;
  const change = (over: object) => {
    event = { ...event, ...over, etag: `"${++version}"` };
  };

  beforeEach(() => {
    vi.resetModules();
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = "sa@example.com";
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = "key";
    process.env.GOOGLE_BOOKING_CALENDAR_ID = "cal";
    delete process.env.BOOKING_CALENDAR_MOCK;
    event = { id: ID, etag: '"0"', description: "Hold expires: soon", extendedProperties: { private: { status: "hold", bookingId: "ARC-1A2B3C4D" } } };
    get.mockReset().mockImplementation(async () => ({ data: event }));
    patch.mockReset().mockImplementation(async ({ requestBody }, options) => {
      const ifMatch = options?.headers?.["If-Match"];
      if (ifMatch && ifMatch !== event.etag) throw googleError(412);
      change(requestBody);
      return { data: event };
    });
  });

  it("two calls at once: exactly one is newly confirmed", async () => {
    const { confirmBooking } = await import("./calendar");
    const results = await Promise.all([confirmBooking(ID, PAID), confirmBooking(ID, PAID)]);
    expect(results.map((r) => r.newlyConfirmed).sort()).toEqual([false, true]);
    expect(event.extendedProperties.private).toMatchObject({ status: "confirmed", paymentRef: "pi_1" });
    expect(event.description).toBe("Paid: $60 (pi_1)");
  });

  it("an unrelated change in between (attachPaymentRef): still confirms, and keeps that change", async () => {
    const { attachPaymentRef, confirmBooking } = await import("./calendar");
    get.mockImplementationOnce(async () => {
      const read = event;
      await attachPaymentRef(ID, "cs_1", "cs_1");
      return { data: read };
    });
    expect((await confirmBooking(ID, PAID)).newlyConfirmed).toBe(true);
    expect(event.extendedProperties.private).toMatchObject({ status: "confirmed", payPage: "cs_1", paymentRef: "pi_1" });
  });

  it("deleted in between: the same error as a hold that is gone", async () => {
    const { confirmBooking } = await import("./calendar");
    get.mockImplementationOnce(async () => {
      const read = event;
      change({ status: "cancelled" });
      return { data: read };
    });
    await expect(confirmBooking(ID, PAID)).rejects.toThrow(`Booking event ${ID} not found`);
    expect(event.status).toBe("cancelled");
  });

  it("changed every time: gives up after 4 tries", async () => {
    const { confirmBooking } = await import("./calendar");
    patch.mockRejectedValue(googleError(412));
    await expect(confirmBooking(ID, PAID)).rejects.toMatchObject({ code: 412 });
    expect(patch).toHaveBeenCalledTimes(4);
  });

  it("any other Google error throws at once", async () => {
    const { confirmBooking } = await import("./calendar");
    patch.mockRejectedValue(googleError(503));
    await expect(confirmBooking(ID, PAID)).rejects.toMatchObject({ code: 503 });
    expect(patch).toHaveBeenCalledTimes(1);
  });

  describe("in-memory calendar", () => {
    const held = async () => {
      process.env.BOOKING_CALENDAR_MOCK = "1";
      const calendar = await import("./calendar");
      const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
      const id = await calendar.createHold({
        bookingId: "ARC-MEM", rooms: 1, roomsLabel: "1 Room", checkIn: day(90), checkOut: day(91), guestName: "Test Guest",
        guestEmail: "guest@example.com", guestPhone: "+233 24 123 4567", guests: 2, totalGhs: 700, provider: "stripe",
      }, 15, true);
      return { calendar, id };
    };
    const clear = () => (globalThis as unknown as { __aracuyaMemoryEvents: Map<string, unknown> }).__aracuyaMemoryEvents.clear();
    beforeEach(clear);

    it("two calls at once: exactly one is newly confirmed", async () => {
      const { calendar, id } = await held();
      const results = await Promise.all([calendar.confirmBooking(id, PAID), calendar.confirmBooking(id, PAID)]);
      expect(results.map((r) => r.newlyConfirmed).sort()).toEqual([false, true]);
    });

    it("changed in between: still confirms; deleted in between: gone", async () => {
      const { calendar, id } = await held();
      const [, confirmed] = await Promise.all([calendar.attachPaymentRef(id, "cs_1", "cs_1"), calendar.confirmBooking(id, PAID)]);
      expect(confirmed).toMatchObject({ newlyConfirmed: true, props: { payPage: "cs_1", paymentRef: "pi_1" } });

      clear();
      const second = await held();
      const [, gone] = await Promise.allSettled([
        second.calendar.releaseHold(second.id),
        second.calendar.confirmBooking(second.id, PAID),
      ]);
      expect(gone).toMatchObject({ status: "rejected", reason: { message: `Booking event ${second.id} not found` } });
    });
  });
});

// A payment confirmed between the read and the delete must win.
describe("deleting a hold while its payment is confirmed", () => {
  const ID = "abcde12345";
  const PAID = { paymentRef: "pi_1", paidLabel: "$60" };
  const OLD = "2026-12-17T11:00:00Z";
  const googleError = (code: number) => Object.assign(new Error(`Google ${code}`), { code });
  let event: { id: string; etag: string; status?: string; extendedProperties: { private: Record<string, string> } };
  let version = 0;
  const change = (props: Record<string, string>) => {
    event = { ...event, etag: `"${++version}"`, extendedProperties: { private: { ...event.extendedProperties.private, ...props } } };
  };
  /** The next read gives the event as it was just before this change. */
  const changeAfterRead = (props: Record<string, string>) =>
    get.mockImplementationOnce(async () => {
      const read = event;
      change(props);
      return { data: read };
    });

  beforeEach(() => {
    vi.resetModules();
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = "sa@example.com";
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = "key";
    process.env.GOOGLE_BOOKING_CALENDAR_ID = "cal";
    delete process.env.BOOKING_CALENDAR_MOCK;
    event = { ...holdEvent(ID, OLD), etag: '"0"' };
    list.mockReset().mockImplementation(async () => ({ data: { items: [event] } }));
    get.mockReset().mockImplementation(async () => ({ data: event }));
    del.mockReset().mockImplementation(async (_params, options) => {
      const ifMatch = options?.headers?.["If-Match"];
      if (ifMatch && ifMatch !== event.etag) throw googleError(412);
      event = { ...event, status: "cancelled" };
    });
  });

  const release = async () => (await import("./calendar")).releaseHold(ID);
  const sweep = async () => (await import("./calendar")).sweepExpiredHolds(NOW, true);

  it.each([["releaseHold", release], ["the sweep", sweep]])("%s: paid in between, so it stays", async (_name, run) => {
    changeAfterRead({ status: "confirmed", expiresAt: "" });
    await run();
    expect(event.status).toBeUndefined();
    expect(event.extendedProperties.private.status).toBe("confirmed");
  });

  it.each([["releaseHold", release], ["the sweep", sweep]])("%s: still an unpaid hold after another change, so it goes", async (_name, run) => {
    changeAfterRead({ payPage: "cs_1" });
    await run();
    expect(event.status).toBe("cancelled");
    expect(del).toHaveBeenCalledTimes(2);
  });

  it("the sweep: extended in between, so it stays", async () => {
    changeAfterRead({ expiresAt: "2026-12-17T12:20:00Z" });
    await sweep();
    expect(event.status).toBeUndefined();
  });

  it("changed every time: gives up after 4 tries; already gone (404, 410) is fine", async () => {
    del.mockRejectedValue(googleError(412));
    await expect(release()).rejects.toMatchObject({ code: 412 });
    expect(del).toHaveBeenCalledTimes(4);
    for (const code of [404, 410]) {
      del.mockRejectedValue(googleError(code));
      await expect(release()).resolves.toBeUndefined();
    }
  });

  it("in-memory calendar: a booking confirmed at the same moment stays, a second release is harmless", async () => {
    process.env.BOOKING_CALENDAR_MOCK = "1";
    (globalThis as unknown as { __aracuyaMemoryEvents: Map<string, unknown> }).__aracuyaMemoryEvents.clear();
    const calendar = await import("./calendar");
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const hold = (n: number) =>
      calendar.createHold({
        bookingId: `ARC-${n}`, rooms: 1, roomsLabel: "1 Room", checkIn: day(n), checkOut: day(n + 1), guestName: "Test Guest",
        guestEmail: "", guestPhone: "+233 24 123 4567", guests: 2, totalGhs: 700, provider: "stripe",
      }, 15, true);

    const paid = await hold(95);
    await Promise.all([calendar.confirmBooking(paid, PAID), calendar.releaseHold(paid)]);
    expect((await calendar.getEvent(paid))?.extendedProperties?.private?.status).toBe("confirmed");

    const unpaid = await hold(97);
    await Promise.all([calendar.releaseHold(unpaid), calendar.releaseHold(unpaid)]);
    expect(await calendar.getEvent(unpaid)).toBeNull();
  });
});

// The real confirm.ts on the real calendar.ts; only Google, the feed and the notices are stand-ins.
describe("a Mobile Money payment after the hold ran out", () => {
  const MIN = 60_000;
  const ago = (minutes: number) => new Date(Date.now() - minutes * MIN).toISOString();
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const googleError = (code: number) => Object.assign(new Error(`Google ${code}`), { code });
  type Event = {
    id: string; etag: string; status: string; created: string; updated: string; summary?: string;
    start: { date: string }; end: { date: string }; extendedProperties?: { private: Record<string, string> };
  };
  /** Kept the way Google keeps it: new etag per change, If-Match enforced, deleted events stay readable, private properties merge. */
  const events = new Map<string, Event>();
  let version = 0;
  /** How many turns each Google call waits: changes which call comes first. */
  let turns = () => 0;
  const wait = async () => {
    for (let n = turns(); n > 0; n--) await new Promise((r) => setImmediate(r));
  };
  const store = (e: Event, over: object) => {
    const next = { ...e, ...over, etag: `"${++version}"`, updated: new Date().toISOString() };
    events.set(e.id, next);
    return { data: next };
  };
  const found = (id: string, options?: { headers?: Record<string, string> }) => {
    const e = events.get(id);
    if (!e) throw googleError(404);
    const etag = options?.headers?.["If-Match"];
    if (etag && etag !== e.etag) throw googleError(412);
    return e;
  };

  /** A 2 Rooms hold whose 30 minutes ended `endedAgo` minutes ago. */
  const hold = (id: string, endedAgo: number, props: Record<string, string> = {}, over: Partial<Event> = {}) => {
    const p = {
      source: "aracuya-site", status: "hold", bookingId: `ARC-${id}`, rooms: "2", roomsLabel: "2 Rooms", totalGhs: "1400",
      provider: "paystack", checkIn: day(40), checkOut: day(42), guestName: "Test Guest", expiresAt: ago(endedAgo), ...props,
    };
    events.set(id, {
      id, etag: `"${++version}"`, status: "confirmed", created: ago(endedAgo + 30), updated: ago(endedAgo + 30),
      start: { date: p.checkIn }, end: { date: p.checkOut }, extendedProperties: { private: p }, ...over,
    });
  };
  const swept = (endedAgo: number) => ({ status: "cancelled", updated: ago(endedAgo - 2) });
  const block = (id: string, over: Partial<Event> = {}) =>
    events.set(id, { id, etag: "x", status: "confirmed", created: ago(1), updated: ago(1), summary: "Booked", start: { date: day(41) }, end: { date: day(43) }, ...over });

  const pay = async (id: string, paidAgo = 5, over: object = {}) => {
    const { finalizePaystackTransaction } = await import("./confirm");
    return finalizePaystackTransaction({
      id: 1, status: "success", reference: `ARC-${id}`, amount: 140000, currency: "GHS", channel: "mobile_money", paid_at: ago(paidAgo),
      metadata: { bookingId: `ARC-${id}`, eventId: id, checkIn: day(40), checkOut: day(42), roomsLabel: "2 Rooms", guestName: "Test Guest" }, ...over,
    });
  };
  const statusOf = (id: string) => events.get(id)!.extendedProperties!.private.status;
  const notices = () => [sent.emails, sent.ghl, sent.report, sent.meta].map((f) => f.mock.calls.length);
  const alerts = () => sent.alert.mock.calls.map((c) => (c[2] as { externalId: string }).externalId);
  const freeNights = async () => {
    const { listBlocks } = await import("./calendar");
    return nightlyFreeRooms(await listBlocks(day(40), day(42), undefined, true), day(40), day(42), 3);
  };
  const ALL_FREE = () => ({ [day(40)]: 3, [day(41)]: 3 });
  const feed = vi.fn();
  const ics = (...lines: string[]) => new Response(["BEGIN:VCALENDAR", ...lines, "END:VCALENDAR"].join("\r\n"));

  beforeEach(() => {
    vi.resetModules();
    events.clear();
    turns = () => 0;
    for (const f of Object.values(sent)) f.mockClear();
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = "sa@example.com";
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = "key";
    process.env.GOOGLE_BOOKING_CALENDAR_ID = "cal";
    process.env.BOOKING_CALENDAR_WRITES = "on";
    delete process.env.BOOKING_CALENDAR_MOCK;
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", feed);
    feed.mockReset().mockImplementation(async () => ics());
    get.mockReset().mockImplementation(async ({ eventId }) => (await wait(), { data: found(eventId) }));
    list.mockReset().mockImplementation(async ({ privateExtendedProperty: wanted }) => {
      await wait();
      if (wanted) return { data: { items: [] } }; // the sweep: not part of these tests
      return { data: { items: [...events.values()].filter((e) => e.status !== "cancelled") } };
    });
    insert.mockReset().mockImplementation(async ({ requestBody }) => {
      await wait();
      return store({ id: `new${++version}`, status: "confirmed", created: new Date().toISOString(), ...requestBody }, {});
    });
    patch.mockReset().mockImplementation(async ({ eventId, requestBody }, options) => {
      await wait();
      const e = found(eventId, options);
      const props = { ...e.extendedProperties?.private, ...requestBody.extendedProperties?.private };
      return store(e, { ...requestBody, extendedProperties: { private: props } });
    });
    del.mockReset().mockImplementation(async ({ eventId }, options) => {
      await wait();
      store(found(eventId, options), { status: "cancelled" });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete process.env.BLOCKING_ICAL_URLS;
    delete process.env.BOOKING_CALENDAR_WRITES;
  });

  const WHERE: [string, Partial<Event>, string][] = [
    ["the hold is still on the calendar", {}, "late-pay"],
    ["the sweep deleted the hold", swept(20), "no-hold"],
  ];
  describe.each(WHERE)("%s", (_name, over, alertKind) => {
    it("nights free: confirmed with the usual notices once, no alert; a repeat sends nothing more", async () => {
      hold("late1", 20, {}, over);
      expect(await pay("late1")).toMatchObject({ status: "confirmed", bookingId: "ARC-late1", paymentRef: "ARC-late1", expiresAt: "" });
      expect(events.get("late1")).toMatchObject({ status: "confirmed", colorId: "10", summary: expect.stringContaining("paid GH₵1,400 by mobile money") });
      expect(await freeNights()).toEqual({ [day(40)]: 0, [day(41)]: 0 });
      await pay("late1");
      expect(notices()).toEqual([1, 1, 1, 1]);
      expect(alerts()).toEqual([]);
    });

    it.each([
      ["a booking on the calendar", () => block("other1")],
      ["a newer unpaid hold", () => hold("newer1", -25, { checkIn: day(41), checkOut: day(43) })],
      ["an Airbnb booking, read fresh", () => {
        process.env.BLOCKING_ICAL_URLS = "https://ota.example/a.ics";
        const d = (n: number) => day(n).replaceAll("-", "");
        feed.mockImplementation(async () => ics("BEGIN:VEVENT", `DTSTART;VALUE=DATE:${d(41)}`, `DTEND;VALUE=DATE:${d(43)}`, "END:VEVENT"));
      }],
    ])("one night taken by %s: not confirmed, the same alert as before on every try, the hold as it was", async (_by, take) => {
      hold("late1", 20, {}, over);
      const before = events.get("late1")!;
      take();
      expect(await pay("late1")).toBeNull();
      expect(await pay("late1")).toBeNull(); // the webhook, then the page
      expect(alerts()).toEqual([`${alertKind}-ARC-late1`, `${alertKind}-ARC-late1`]);
      expect(notices()).toEqual([0, 0, 0, 0]);
      const after = events.get("late1")!;
      expect([after.status, statusOf("late1")]).toEqual([before.status, "hold"]);
      expect(after.extendedProperties!.private.expiresAt).toSatisfy((t: string) => after.status === "cancelled" || t === before.extendedProperties!.private.expiresAt);
    });

    it("the webhook and the page at once, in any order: one confirmation, one set of notices", async () => {
      for (let seed = 1; seed <= 40; seed++) {
        events.clear();
        for (const f of Object.values(sent)) f.mockClear();
        let n = seed;
        turns = () => (n = (n * 48271) % 2147483647) % 5;
        hold("late1", 20, {}, over);
        const both = await Promise.all([pay("late1"), pay("late1")]);
        expect(both.map((p) => p?.status), `seed ${seed}`).toEqual(["confirmed", "confirmed"]);
        expect(notices(), `seed ${seed}`).toEqual([1, 1, 1, 1]);
        expect(alerts()).toEqual([]);
      }
    });

    it("the same when Google refuses the second of two writes at one instant (403 Rate Limit Exceeded)", async () => {
      const write = patch.getMockImplementation()!;
      let writing = false;
      patch.mockImplementation(async (...args) => {
        if (writing) throw Object.assign(new Error("Rate Limit Exceeded"), { code: 403 });
        writing = true;
        await new Promise((r) => setTimeout(r, 20));
        return write(...args).finally(() => (writing = false));
      });
      hold("late1", 20, {}, over);
      const both = await Promise.all([pay("late1"), pay("late1")]);
      expect(both.map((p) => p?.status)).toEqual(["confirmed", "confirmed"]);
      expect(notices()).toEqual([1, 1, 1, 1]);
      expect(alerts()).toEqual([]);
    });

    it.each([
      ["the feed can't be read", () => {
        process.env.BLOCKING_ICAL_URLS = "https://ota.example/a.ics";
        feed.mockImplementation(async () => new Response("", { status: 404 }));
        return () => feed.mockImplementation(async () => ics());
      }],
      ["Google can't be read", () => {
        const works = list.getMockImplementation()!;
        list.mockRejectedValue(googleError(503));
        return () => list.mockImplementation(works);
      }],
    ])("%s: throws so Paystack retries, no alert, the dates free again; the retry confirms", async (_why, breakIt) => {
      hold("late1", 20, {}, over);
      const repair = breakIt();
      await expect(pay("late1")).rejects.toThrow();
      expect([...alerts(), ...notices()]).toEqual([0, 0, 0, 0]);
      repair();
      expect(await freeNights()).toEqual(ALL_FREE());
      expect(await pay("late1")).toMatchObject({ status: "confirmed" });
      expect(notices()).toEqual([1, 1, 1, 1]);
    });

    it.each([
      ["check-in day has passed", 20, 5, { checkIn: day(-1), checkOut: day(2) }],
      ["paid more than 24 hours after the hold ended", 25 * 60, 30, {}],
      ["the WhatsApp bot made the booking", 20, 5, { botPhone: "+233241234567" }],
    ])("%s: the alert, as before", async (_why, endedAgo, paidAgo, props) => {
      hold("late1", endedAgo, props, over);
      const before = events.get("late1");
      expect(await pay("late1", paidAgo)).toBeNull();
      expect(alerts()).toEqual([`${alertKind}-ARC-late1`]);
      expect(events.get("late1")).toBe(before);
    });
  });

  it("check-in today and paid 23 hours late: still confirmed", async () => {
    hold("late1", 24 * 60, { checkIn: day(0), checkOut: day(1) });
    expect(await pay("late1", 60)).toMatchObject({ status: "confirmed" });
  });

  it.each([
    ["removed before its time (cancelled, payment failed, by hand)", { status: "cancelled", updated: ago(25) }],
    ["deleted, Google doesn't say when", { status: "cancelled", updated: undefined as unknown as string }],
    ["deleted, Google gives only the id", { ...swept(20), extendedProperties: undefined }],
  ])("the hold was %s: the alert, as before", async (_why, over) => {
    hold("late1", 20, {}, over);
    const before = events.get("late1");
    expect(await pay("late1")).toBeNull();
    expect(alerts()).toEqual(["no-hold-ARC-late1"]);
    expect(events.get("late1")).toBe(before);
  });

  it.each([
    ["refuses to", () => patch.mockRejectedValue(googleError(404))],
    ["only pretends to", () => patch.mockImplementation(async ({ eventId }) => ({ data: found(eventId) }))],
  ])("Google %s bring the swept hold back: the alert, not endless retries", async (_how, mock) => {
    hold("late1", 20, {}, swept(20));
    mock();
    expect(await pay("late1")).toBeNull();
    expect(alerts()).toEqual(["no-hold-ARC-late1"]);
  });

  it("two late guests, or a late guest and a new one, at the same moment: never both, in any order", async () => {
    const { createHold } = await import("./calendar");
    const newGuest = () =>
      createHold({
        bookingId: "ARC-new", rooms: 1, roomsLabel: "1 Room", checkIn: day(41), checkOut: day(42), guestName: "New Guest",
        guestEmail: "", guestPhone: "+233 24 123 4567", guests: 2, totalGhs: 700, provider: "paystack",
      }, 30, true).then(() => true, () => false);
    const won = { late: 0, fresh: 0 };
    for (let seed = 1; seed <= 60; seed++) {
      let n = seed * 7919;
      turns = () => (n = (n * 48271) % 2147483647) % 6;
      events.clear();
      hold("late1", 50);
      hold("late2", 10, {}, swept(10));
      const late = await Promise.all([pay("late1"), pay("late2")]);
      expect(late.filter(Boolean).length, `late, seed ${seed}`).toBeLessThanOrEqual(1);

      events.clear();
      hold("late1", 20);
      const [paid, held] = await Promise.all([pay("late1"), newGuest()]);
      expect(!!paid && held, `new guest, seed ${seed}`).toBe(false);
      won.late += Number(!!paid);
      won.fresh += Number(held);
    }
    expect(won.late + won.fresh).toBeGreaterThan(0);
  });

  it("another caller gave the dates back after our check: our confirmation does not go through on the old check", async () => {
    hold("late1", 20);
    const write = patch.getMockImplementation()!;
    patch.mockImplementation(async (params, options) => {
      if (params.requestBody.extendedProperties.private.status === "confirmed" && !events.has("new1")) {
        // Just before our write: given back, and sold to someone else.
        store(events.get("late1")!, { extendedProperties: { private: { ...events.get("late1")!.extendedProperties!.private, expiresAt: ago(20) } } });
        block("new1");
      }
      return write(params, options);
    });
    expect(await pay("late1")).toBeNull();
    expect(statusOf("late1")).toBe("hold");
    expect(alerts()).toEqual(["late-pay-ARC-late1"]);
  });

  it("the run died after taking the dates again: the next one checks, it does not trust the new end time", async () => {
    hold("late1", 20, { ranOutAt: ago(20), expiresAt: ago(-4) });
    block("other1");
    expect(await pay("late1")).toBeNull();
    expect(alerts()).toEqual(["late-pay-ARC-late1"]);
  });

  describe("paid in time, but the webhook came after the hold ended", () => {
    it("nights free: confirmed; sold since: not confirmed twice, the owner is told", async () => {
      hold("late1", 20);
      expect(await pay("late1", 25)).toMatchObject({ status: "confirmed" });
      hold("late2", 20);
      expect(await pay("late2", 25)).toBeNull();
      expect(alerts()).toEqual(["late-pay-ARC-late2"]);
    });

    it("a bot booking is confirmed as before, without a new check", async () => {
      hold("late1", 20, { botPhone: "+233241234567" });
      expect(await pay("late1", 25)).toMatchObject({ status: "confirmed" });
      expect(list).not.toHaveBeenCalled();
    });
  });

  it("in-memory calendar: a swept hold comes back and is confirmed once", async () => {
    process.env.BOOKING_CALENDAR_MOCK = "1";
    const memory = globalThis as unknown as Record<"__aracuyaMemoryEvents" | "__aracuyaMemoryDeleted", Map<string, Event>>;
    await import("./calendar");
    memory.__aracuyaMemoryEvents.clear();
    hold("late1", 20, {}, swept(20));
    memory.__aracuyaMemoryDeleted.set("late1", events.get("late1")!);
    const both = await Promise.all([pay("late1"), pay("late1")]);
    expect(both.map((p) => p?.status)).toEqual(["confirmed", "confirmed"]);
    expect(notices()).toEqual([1, 1, 1, 1]);
  });
});
