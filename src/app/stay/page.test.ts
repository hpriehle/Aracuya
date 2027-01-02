import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TiersProvider } from "@/components/price/tiers";
import { BookingWidget } from "@/components/ui/BookingWidget";
import { rooms } from "@/data/rooms";
import StayPage from "./[audience]/page";

vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ formatPrice: (n: number) => `GH₵${n}` }) }));

it.each([["couples", 1], ["groups", 3], ["weekend", 1]])("/stay/%s has the booking card, pre-set to %i room(s)", async (audience, rooms) => {
  const html = renderToStaticMarkup(await StayPage({ params: Promise.resolve({ audience }) }));
  expect(html).toContain(`q.set('rooms','${rooms}')`);
  // The script that sets the room must come before the card, and nothing sends the guest to /reserve.
  expect(html.indexOf("q.set('rooms'")).toBeLessThan(html.indexOf("data-open-calendar=\"true\""));
  expect(html).toContain('href="#book"');
  expect(html).not.toContain('href="/reserve');
});

describe("the price per person on the card", () => {
  const LINE = "about GH₵334 each for 6 guests";
  const each = (html: string) => /<p data-tier-price="each"[^>]*>([^<]*)<\/p>/.exec(html)?.[1];
  const page = async (audience: string) => renderToStaticMarkup(await StayPage({ params: Promise.resolve({ audience }) }));

  it("is right under the Entire House price on /stay/groups, the same amount as the section below", async () => {
    const html = await page("groups");
    expect(each(html)).toBe(LINE);
    expect(html).toMatch(/GH₵2000<\/span><span[^>]*>\/ night<\/span><\/p><p [^>]*>(<span data-tier-sleeps[^>]*>[^<]*<\/span>){3}<\/p><p data-tier-price="each"/);
    expect(html).toContain("With 6 of you, that is about GH₵334 each a night.");
  });
  it.each(["couples", "weekend"])("is not on /stay/%s", async (audience) => {
    expect(each(await page(audience))).toBeUndefined();
  });
  it("is not on any other card", () => {
    expect(each(renderToStaticMarkup(createElement(BookingWidget, { fromUrl: true })))).toBeUndefined();
  });
  it("follows the price the page gives the card", () => {
    const value = rooms[0].pricingTiers.map((t) => (t.rooms === 3 ? { ...t, price: 2401 } : t));
    expect(each(renderToStaticMarkup(TiersProvider({ value, tag: "", children: createElement(BookingWidget, { perPerson: true }) })))).toBe(
      "about GH₵401 each for 6 guests"
    );
  });
  it.each([["?rooms=1", "\u00a0"], ["?rooms=2", "\u00a0"], ["?rooms=3", LINE], ["?rooms=9", LINE]])("with %s it is right before the first paint", async (search, text) => {
    const html = await page("groups");
    const script = /<script>(if\(\["2","1"\][\s\S]*?)<\/script>/.exec(html)!;
    expect(script.index).toBeLessThan(html.indexOf("classList.remove('url-pending')"));
    const line = { textContent: LINE };
    new Function("document", "location", script[1])({ querySelector: () => line }, { search });
    expect(line.textContent).toBe(text);
  });
});
