import { describe, expect, it } from "vitest";
import { eventToBlock, isExpiredHold } from "./availability";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const stay = { start: { date: "2026-12-26" }, end: { date: "2026-12-28" } };
const hold = (expiresAt: string) => ({
  ...stay,
  extendedProperties: {
    private: { source: "aracuya-site", status: "hold", rooms: "1", expiresAt },
  },
});

describe("unpaid holds", () => {
  it("block until they expire, then never", () => {
    const live = hold("2026-12-17T12:30:00Z");
    const expired = hold("2026-12-17T11:59:00Z");
    expect(isExpiredHold(live, NOW)).toBe(false);
    expect(eventToBlock(live, 3, NOW)).toEqual({ startNight: "2026-12-26", endNight: "2026-12-28", rooms: 1 });
    expect(isExpiredHold(expired, NOW)).toBe(true);
    expect(eventToBlock(expired, 3, NOW)).toBeNull();
    expect(isExpiredHold(hold(""), NOW)).toBe(true);
  });

  it("never treats confirmed bookings or manual events as holds", () => {
    const confirmed = { ...stay, extendedProperties: { private: { status: "confirmed", expiresAt: "" } } };
    expect(isExpiredHold(confirmed, NOW)).toBe(false);
    expect(isExpiredHold({ ...stay, summary: "Booked" }, NOW)).toBe(false);
  });
});

describe("Gmail-created events", () => {
  it("do not block: Airbnb stays come from its iCal feed", () => {
    expect(eventToBlock({ ...stay, eventType: "fromGmail", summary: "Stay at Somewhere" }, 3, NOW)).toBeNull();
    expect(eventToBlock({ ...stay, eventType: "default", summary: "Owner block" }, 3, NOW)).toEqual({
      startNight: "2026-12-26",
      endNight: "2026-12-28",
      rooms: 3,
    });
  });
});
