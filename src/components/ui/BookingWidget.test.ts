import { describe, expect, it } from "vitest";
import { rooms } from "@/data/rooms";
import { readSentRequest, saveSentRequest } from "@/lib/booking/whatsapp";
import { roomTapScroll, sleepsLine, startingTier } from "./BookingWidget";

const label = (initialRooms?: number) => rooms[0].pricingTiers[startingTier(initialRooms)].label;

describe("startingTier (/reserve?rooms=N)", () => {
  it("opens on the option with that many rooms", () => {
    expect(label(3)).toBe("Entire House");
    expect(label(2)).toBe("2 Rooms");
    expect(label(1)).toBe("1 Room");
  });
  it("opens a request restored after Back or reload on the rooms that were sent", () => {
    const s = new Map<string, string>();
    const storage = { getItem: (k: string) => s.get(k) ?? null, setItem: (k: string, v: string) => void s.set(k, v) } as unknown as Storage;
    const sent = { path: "/reserve", checkIn: "2027-02-12", checkOut: "2027-02-14", urlStay: "null|null", at: Date.now(), stay: "", total: "", url: "https://wa.me/1", sameTab: true };
    for (const [rooms, name] of [[3, "Entire House"], [2, "2 Rooms"]] as const) {
      saveSentRequest({ ...sent, rooms }, storage);
      expect(label(readSentRequest("/reserve", storage)?.rooms)).toBe(name);
    }
  });
  it("opens on the Entire House without ?rooms= or with a bad one", () => {
    for (const bad of [undefined, NaN, 0, 4, 1.5, -1]) expect(label(bad)).toBe("Entire House");
  });
});

describe("sleepsLine (under the price)", () => {
  it("says what each option is", () => {
    expect(rooms[0].pricingTiers.map((t) => [t.label, sleepsLine(t.rooms)])).toEqual([
      ["Entire House", "Sleeps 6 · all 3 bedrooms, the villa to yourselves"],
      ["2 Rooms", "Sleeps 4 · 2 bedrooms"],
      ["1 Room", "Sleeps 2 · 1 bedroom"],
    ]);
  });
});

describe("roomTapScroll (a room tap opened the calendar)", () => {
  it("stays when the second week of days is on screen", () => {
    expect(roomTapScroll(500, 800)).toBe(0);
    expect(roomTapScroll(640, 640)).toBe(0);
  });
  it("moves just far enough to show it, in whole pixels", () => {
    expect(roomTapScroll(700, 640)).toBe(60);
    expect(roomTapScroll(700.4, 560)).toBe(141);
    expect(roomTapScroll(641, 640)).toBe(1);
  });
});
