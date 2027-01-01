// A booking field the guest goes to stops below the fixed header. No layout here: the scroll margin is what a unit test can see.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { rooms } from "@/data/rooms";

vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ formatPrice: String, rate: 11.6, currency: "GHS" }) }));
vi.mock("@/components/price/tiers", () => ({ usePriceTag: () => "" }));
const { BookingCheckout, showField, trackHeader } = await import("./BookingCheckout");
const { PhoneInput } = await import("./PhoneInput");

afterEach(() => vi.unstubAllGlobals());

const MARGIN = "scroll-mt-[calc(var(--header,0px)+24px)]";
const tags = (html: string, name: string): string[] => html.match(new RegExp(`<${name} [^>]*>`, "g")) ?? [];

it("every field keeps the header's height and its label free above it", () => {
  const html = renderToStaticMarkup(
    createElement(BookingCheckout, { variant: "light", tier: rooms[0].pricingTiers[0], checkIn: "2027-01-08", checkOut: "2027-01-10", nights: 2, whatsappUrl: "https://wa.me/1", onBack() {}, onWhatsAppSent() {} })
  );
  for (const id of ["booking-phone", "booking-name", "booking-email"]) {
    expect(tags(html, "input").find((tag) => tag.includes(`id="${id}"`)), id).toContain(MARGIN);
  }
  const [country, guests] = tags(html, "select");
  expect(guests).toContain(MARGIN);
  // The country list lies over the flag box and takes that box's margin.
  expect(country).toContain("[scroll-margin-top:inherit]");
  expect(html.slice(0, html.indexOf(country)).match(/<div [^>]*>/g)!.at(-1)).toContain(MARGIN);
});

it("other forms with the phone field get no margin", () => {
  expect(renderToStaticMarkup(createElement(PhoneInput, { onChange() {}, inputClassName: "w-full", isDark: false }))).not.toContain("scroll-mt");
});

it("the margin follows the real header, also when the weekends strip comes or goes, until the form closes", () => {
  const header = { offsetHeight: 76 };
  let resized = () => {};
  const observe = vi.fn(() => resized()); // as browsers do: one report at the start
  const disconnect = vi.fn();
  vi.stubGlobal("document", { querySelector: () => header });
  vi.stubGlobal("ResizeObserver", class {
    constructor(report: () => void) {
      resized = report;
    }
    observe = observe;
    disconnect = disconnect;
  });
  const setProperty = vi.fn();
  const close = trackHeader({ style: { setProperty } } as unknown as HTMLFormElement);
  expect(observe).toHaveBeenCalledWith(header);
  expect(setProperty).toHaveBeenLastCalledWith("--header", "76px");
  header.offsetHeight = 148;
  resized();
  expect(setProperty).toHaveBeenLastCalledWith("--header", "148px");
  close!();
  expect(disconnect).toHaveBeenCalledTimes(1);
});

it.each([
  ["click", "input", true],
  ["click", "select", true], // its label was tapped
  ["mousedown", "select", true], // before the list opens
  ["mousedown", "input", false], // the tap is not over yet
  ["click", "span", false],
])("%s on %s: brought into view %s", (type, tag, moves) => {
  const scrollIntoView = vi.fn();
  const matches = (selector: string) => selector.split(", ").includes(tag);
  showField({ type, target: { matches, scrollIntoView } } as unknown as Parameters<typeof showField>[0]);
  expect(scrollIntoView.mock.calls).toEqual(moves ? [[{ block: "nearest" }]] : []);
});
