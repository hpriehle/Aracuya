import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { TiersProvider } from "@/components/price/tiers";
import type { PricingTier } from "@/types/room";
import { FeaturedRoom } from "./FeaturedRoom";

let usd = false;
vi.mock("@/context/CurrencyContext", () => ({
  useCurrency: () => ({ formatPrice: (n: number) => (usd ? `$${Math.round(n / 10)}` : `GH₵${n.toLocaleString("en-US")}`) }),
}));
beforeEach(() => void (usd = false));

/** Every link to the booking page, in page order: where it goes, its spoken name, the text drawn inside it. */
function links(tiers?: PricingTier[]) {
  const section = createElement(FeaturedRoom);
  const html = renderToStaticMarkup(tiers ? TiersProvider({ value: tiers, tag: "", children: section }) : section);
  return [...html.matchAll(/<a ([^>]*href="\/reserve[^>]*)>(.*?)<\/a>/g)].map(([, attrs, inner]) => [
    /href="([^"]*)"/.exec(attrs)![1],
    /aria-label="([^"]*)"/.exec(attrs)?.[1],
    inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
  ]);
}

it("the From line and each price box open the booking page on their own option", () => {
  expect(links()).toEqual([
    ["/reserve?rooms=1", "Book 1 Room, GH₵700 a night", "From GH₵700 / night"],
    ["/reserve?rooms=3", "Book Entire House, GH₵2,000 a night", "Entire House GH₵2,000 / night"],
    ["/reserve?rooms=2", "Book 2 Rooms, GH₵1,350 a night", "2 Rooms GH₵1,350 / night"],
    ["/reserve?rooms=1", "Book 1 Room, GH₵700 a night", "1 Room GH₵700 / night"],
  ]);
});

it("the names follow the chosen currency", () => {
  usd = true;
  expect(links().map(([, name]) => name)).toEqual([
    "Book 1 Room, $70 a night",
    "Book Entire House, $200 a night",
    "Book 2 Rooms, $135 a night",
    "Book 1 Room, $70 a night",
  ]);
});

it("the From line opens the tier its price comes from, wherever that tier stands", () => {
  const [from] = links([
    { rooms: 1, price: 900, label: "1 Room" },
    { rooms: 2, price: 500, label: "2 Rooms" },
  ]);
  expect(from).toEqual(["/reserve?rooms=2", "Book 2 Rooms, GH₵500 a night", "From GH₵500 / night"]);
});
