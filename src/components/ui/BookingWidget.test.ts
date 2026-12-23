import { describe, expect, it } from "vitest";
import { rooms } from "@/data/rooms";
import { startingTier } from "./BookingWidget";

const label = (initialRooms?: number) => rooms[0].pricingTiers[startingTier(initialRooms)].label;

describe("startingTier (/reserve?rooms=N)", () => {
  it("opens on the option with that many rooms", () => {
    expect(label(3)).toBe("Entire House");
    expect(label(2)).toBe("2 Rooms");
    expect(label(1)).toBe("1 Room");
  });
  it("ignores anything else and stays on the cheapest", () => {
    for (const bad of [undefined, NaN, 0, 4, 1.5, -1]) expect(label(bad)).toBe("1 Room");
  });
});
