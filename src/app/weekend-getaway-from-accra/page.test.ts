import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { addDays } from "@/lib/booking/availability";
import { quote, todayInGhana } from "@/lib/booking/pricing";
import type { PriceArm } from "@/lib/ab/price";
import sitemap from "../sitemap";
import Page, { metadata } from "./page";

let cookie: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (cookie ? { value: cookie } : undefined) }),
  headers: async () => new Headers({ "user-agent": "Mozilla/5.0 (Linux; Android 14) Chrome/131.0" }),
}));
vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ formatPrice: (n: number) => `GH₵${n.toLocaleString("en-US")}` }) }));
afterEach(() => vi.unstubAllEnvs());

const html = async () => renderToStaticMarkup(await Page());
const text = (s: string) =>
  s.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

it.each([["", "base"], ["800", "base"], ["800", "test"]])(
  "price test %j, arm %s: each room's weekend is what the booking charges for 2 nights, and its link opens that room",
  async (setting, arm) => {
    vi.stubEnv("PRICE_TEST_GHS", setting);
    cookie = arm;
    const out = await html();
    const friday = addDays(todayInGhana(), 7);
    for (const rooms of [1, 2, 3]) {
      const total = `GH₵${quote(rooms, friday, addDays(friday, 2), arm as PriceArm).totalGhs.toLocaleString("en-US")}`;
      const cards = [...out.matchAll(new RegExp(`<a [^>]*href="/reserve\\?rooms=${rooms}".*?</a>`, "g"))];
      expect(cards).toHaveLength(2); // near the top and at the end
      for (const [card] of cards) expect(text(card)).toContain(total);
      expect(out.split('"FAQPage"')[1]).toContain(total);
    }
  },
);

it("the FAQ data is the visible questions and answers, word for word", async () => {
  const out = await html();
  const graph = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(out)![1])["@graph"];
  const data = graph.find((n: { "@type": string }) => n["@type"] === "FAQPage").mainEntity;
  const shown = [...out.matchAll(/<details.*?<h3>(.*?)<\/h3>.*?<p[^>]*>(.*?)<\/p><\/details>/g)].map((m) => [text(m[1]), text(m[2])]);
  expect(shown.length).toBeGreaterThan(3);
  expect(data.map((d: { name: string; acceptedAnswer: { text: string } }) => [d.name, d.acceptedAnswer.text])).toEqual(shown);
});

it("can be found: one h1, canonical to itself, indexable, in the sitemap", async () => {
  expect((await html()).match(/<h1/g)).toHaveLength(1);
  expect(metadata.alternates?.canonical).toBe("/weekend-getaway-from-accra");
  expect(metadata.robots).toBeUndefined();
  expect(sitemap().map((e) => e.url)).toContain("https://aracuya.com/weekend-getaway-from-accra");
});
