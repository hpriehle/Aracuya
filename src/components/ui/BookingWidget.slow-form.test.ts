import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CurrencyProvider } from "@/context/CurrencyContext";
import { BookingWidget } from "./BookingWidget";

const FORM = { BookingCheckout: () => "THE FORM", WhatsAppReceived: () => "RECEIVED" };
const { load } = vi.hoisted(() => ({ load: vi.fn<() => Promise<unknown>>() }));
vi.mock("./lazy-file", () => ({ lazyFile: () => load }));

// No DOM here: states live in this list by render order and a setter only writes there; render() shows the card anew.
// Currency, rate, then the card's: ?rooms=, tapped option, check-in, check-out, calendar open, calendar failed, asked,
// free nights, step, sent, notice, form, waiting.
let states: unknown[] = [];
let next = 0;
let effects: { run: () => void; deps?: unknown[] }[] = [];
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const i = next++;
      if (!(i in states)) states[i] = initial;
      const [value, set] = react.useState(states[i]); // React's own setter too, so setting while rendering renders again
      return [value, (v: unknown) => {
        states[i] = typeof v === "function" ? (v as (p: unknown) => unknown)(states[i]) : v;
        if (rendering) set(() => states[i]);
      }];
    },
    useEffect: (run: () => void, deps?: unknown[]) => void effects.push({ run, deps }),
    useSyncExternalStore: (_: unknown, browser: () => unknown) => browser(),
  };
});
let rendering = false;
let tree: ReactNode;
const Card = () => {
  next = 2; // a render started over by a setter reads the card's states again, not the provider's
  effects = [];
  return (tree = BookingWidget({}));
};
const [CHECK_IN, OPEN, SENT] = [4, 6, 11];
function render() {
  next = 0;
  rendering = true;
  const html = renderToStaticMarkup(createElement(CurrencyProvider, null, createElement(Card) as ReactElement));
  rendering = false;
  return html;
}
/** Runs the effect that fetches ahead (the one that depends on [calendarOpen, checkIn, checkOut, sent]). */
const fetchAhead = () => effects.find((e) => e.deps?.length === 4)!.run();
const settle = () => new Promise((done) => setTimeout(done));
function reserveButton(node: ReactNode = tree): { onClick: () => void } | undefined {
  for (const el of Children.toArray(node)) {
    if (!isValidElement<{ children?: ReactNode; onClick: () => void }>(el)) continue;
    if (el.type === "button" && /^(Reserve|Opening…)$/.test(String(el.props.children))) return el.props;
    const inner = reserveButton(el.props.children ?? null);
    if (inner) return inner;
  }
}
const FAILED = "The form didn&#x27;t load. Check your connection and tap Reserve again.";
const sentRequest = { url: "https://wa.me/1", stay: "", total: "" };

function open(checkIn = "2027-11-09", checkOut = "2027-11-11", { calendar = false, sent = null as unknown } = {}) {
  states = ["GHS", 11.6, null, null, checkIn, checkOut, calendar, false, 0, { "2027-11-09": 3, "2027-11-10": 3 }, "select", sent];
  return render();
}
let land: (form: unknown) => void;
let fail: () => void;
beforeEach(() => {
  load.mockReset().mockImplementation(() => new Promise((resolve, reject) => ([land, fail] = [resolve, () => reject(new Error())])));
  vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "on");
  vi.stubGlobal("document", { cookie: "" });
  vi.stubGlobal("window", { location: { search: "" } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("a visitor who only looks fetches nothing; an open calendar, a day or a sent request does", () => {
  const cases: [Parameters<typeof open>, number][] = [
    [["", ""], 0],
    [["", "", { calendar: true }], 1],
    [["2027-11-09", ""], 1],
    [["2027-11-09", "2027-11-11"], 1],
    [["", "", { sent: sentRequest }], 1],
  ];
  for (const [args, times] of cases) {
    load.mockClear();
    open(...args);
    fetchAhead();
    expect(load, JSON.stringify(args)).toHaveBeenCalledTimes(times);
  }
});

it("with the file here, one tap opens the form", async () => {
  open();
  fetchAhead();
  land(FORM);
  await settle();
  render();
  load.mockClear();
  reserveButton()!.onClick();
  expect(render()).toContain("THE FORM");
  expect(load).not.toHaveBeenCalled();
});

it("a tap before the file: the button says so, keeps its name for the trackers, and the form opens by itself", async () => {
  expect(open()).not.toContain("aria-busy");
  reserveButton()!.onClick();
  const html = render();
  expect(html).toMatch(/<button[^>]*aria-busy="true"[^>]*aria-label="Reserve"[^>]*>Opening…</);
  load.mockImplementation(() => Promise.resolve(FORM));
  reserveButton()!.onClick(); // one more tap
  await settle();
  expect(render()).toContain("THE FORM");
});

it("the file fails: the card stays with one plain line, and the next tap opens the form", async () => {
  open();
  reserveButton()!.onClick();
  render();
  fail();
  await settle();
  const html = render();
  expect(html).toContain(FAILED);
  expect(html).toContain("Nov 9 — Nov 11");
  expect(html).toMatch(/>Reserve<\/button>/);
  reserveButton()!.onClick();
  expect(render()).not.toContain(FAILED);
  land(FORM);
  await settle();
  expect(render()).toContain("THE FORM");
});

it("a failed fetch-ahead is silent", async () => {
  open();
  fetchAhead();
  fail();
  await settle();
  expect(render()).not.toContain(FAILED);
});

it.each([["another arrival", CHECK_IN, "2027-11-10"], ["the calendar opened", OPEN, true]])("%s while it is on its way: the form stays away", async (_, i, value) => {
  open();
  reserveButton()!.onClick();
  render();
  states[i as number] = value;
  render();
  land(FORM);
  await settle();
  expect(render()).not.toContain("THE FORM");
});

it("a guest back with a sent request sees the card until the file is here, also when it fails", async () => {
  expect(open(undefined, undefined, { sent: sentRequest })).toContain("Nov 9 — Nov 11");
  fetchAhead();
  fail();
  await settle();
  expect(render()).toContain("Nov 9 — Nov 11");
  expect(states[SENT]).toBe(sentRequest);
  fetchAhead();
  land(FORM);
  await settle();
  expect(render()).toContain("RECEIVED");
});

/** The "Select dates" field: taps it n times, with the card shown anew after each. Returns after every tap: is the calendar open? */
function tapDates(n: number) {
  const field = (node: ReactNode): { onClick: () => void } | undefined => {
    for (const el of Children.toArray(node)) {
      if (!isValidElement<{ children?: ReactNode; onClick: () => void }>(el)) continue;
      const hit = "data-open-calendar" in el.props ? el.props : field(el.props.children);
      if (hit) return hit;
    }
  };
  return Array.from({ length: n }, () => {
    field(tree)!.onClick();
    expect(render()).toContain(`aria-expanded="${states[OPEN]}"`);
    return states[OPEN];
  });
}

describe.each(["on", ""])("tapping Select dates again (Paystack %j)", (paystack) => {
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_PAYSTACK", paystack));

  it.each([["", 2], ["", 5], ["", 13], ["2027-11-09", 2], ["2027-11-09", 5], ["2027-11-09", 13]] as const)("arrival %j, %i taps: open after every one", (checkIn, n) => {
    open(checkIn, "");
    expect(tapDates(n)).toEqual(Array(n).fill(true));
    expect(states[CHECK_IN]).toBe(checkIn);
  });

  it("both dates picked: opens and closes, as before", () => {
    open();
    expect(tapDates(5)).toEqual([true, false, true, false, true]);
  });

  it("a tap before the page's code arrived opens it, and the next taps keep it open", () => {
    open("", "");
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    vi.stubGlobal("window", { location: { search: "", pathname: "/reserve" }, addEventListener() {}, __openCalendar: 1 });
    effects.find((e) => e.deps?.length === 0)!.run();
    render();
    expect(states[OPEN]).toBe(true);
    expect(tapDates(2)).toEqual([true, true]);
  });

  it.each([["", ""], ["2027-11-09", ""], ["2027-11-09", "2027-11-11"]])("Escape closes it, another key does not (%j to %j)", (checkIn, checkOut) => {
    for (const key of ["Escape", "a"]) {
      open(checkIn, checkOut, { calendar: true });
      const on: Record<string, (e: unknown) => void> = {};
      vi.stubGlobal("document", { cookie: "", addEventListener: (name: string, f: () => void) => (on[name] = f) });
      effects.find((e) => e.deps?.length === 1 && e.deps[0] === true)!.run();
      on.keydown({ key });
      expect(states[OPEN]).toBe(key !== "Escape");
    }
  });
});
