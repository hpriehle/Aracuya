import { describe, expect, it } from "vitest";
import { bookedMessage, startMonth } from "./Calendar";

const nov2026 = new Date(2026, 10, 19);

describe("startMonth", () => {
  it("opens on the current month by default", () => {
    expect(startMonth(undefined, nov2026)).toEqual({ year: 2026, month: 10 });
  });
  it("opens on the given month when it is ahead", () => {
    expect(startMonth("2026-12", nov2026)).toEqual({ year: 2026, month: 11 });
  });
  it("falls back to the current month once the given month has passed", () => {
    expect(startMonth("2026-12", new Date(2027, 0, 5))).toEqual({ year: 2027, month: 0 });
  });
});

describe("bookedMessage", () => {
  // 1 Room wanted 25–31 Dec; 26, 27 and 28 Dec are full.
  const full = { "2026-12-26": 0, "2026-12-27": 0, "2026-12-28": 0 };
  it("names the booked nights and offers a stay after and before them", () => {
    expect(bookedMessage(full, "2026-12-25", "2026-12-31", 1)).toBe("26–28 Dec are booked. Pick 29 Dec–4 Jan or 25–26 Dec.");
  });
  it("falls back to a check-in date when the same length after is not free", () => {
    expect(bookedMessage({ ...full, "2027-01-02": 0 }, "2026-12-25", "2026-12-31", 1)).toBe(
      "26–28 Dec are booked. Pick a check-in from 29 Dec or 25–26 Dec."
    );
  });
  it("is empty when every night has room", () => {
    expect(bookedMessage({ "2026-12-26": 1 }, "2026-12-25", "2026-12-31", 1)).toBe("");
  });
});
