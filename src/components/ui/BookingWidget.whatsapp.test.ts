import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { CurrencyProvider } from "@/context/CurrencyContext";
import { TiersProvider } from "@/components/price/tiers";
import { rooms } from "@/data/rooms";
import { tiersFor } from "@/lib/ab/price";
import { whatsappAskUrl } from "@/lib/booking/whatsapp";
import type { PricingTier } from "@/types/room";
import { BookingWidget } from "./BookingWidget";

// The first states in render order: the provider's currency and rate, then the card's ?rooms=, tapped option,
// check-in and check-out. No DOM here to tap them in.
let picked: unknown[] = [];
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useState: (initial: unknown) => react.useState(picked.length ? picked.shift() : initial) };
});

/** The total the card shows, and the message of each of its WhatsApp links. */
function card(roomCount: number, checkIn: string, checkOut: string, prices?: { value: PricingTier[]; tag: string }) {
  picked = ["GHS", 11.6, null, rooms[0].pricingTiers.findIndex((t) => t.rooms === roomCount), checkIn, checkOut];
  const widget = createElement(BookingWidget);
  const html = renderToStaticMarkup(createElement(CurrencyProvider, null, prices ? TiersProvider({ ...prices, children: widget }) : widget));
  return {
    shown: /nights? × GH₵[\d,]+<\/span><span[^>]*>(GH₵[\d,]+)</.exec(html)?.[1],
    messages: [...html.matchAll(/href="https:\/\/wa\.me\/\d+\?text=([^"]*)"/g)].map((m) => decodeURIComponent(m[1].replaceAll("&#x27;", "'"))),
  };
}

it.each([
  [1, "2027-01-08", "2027-01-10", 2, "GH₵1,400"],
  [1, "2027-01-08", "2027-01-09", 1, "GH₵700"],
  [2, "2027-01-08", "2027-01-10", 2, "GH₵2,700"],
  [3, "2027-01-01", "2027-01-03", 2, "GH₵4,000"],
])("%i room(s), %s to %s: both links carry %i night(s) and the card's total %s", (roomCount, checkIn, checkOut, nights, total) => {
  const { shown, messages } = card(roomCount, checkIn, checkOut);
  expect(shown).toBe(total);
  expect(messages).toHaveLength(2);
  for (const m of messages) expect(m.split("\n").slice(1)).toEqual([`Nights: ${nights}`, `Total: ${shown}`, "Guests: "]);
});

it.each([["", ""], ["2027-01-08", ""]])("without both dates (%s, %s) the button's message has no nights and no total, and the help link asks a plain question", (checkIn, checkOut) => {
  const { shown, messages } = card(1, checkIn, checkOut);
  expect(shown).toBeUndefined();
  expect(messages).toHaveLength(2);
  expect(messages[0]).toBe("Hello, I'd like to book 1 Room at Aracuya. (GH₵700/night)\nMy dates: \nGuests: ");
  expect(messages[1]).toBe(decodeURIComponent(whatsappAskUrl().split("text=")[1]));
});

it.each([
  ["test", 1, 800, "p800"],
  ["base", 1, 700, "p700"],
  ["test", 2, 1350, "p800"],
  ["test", 3, 2000, "p800"],
] as const)("price test, arm %s, %i room(s): the card, its total and both links say GH₵%i a night", (arm, roomCount, nightly, tag) => {
  const ghs = (n: number) => `GH₵${n.toLocaleString("en-US")}`;
  const { shown, messages } = card(roomCount, "2027-01-08", "2027-01-10", { value: tiersFor(arm, 800), tag });
  expect(shown).toBe(ghs(2 * nightly));
  expect(messages).toHaveLength(2);
  for (const m of messages) {
    expect(m).toContain(`(${ghs(nightly)}/night)`);
    expect(m.split("\n").slice(1)).toEqual(["Nights: 2", `Total: ${ghs(2 * nightly)}`, "Guests: ", `Ref: 000${tag.slice(1)}`]);
  }
});
