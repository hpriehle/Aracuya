import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StayCtas } from "@/components/landing/StayCtas";
import { CurrencyProvider } from "@/context/CurrencyContext";
import { setCardWhatsApp } from "@/lib/booking/dates-first";
import { BookingWidget } from "./BookingWidget";

// No DOM here: the browser's snapshots instead of the server's, and the first states in render order (the provider's
// currency and rate, then the card's ?rooms=, tapped option, check-in, check-out, calendar open, calendar failed, taps without dates).
let picked: unknown[] = [];
// Every state of the last render in that same order, kept up to date by its setter.
let states: unknown[] = [];
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const [value, set] = react.useState(picked.length ? picked.shift() : initial);
      const i = states.push(value) - 1;
      return [value, (next: unknown) => (set(next), (states[i] = typeof next === "function" ? next(states[i]) : next))];
    },
    // Only the effect that shares the card's WhatsApp link with the page's other button.
    useEffect: (effect: () => void, deps?: unknown[]) => void (deps?.some((d) => String(d).startsWith("https://wa.me/")) && effect()),
    useSyncExternalStore: (_: unknown, browser: () => unknown) => browser(),
  };
});
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_PAYSTACK", ""); // no key: the WhatsApp way, unless a test switches it on
  vi.stubGlobal("document", { cookie: "" });
  vi.stubGlobal("window", { location: { search: "" } });
});
afterEach(() => {
  setCardWhatsApp(null);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const LINE = "Pick your dates first, then book on WhatsApp.";
/** "asks" (a button, no wa.me address for the trackers to count) or the WhatsApp message the link opens with. */
function bookOnWhatsApp(html: string) {
  const [, tag, attrs] = /<(a|button)\b([^>]*)>Book on WhatsApp</.exec(html)!;
  if (tag === "button") return attrs.includes("wa.me") ? "broken" : "asks";
  return decodeURIComponent(/text=([^"]*)/.exec(attrs)![1]);
}
function card(checkIn: string, checkOut: string, { open = false, failed = false, asked = 0, tier = null as number | null, currency = "GHS" } = {}) {
  picked = [currency, 11.6, null, tier, checkIn, checkOut, open, failed, asked];
  states = [];
  return renderToStaticMarkup(createElement(CurrencyProvider, null, createElement(Card) as ReactElement));
}
let tree: ReactNode;
const Card = () => (tree = BookingWidget({}));

/** Taps the line like a browser: its own onClick, then each parent's until one stops it. Returns: is the calendar open? */
function tapLine(text: string) {
  type Tappable = ReactElement<{ children?: ReactNode; onClick?: (e: unknown) => void }>;
  const path = (node: ReactNode): Tappable[] | undefined => {
    for (const el of Children.toArray(node)) {
      if (el === text) return [];
      const inner = isValidElement(el) && path((el as Tappable).props.children);
      if (inner) return [...inner, el as Tappable];
    }
  };
  let stopped = false;
  const event = { target: { closest: () => null }, stopPropagation: () => (stopped = true) };
  for (const el of path(tree)!) if (!stopped) el.props.onClick?.(event);
  return states[6];
}

it("no dates: the button asks for dates, with the line after a tap", () => {
  expect(bookOnWhatsApp(card("", ""))).toBe("asks");
  expect(card("", "")).not.toContain(LINE);
  expect(card("", "", { asked: 1 })).toContain(LINE);
});

it("only the arrival day: the line names it and asks for the leaving day", () => {
  expect(bookOnWhatsApp(card("2027-01-08", ""))).toBe("asks");
  expect(card("2027-01-08", "")).not.toContain("Arriving");
  const html = card("2027-01-08", "", { asked: 1 });
  expect(html).toContain("Arriving 8 Jan. Now tap the day you leave.");
  expect(html).not.toContain(LINE);
});

it.each([
  ["", LINE],
  ["2027-01-08", "Arriving 8 Jan. Now tap the day you leave."],
])("a tap on the line never closes the calendar, and opens a closed one (arrival %j)", (checkIn, line) => {
  card(checkIn, "", { asked: 1, open: true });
  expect(tapLine(line)).toBe(true);
  card(checkIn, "", { asked: 1, open: false });
  expect(tapLine(line)).toBe(true);
});

it("the open calendar asks for the leaving day as soon as the arrival is picked", () => {
  expect(card("", "", { open: true })).toContain("Select check-in date");
  expect(card("2027-01-08", "", { open: true })).toContain(">Now tap the day you leave<");
});

it("a new arrival day after both dates: asks again, and names the new day", () => {
  expect(card("2027-01-08", "2027-01-10", { asked: 1 })).not.toContain("Arriving");
  expect(bookOnWhatsApp(card("2027-01-20", ""))).toBe("asks");
  expect(card("2027-01-20", "")).not.toContain("Arriving");
  expect(card("2027-01-20", "", { asked: 1 })).toContain("Arriving 20 Jan.");
});

it("both dates: the button opens WhatsApp with dates, nights and total, and the line is gone", () => {
  const html = card("2027-01-08", "2027-01-10", { asked: 1 });
  expect(bookOnWhatsApp(html)).toContain("from Jan 8, 2027 to Jan 10, 2027. (GH₵2,000/night)\nNights: 2\nTotal: GH₵4,000");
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
  setCardWhatsApp(() => {});
  expect(ctas()).toBe("asks");
});

it("the /stay pages' second button has the card's own link in its href, before any click, and follows the card", () => {
  const href = (html: string) => /<a href="([^"]*)"[^>]*>Book on WhatsApp</.exec(html)?.[1];
  const ctas = () => href(renderToStaticMarkup(createElement(StayCtas, { offer: "1 Room, 2 nights" })));
  const stays: [string, string, Parameters<typeof card>[2]][] = [
    ["2027-01-08", "2027-01-10", {}],
    ["2027-01-20", "2027-01-23", {}], // other dates
    ["2027-01-20", "2027-01-23", { tier: 1 }], // another room
    ["2027-01-20", "2027-01-23", { tier: 1, currency: "USD" }],
    ["", "", { failed: true }], // no calendar: the card's message without dates, as before
  ];
  const links = stays.map(([checkIn, checkOut, options]) => {
    const own = href(card(checkIn, checkOut, options));
    expect(own).toContain("https://wa.me/");
    expect(ctas()).toBe(own);
    return own;
  });
  expect(new Set(links).size).toBe(stays.length);
  expect(decodeURIComponent(links[0]!)).toContain("from Jan 8, 2027 to Jan 10, 2027. (GH₵2,000/night)\nNights: 2\nTotal: GH₵4,000");
});

/** Taps the "Select dates" field. Returns the states after it: is the calendar open, how often were dates asked for? */
function tapDates() {
  const find = (node: ReactNode): ReactElement<{ onClick: () => void }> | undefined => {
    for (const el of Children.toArray(node)) {
      if (!isValidElement<{ children?: ReactNode }>(el)) continue;
      const hit = "data-open-calendar" in el.props ? el : find(el.props.children);
      if (hit) return hit as ReactElement<{ onClick: () => void }>;
    }
  };
  find(tree)!.props.onClick();
  return { open: states[6], asked: states[8] };
}

it("no Paystack key: the dates field opens the calendar without the line", () => {
  card("", "");
  expect(tapDates()).toEqual({ open: true, asked: 0 });
});

describe("with the Paystack key", () => {
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "on"));

  it.each([
    ["", "", {}],
    ["2027-01-08", "", {}],
    ["2027-01-08", "2027-01-10", {}],
    ["", "", { failed: true }],
  ] as const)("no Book on WhatsApp (%j to %j, %j), in the card or under the reviews", (checkIn, checkOut, options) => {
    const html = card(checkIn, checkOut, options);
    expect(html).not.toContain("Book on WhatsApp");
    expect(html).toContain("send us a message on WhatsApp");
    expect(html.includes(">Reserve<")).toBe(!!checkOut);
    expect(renderToStaticMarkup(createElement(StayCtas, { offer: "1 Room" }))).not.toMatch(/WhatsApp|wa\.me/);
  });

  it.each([
    ["", "Pick your dates first."],
    ["2027-01-08", "Arriving 8 Jan. Now tap the day you leave."],
  ])("the dates field opens the calendar and says to pick dates (arrival %j), also when availability failed", (checkIn, line) => {
    card(checkIn, "");
    expect(tapDates()).toEqual({ open: true, asked: 1 });
    expect(card(checkIn, "", { open: true, asked: 1 })).toContain(`>${line}<`);
    expect(tapDates()).toEqual({ open: true, asked: 2 }); // a second tap keeps it open, and the line blinks again
    expect(card(checkIn, "", { open: true, asked: 1, failed: true })).toContain(`>${line}<`);
  });

  it("the help link asks a question with the picked dates, and keeps the ad's Ref line", () => {
    vi.stubGlobal("document", { cookie: "aracuya_utm=utm_source%3Dmeta%26utm_campaign%3Dsiteboard-rounds" });
    const [, text] = /wa\.me\/\d+\?text=([^"]*)"/.exec(card("2027-01-08", "2027-01-10"))!;
    expect(decodeURIComponent(text)).toBe("Hello Aracuya, I have a question.\nMy dates: Jan 8, 2027 to Jan 10, 2027\nGuests: \nRef: 101");
  });
});

it("price per person: only with the Entire House; the other rooms keep an empty line, so nothing below moves", () => {
  const each = (tier: number) => {
    picked = ["GHS", 11.6, null, tier];
    return /<p data-tier-price="each"[^>]*>([^<]*)<\/p>/.exec(
      renderToStaticMarkup(createElement(CurrencyProvider, null, createElement(BookingWidget, { perPerson: true })))
    )?.[1];
  };
  expect([0, 1, 2].map(each)).toEqual(["about GH₵334 each for 6 guests", "\u00a0", "\u00a0"]);
});
