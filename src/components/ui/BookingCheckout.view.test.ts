// A booking field the guest goes to stops below the fixed header. No layout here: the scroll margin is what a unit test can see.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { rooms } from "@/data/rooms";

vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ formatPrice: String, rate: 11.6, currency: "GHS" }) }));
vi.mock("@/components/price/tiers", () => ({ usePriceTag: () => "" }));
const { BookingCheckout, dropEarlyTap, showField, trackHeader } = await import("./BookingCheckout");
const { PhoneInput } = await import("./PhoneInput");

afterEach(() => vi.unstubAllGlobals());

const MARGIN = "scroll-mt-[calc(var(--header,0px)+24px)]";
const tags = (html: string, name: string): string[] => html.match(new RegExp(`<${name} [^>]*>`, "g")) ?? [];

const form = () =>
  renderToStaticMarkup(
    createElement(BookingCheckout, { variant: "light", tier: rooms[0].pricingTiers[0], checkIn: "2027-01-08", checkOut: "2027-01-10", nights: 2, whatsappUrl: "https://wa.me/1", onBack() {}, onWhatsAppSent() {} })
  );

it("every field keeps the header's height and its label free above it", () => {
  const html = form();
  for (const id of ["booking-phone", "booking-name", "booking-email"]) {
    expect(tags(html, "input").find((tag) => tag.includes(`id="${id}"`)), id).toContain(MARGIN);
  }
  const [country, guests] = tags(html, "select");
  expect(guests).toContain(MARGIN);
  // The country list lies over its line under the number and takes that line's margin.
  expect(country).toContain("[scroll-margin-top:inherit]");
  expect(html.slice(0, html.indexOf(country)).match(/<label [^>]*>/g)!.at(-1)).toContain(MARGIN);
});

it("the +233 beside the number is plain text that leads to the number; the list opens from a line under the field", () => {
  const html = form();
  const number = html.indexOf('id="booking-phone"');
  const list = html.indexOf("<select");
  // Before the number: a label for it, with no list and no arrow in it.
  expect(html.slice(0, number)).toMatch(/<label for="booking-phone" class="[^"]*cursor-text[^"]*"><span[^>]*><span[^>]*>🇬🇭<\/span><span>\+233<\/span><\/span><\/label><input $/);
  expect(html.slice(0, number)).not.toContain("▾");
  expect(list).toBeGreaterThan(number);
  expect(html.slice(number, list)).toMatch(/<label class="[^"]*min-h-10[^"]*">Not a Ghana number\?<span class="[^"]*underline[^"]*">Change country<\/span>$/);
});

it("the list starts with Ghana and its neighbours, then the rest by name", () => {
  const names = [...form().match(/<select aria-label="Country code".*?<\/select>/)![0].matchAll(/<option [^>]*>\S+ (.*?) \+\d+<\/option>/g)].map((m) => m[1]);
  expect(names.slice(0, 8)).toEqual(["Ghana", "Nigeria", "Côte d’Ivoire", "Togo", "United Kingdom", "United States", "Afghanistan", "Åland Islands"]);
  expect(new Set(names).size).toBe(names.length); // none twice
  expect(names.length).toBeGreaterThan(230);
  expect(names.slice(6)).toEqual([...names.slice(6)].sort((a, b) => a.localeCompare(b)));
});

it("under the price, a line opens WhatsApp with the room, the dates and the total written", () => {
  const html = form();
  const line = html.match(/Rather book by chat\? <a href="([^"]*)" target="_blank"[^>]*>Message us on WhatsApp<\/a>/)!;
  expect(html.indexOf(line[0])).toBeLessThan(html.indexOf("booking-phone"));
  const url = new URL(line[1].replaceAll("&#x27;", "'"));
  expect(url.origin + url.pathname).toBe("https://wa.me/233597957528");
  expect(url.searchParams.get("text")).toBe("Hello, I'd like to book Entire House at Aracuya from Jan 8, 2027 to Jan 10, 2027. (2000/night)\nNights: 2\nTotal: GH₵4,000\nGuests: ");
  expect(html).toContain("If you have any issues,"); // the line at the bottom stays
});

it("a tap in the form's first 400 ms does nothing; a later one goes through", () => {
  vi.spyOn(Date, "now").mockReturnValue(10_399);
  const tap = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
  dropEarlyTap(10_000, tap);
  expect([tap.preventDefault, tap.stopPropagation].map((f) => f.mock.calls.length)).toEqual([1, 1]);
  vi.spyOn(Date, "now").mockReturnValue(10_400);
  dropEarlyTap(10_000, tap);
  expect([tap.preventDefault, tap.stopPropagation].map((f) => f.mock.calls.length)).toEqual([1, 1]);
  vi.restoreAllMocks();
});

it("other forms with the phone field get no margin", () => {
  expect(renderToStaticMarkup(createElement(PhoneInput, { onChange() {}, inputClassName: "w-full", isDark: false }))).not.toContain("scroll-mt");
});

/** The page around an opening form: a 148 high header whose 72 high strip goes while <html> carries data-booking-form on a phone. */
function page(phone: boolean) {
  const html = new Set<string>();
  const header = { get offsetHeight() { return phone && html.has("data-booking-form") ? 76 : 148; } };
  let resized = () => {};
  const observe = vi.fn(() => resized()); // as browsers do: one report at the start
  const disconnect = vi.fn();
  vi.stubGlobal("document", { querySelector: () => header, documentElement: { setAttribute: (name: string) => html.add(name), removeAttribute: (name: string) => html.delete(name) } });
  vi.stubGlobal("ResizeObserver", class {
    constructor(report: () => void) {
      resized = report;
    }
    observe = observe;
    disconnect = disconnect;
  });
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => run());
  const setProperty = vi.fn();
  const card = { style: { scrollMarginTop: "" }, top: 88, getBoundingClientRect: () => ({ top: card.top }), scrollIntoView: vi.fn() };
  const close = trackHeader({ style: { setProperty }, parentElement: card } as unknown as HTMLFormElement)!;
  return { html, header, card, close, setProperty, observe, disconnect, resized: () => resized() };
}

it("the margin follows the real header, until the form closes", () => {
  const { header, close, setProperty, observe, disconnect, resized } = page(false);
  expect(observe).toHaveBeenCalledWith(header);
  expect(setProperty).toHaveBeenLastCalledWith("--header", "148px");
  close();
  resized();
  expect(disconnect).toHaveBeenCalledTimes(1);
});

it("on a phone the open form takes the weekends strip's room, and gives it back when it closes", () => {
  const { html, card, close, resized, setProperty } = page(true);
  expect([...html]).toEqual(["data-booking-form"]); // what the header's strip hides on
  resized();
  expect(setProperty).toHaveBeenLastCalledWith("--header", "76px");
  expect(card.style.scrollMarginTop).toBe("88px"); // the card stops 12 under the header that is left
  close();
  expect([...html]).toEqual([]);
  expect(card.style.scrollMarginTop).toBe("");
  // The strip is back over the card's top (88 < 148): the card comes out from under it.
  expect(card.scrollIntoView.mock.calls).toEqual([[{ block: "start", behavior: "smooth" }]]);
});

it("where the strip stays (a wide screen, or no strip), the card is left alone", () => {
  const { html, card, close } = page(false);
  expect([...html]).toEqual(["data-booking-form"]);
  expect(card.style.scrollMarginTop).toBe("");
  close();
  expect(card.scrollIntoView).not.toHaveBeenCalled();
});

// The header is 148 high; a field's label starts 22 above the field.
it.each([
  ["click", "input", "", 300, "nearest"],
  ["click", "input", "", 170, "nearest"], // label just clear
  ["click", "input", "", 169, "start"], // label cut: older Chrome keeps the margin only at the top
  ["click", "input", "", -40, "start"],
  ["click", "select", "", 128, "start"], // its label was tapped
  ["mousedown", "select", "", 128, "start"], // before the list opens
  ["mousedown", "input", "", 128, null], // the tap is not over yet
  ["focus", "input", "", 128, "start"], // Tab and Shift+Tab
  ["focus", "select", "", 300, "nearest"],
  ["focus", "input", ":active", 128, null], // focus by a press: the click does it
  ["click", "span", "", 128, null],
])("%s on %s%s at %i: %s", (type, tag, state, top, block) => {
  vi.stubGlobal("document", { querySelector: () => ({ offsetHeight: 148 }) });
  const scrollIntoView = vi.fn();
  const matches = (selector: string) => selector.split(", ").includes(tag) || (state !== "" && selector === state);
  showField({ type, target: { matches, scrollIntoView, getBoundingClientRect: () => ({ top }) } } as unknown as Parameters<typeof showField>[0]);
  expect(scrollIntoView.mock.calls).toEqual(block ? [[{ block }]] : []);
});

it("no header on the page: the field still comes into view", () => {
  vi.stubGlobal("document", { querySelector: () => null });
  const scrollIntoView = vi.fn();
  showField({ type: "focus", target: { matches: (s: string) => s !== ":active", scrollIntoView, getBoundingClientRect: () => ({ top: 10 }) } } as unknown as Parameters<typeof showField>[0]);
  expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" });
});
