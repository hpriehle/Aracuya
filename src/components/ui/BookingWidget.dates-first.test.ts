import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StayCtas } from "@/components/landing/StayCtas";
import { CurrencyProvider } from "@/context/CurrencyContext";
import { setAskDates } from "@/lib/booking/dates-first";
import { BookingWidget } from "./BookingWidget";

// No DOM here: the browser's snapshots instead of the server's, and the first states in render order (the provider's
// currency and rate, then the card's ?rooms=, tapped option, check-in, check-out, calendar open, calendar failed, taps without dates).
let picked: unknown[] = [];
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => react.useState(picked.length ? picked.shift() : initial),
    useSyncExternalStore: (_: unknown, browser: () => unknown) => browser(),
  };
});
beforeEach(() => {
  vi.stubGlobal("document", { cookie: "" });
  vi.stubGlobal("window", { location: { search: "" } });
});
afterEach(() => {
  setAskDates(null);
  vi.unstubAllGlobals();
});

const LINE = "Pick your dates first, then book on WhatsApp.";
/** "asks" (a button, no wa.me address for the trackers to count) or the WhatsApp message the link opens with. */
function bookOnWhatsApp(html: string) {
  const [, tag, attrs] = /<(a|button)\b([^>]*)>Book on WhatsApp</.exec(html)!;
  if (tag === "button") return attrs.includes("wa.me") ? "broken" : "asks";
  return decodeURIComponent(/text=([^"]*)/.exec(attrs)![1]);
}
function card(checkIn: string, checkOut: string, { failed = false, asked = 0 } = {}) {
  picked = ["GHS", 11.6, null, null, checkIn, checkOut, false, failed, asked];
  return renderToStaticMarkup(createElement(CurrencyProvider, null, createElement(BookingWidget) as ReactElement));
}

it.each([["no dates", ""], ["only a check-in", "2027-01-08"]])("%s: the button asks for dates, with the line after a tap", (_, checkIn) => {
  expect(bookOnWhatsApp(card(checkIn, ""))).toBe("asks");
  expect(card(checkIn, "")).not.toContain(LINE);
  expect(card(checkIn, "", { asked: 1 })).toContain(LINE);
});

it("both dates: the button opens WhatsApp with dates, nights and total, and the line is gone", () => {
  const html = card("2027-01-08", "2027-01-10", { asked: 1 });
  expect(bookOnWhatsApp(html)).toContain("from Jan 8, 2027 to Jan 10, 2027. (GH₵700/night)\nNights: 2\nTotal: GH₵1,400");
  expect(html).not.toContain(LINE);
});

it("calendar failed: the button opens WhatsApp without dates, as before", () => {
  const html = card("", "", { failed: true, asked: 1 });
  expect(bookOnWhatsApp(html)).toContain("\nMy dates: \n");
  expect(html).not.toContain(LINE);
});

it("the /stay pages' second button asks while the card does, and is a WhatsApp link otherwise", () => {
  const ctas = () => bookOnWhatsApp(renderToStaticMarkup(createElement(StayCtas, { offer: "1 Room" })));
  expect(ctas()).toContain("like to book 1 Room.\nMy dates: ");
  setAskDates(() => {});
  expect(ctas()).toBe("asks");
});
