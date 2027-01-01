import { beforeEach, describe, expect, it, vi } from "vitest";

const list = vi.fn();
const del = vi.fn();
const get = vi.fn();
vi.mock("googleapis", () => ({
  google: {
    auth: { JWT: class {} },
    calendar: () => ({ events: { list, delete: del, get } }),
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
