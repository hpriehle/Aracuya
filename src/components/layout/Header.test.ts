import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Header, sellsStayOn } from "./Header";

let path = "/";
vi.mock("next/navigation", () => ({
  usePathname: () => path,
  useRouter: () => ({ push: () => {} }),
  useSelectedLayoutSegments: () => path.split("/").filter(Boolean),
}));
vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ currency: "GHS", setCurrency: () => {} }) }));
const render = (at: string) => {
  path = at;
  return renderToStaticMarkup(createElement(Header));
};

it.each(["/", "/reserve", "/stay/couples", "/stay/groups", "/stay/weekend"])("%s opens with the see-through header, first in the page", (at) => {
  const html = render(at);
  expect(html).toMatch(/^<header class="[^"]*bg-transparent/);
  expect(html).toMatch(/<\/header>$/); // nothing after it that pushes the photo down
});

it("a page without a photo at the top keeps the solid header", () => {
  expect(render("/contact")).toMatch(/^<header class="[^"]*bg-cream\/95/);
});

it.each(["/", "/stay/couples", "/stay/groups", "/stay/weekend"])("%s has the open-weekends strip", (path) => {
  expect(sellsStayOn(path, false)).toBe(true);
});

it("the reserve page has it, also as the A/B control under a /stay address", () => {
  expect(sellsStayOn("/reserve", true)).toBe(true);
  expect(sellsStayOn("/stay/couples", true)).toBe(true);
});

it.each(["/about", "/nzulezu", "/contact", "/rooms", "/rooms/standard"])("%s does not", (path) => {
  expect(sellsStayOn(path, false)).toBe(false);
});
