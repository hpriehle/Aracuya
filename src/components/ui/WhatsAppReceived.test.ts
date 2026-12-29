// The received state must leave the page cleanly: React calls whatever its effect returns as the cleanup on unmount.

import { expect, it, vi } from "vitest";

const effects: (() => unknown)[] = [];
const scrollIntoView = vi.fn(() => Promise.resolve()); // as current Chrome does

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: () => ({ current: { scrollIntoView } }),
  useEffect: (effect: () => unknown) => void effects.push(effect),
}));

import { WhatsAppReceived } from "./BookingCheckout";

it("scrolls into view once and returns no cleanup, even when scrollIntoView returns a Promise", () => {
  const sent = { path: "/reserve", checkIn: "2027-01-08", checkOut: "2027-01-10", rooms: 1, urlStay: "null|null", at: 0, stay: "1 Room", total: "GH₵1,400", url: "https://wa.me/1", sameTab: false };
  WhatsAppReceived({ isDark: false, sent, onBack: () => {} });
  expect(effects).toHaveLength(1);
  expect(effects[0]()).toBeUndefined();
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
});
