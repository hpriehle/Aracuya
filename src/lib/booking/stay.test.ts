// The kept room and dates: what is stored, and what is believed of it when read.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearStay, keepStay, pageWroteRooms, readStay } from "./stay";

const KEY = "aracuya_stay";
const TODAY = "2027-01-01";
let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("keepStay, readStay, clearStay", () => {
  it("nothing kept: nothing read", () => {
    expect(readStay(TODAY)).toEqual({});
  });

  it("a room and dates come back, each kept by itself", () => {
    keepStay({ rooms: 2 });
    expect(readStay(TODAY)).toEqual({ rooms: 2 });
    keepStay({ checkIn: "2027-01-15", checkOut: "2027-01-17" });
    expect(readStay(TODAY)).toEqual({ rooms: 2, checkIn: "2027-01-15", checkOut: "2027-01-17" });
  });

  it("a new arrival without its leaving day drops the old dates, not the room", () => {
    keepStay({ rooms: 1, checkIn: "2027-01-15", checkOut: "2027-01-17" });
    keepStay({ checkIn: "2027-01-16" });
    keepStay({ checkOut: "" }); // the calendar's two calls for a first tap
    expect(readStay(TODAY)).toEqual({ rooms: 1 });
  });

  it("arrival today is kept, arrival yesterday is over", () => {
    keepStay({ checkIn: TODAY, checkOut: "2027-01-03" });
    expect(readStay(TODAY)).toEqual({ checkIn: TODAY, checkOut: "2027-01-03" });
    expect(readStay("2027-01-02")).toEqual({});
  });

  it.each([
    ['{"rooms":7}'],
    ['{"rooms":"2"}'],
    ['{"checkIn":"2027-01-17","checkOut":"2027-01-15"}'],
    ['{"checkIn":"2027-01-15","checkOut":"2027-01-15"}'],
    ['{"checkIn":"2027-02-30","checkOut":"2027-03-02"}'],
    ['{"checkIn":"2027-01-15"}'],
    ['{"checkIn":"<script>","checkOut":5}'],
    ["null"],
    ["[1,2]"],
    ['"2027-01-15"'],
    ["{not json"],
  ])("rubbish is left out: %s", (raw) => {
    store.set(KEY, raw);
    expect(readStay(TODAY)).toEqual({});
  });

  it("rubbish in storage does not stop the next choice from being kept", () => {
    store.set(KEY, "{not json");
    keepStay({ rooms: 2 });
    expect(readStay(TODAY)).toEqual({});
    store.set(KEY, "null");
    keepStay({ rooms: 2 });
    expect(readStay(TODAY)).toEqual({ rooms: 2 });
  });

  it("clearStay forgets it", () => {
    keepStay({ rooms: 2, checkIn: "2027-01-15", checkOut: "2027-01-17" });
    clearStay();
    expect(store.size).toBe(0);
    expect(readStay(TODAY)).toEqual({});
  });

  it("only this tab's storage, under one key", () => {
    const local = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("document", { cookie: "" });
    keepStay({ rooms: 2 });
    readStay(TODAY);
    expect([...store.keys()]).toEqual([KEY]);
    expect(local.getItem).not.toHaveBeenCalled();
    expect(local.setItem).not.toHaveBeenCalled();
    expect(document.cookie).toBe("");
  });

  it("storage that throws (in-app browsers) or is missing: nothing kept, nothing thrown", () => {
    const refuse = () => {
      throw new Error("SecurityError");
    };
    for (const storage of [{ getItem: refuse, setItem: refuse, removeItem: refuse }, undefined]) {
      vi.stubGlobal("sessionStorage", storage);
      expect(() => keepStay({ rooms: 2 })).not.toThrow();
      expect(readStay(TODAY)).toEqual({});
      expect(() => clearStay()).not.toThrow();
    }
  });
});

describe("pageWroteRooms", () => {
  const SITE = "https://aracuya.com";
  it("a /stay page loaded without ?rooms= that now has it wrote it itself", () => {
    expect(pageWroteRooms("/stay/couples", "?rooms=1", `${SITE}/stay/couples?utm_source=fb`)).toBe(true);
  });
  it("a link with ?rooms= is the guest's way in", () => {
    expect(pageWroteRooms("/stay/couples", "?rooms=2", `${SITE}/stay/couples?rooms=2`)).toBe(false);
    expect(pageWroteRooms("/reserve", "?rooms=1", `${SITE}/reserve`)).toBe(false); // opened by a link on the site after the load
    expect(pageWroteRooms("/stay/couples", "?rooms=1", `${SITE}/`)).toBe(false);
  });
  it("after a reload the address was loaded with the page's own ?rooms=: still the page's, in this tab", () => {
    expect(pageWroteRooms("/stay/couples", "?rooms=1", `${SITE}/stay/couples`)).toBe(true); // first visit
    expect(pageWroteRooms("/stay/couples", "?rooms=1", `${SITE}/stay/couples?rooms=1`)).toBe(true); // reload, Back, Forward
    expect(pageWroteRooms("/stay/couples", "?rooms=2", `${SITE}/stay/couples?rooms=2`)).toBe(false); // another room: a link
    expect(pageWroteRooms("/stay/groups", "?rooms=1", `${SITE}/stay/groups?rooms=1`)).toBe(false); // another page
    expect(pageWroteRooms("/reserve", "?rooms=1", `${SITE}/reserve?rooms=1`)).toBe(false);
    store.clear(); // another tab
    expect(pageWroteRooms("/stay/couples", "?rooms=1", `${SITE}/stay/couples?rooms=1`)).toBe(false);
  });
  it("storage that throws: only the address the page was loaded with counts", () => {
    vi.stubGlobal("sessionStorage", undefined);
    expect(pageWroteRooms("/stay/couples", "?rooms=1", `${SITE}/stay/couples`)).toBe(true);
    expect(pageWroteRooms("/stay/couples", "?rooms=1", `${SITE}/stay/couples?rooms=1`)).toBe(false);
  });
  it("no ?rooms=, or an address that cannot be known: not the page's", () => {
    expect(pageWroteRooms("/stay/couples", "", `${SITE}/stay/couples`)).toBe(false);
    expect(pageWroteRooms("/stay/couples", "?rooms=1", "")).toBe(false);
    expect(pageWroteRooms("/stay/couples", "?rooms=1")).toBe(false); // no navigation entry here
  });
});
