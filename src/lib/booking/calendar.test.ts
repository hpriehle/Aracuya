import { beforeEach, describe, expect, it, vi } from "vitest";

const list = vi.fn();
const del = vi.fn();
const get = vi.fn();
const patch = vi.fn();
vi.mock("googleapis", () => ({
  google: {
    auth: { JWT: class {} },
    calendar: () => ({ events: { list, delete: del, get, patch } }),
  },
}));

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
