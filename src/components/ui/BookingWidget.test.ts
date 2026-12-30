import { describe, expect, it } from "vitest";
import { rooms } from "@/data/rooms";
import { readSentRequest, saveSentRequest } from "@/lib/booking/whatsapp";
import { startingTier } from "./BookingWidget";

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
