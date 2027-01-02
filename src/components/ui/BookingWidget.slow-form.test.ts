import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CurrencyProvider } from "@/context/CurrencyContext";
import { BookingWidget, startingTier } from "./BookingWidget";

const FORM = { BookingCheckout: () => "THE FORM", WhatsAppReceived: () => "RECEIVED" };
const { load } = vi.hoisted(() => ({ load: vi.fn<() => Promise<unknown>>() }));
vi.mock("./lazy-file", () => ({ lazyFile: () => load }));

// No DOM here: states live in this list by render order and a setter only writes there; render() shows the card anew.
// Currency, rate, then the card's: ?rooms=, tapped option, check-in, check-out, calendar open, calendar failed, asked,
// free nights, step, sent, notice, form, waiting.
let states: unknown[] = [];
let next = 0;
let refs: { current: unknown }[] = []; // the card's, by render order: calendar field, card, "Pick your dates first." line, …
let nextRef = 0;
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
    useRef: (initial: unknown) => (refs[nextRef++] ??= { current: initial }),
    useEffect: (run: () => void, deps?: unknown[]) => void effects.push({ run, deps }),
    useSyncExternalStore: (_: unknown, browser: () => unknown) => browser(),
  };
});
let rendering = false;
let tree: ReactNode;
const Card = () => {
  nextRef = 0;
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
  refs = [];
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
    // Two early taps: open, not open then closed.
    const window = { location: { search: "", pathname: "/reserve" }, addEventListener() {}, __earlyTaps: ["dates", "dates"] as unknown };
    vi.stubGlobal("window", window);
    effects.find((e) => e.deps?.length === 0)!.run();
    expect(render().includes("Pick your dates first.")).toBe(paystack === "on"); // as a tap on the field says it
    expect(states[OPEN]).toBe(true);
    expect("__earlyTaps" in window).toBe(false);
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

describe.each(["on", ""])("a room tap (Paystack %j)", (paystack) => {
  const [TIER, CHECK_OUT, FAILED_TO_LOAD] = [3, 5, 7];
  const LINE = "Pick your dates first";
  const scroll = vi.fn();
  const focus = vi.fn();
  let on: Record<string, (e: unknown) => void>;
  let shown: unknown[];
  let presetPending: boolean;
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_PAYSTACK", paystack);
    scroll.mockReset();
    focus.mockReset();
    on = {};
    shown = [];
    presetPending = false;
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => f());
    vi.stubGlobal("document", { cookie: "", querySelector: () => null, addEventListener: (name: string, f: () => void) => (on[name] = f) });
  });

  /** Shows the card anew and, like React, runs the open calendar's effects when what they depend on changed. */
  function show() {
    const html = render();
    const element = { getBoundingClientRect: () => ({ top: 0 }), style: {}, scrollIntoView: scroll, contains: () => false, querySelector: () => null, querySelectorAll: () => [], focus, parentElement: { querySelector: () => (presetPending ? {} : null) } };
    for (const ref of refs.slice(0, 3)) ref.current = element;
    const now = [states[OPEN], states[8]];
    if (now.some((v, i) => v !== shown[i])) for (const e of effects) if (e.deps?.[0] === true && e.deps.length !== 4) e.run();
    shown = now;
    return html;
  }
  type Props = { children?: ReactNode; onClick: (e?: unknown) => void };
  function find(match: (props: object) => boolean, node: ReactNode = tree): Props | undefined {
    for (const el of Children.toArray(node)) {
      if (!isValidElement<Props>(el)) continue;
      const hit = match(el.props) ? el.props : find(match, el.props.children ?? null);
      if (hit) return hit;
    }
  }
  function tapRoom(rooms: number) {
    find((p) => "data-tier-rooms" in p && p["data-tier-rooms"] === rooms)!.onClick();
    return show();
  }
  function start(...args: Parameters<typeof open>) {
    open(...args);
    show();
  }

  it("without dates: picks the room and opens the calendar, with no line, scroll or focus; more taps keep it open", () => {
    start("", "");
    for (const [i, rooms] of [1, 2, 3, 1].entries()) {
      const html = tapRoom(rooms);
      expect(states[TIER], `tap ${i}`).toBe(startingTier(rooms));
      expect(html).toContain('aria-expanded="true"');
      expect(html).toContain("Select check-in date");
      expect(html).not.toContain(LINE);
    }
    expect(scroll).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });

  it("Select dates then brings the open calendar to the top, as it does today, and never closes it", () => {
    start("", "");
    tapRoom(1);
    for (const n of [1, 2]) {
      find((p) => "data-open-calendar" in p)!.onClick();
      const html = show();
      expect(states[OPEN]).toBe(true);
      expect(html.includes(LINE)).toBe(paystack === "on");
      expect(scroll).toHaveBeenCalledTimes(n);
      expect(focus).toHaveBeenCalledTimes(paystack === "on" ? n : 0);
    }
  });

  it.each([
    ["an outside tap", () => on.mousedown({ target: {} })],
    ["Escape", () => on.keydown({ key: "Escape" })],
    ["a tap on the card", () => (tree as ReactElement<Props>).props.onClick({ target: { closest: () => null } })],
  ])("closed by %s: later room taps leave it closed, and Select dates still opens it", (_, close) => {
    start("", "");
    tapRoom(1);
    close();
    show();
    expect(states[OPEN]).toBe(false);
    expect(tapRoom(2)).toContain('aria-expanded="false"');
    expect(states[TIER]).toBe(startingTier(2));
    find((p) => "data-open-calendar" in p)!.onClick();
    show();
    expect(states[OPEN]).toBe(true);
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("while the weekend preset is on its way: only picks the room, which the filled-in weekend keeps", () => {
    start("", "");
    presetPending = true;
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    vi.stubGlobal("window", { location: { search: "", pathname: "/stay/weekend" }, addEventListener: (name: string, f: () => void) => (on[name] = f) });
    effects.find((e) => e.deps?.length === 0)!.run();
    tapRoom(2);
    expect([states[TIER], states[OPEN]]).toEqual([startingTier(2), false]);
    on["aracuya:stay"]({ detail: { checkIn: "2027-11-12", checkOut: "2027-11-14" }, preventDefault() {} });
    show();
    expect([states[TIER], states[CHECK_IN], states[CHECK_OUT], states[OPEN]]).toEqual([startingTier(2), "2027-11-12", "2027-11-14", false]);
  });

  /** The page's code arrives after these taps (early-taps.ts); `marked`: the controls the inline script marked as tapped. */
  function arrive(taps: unknown, { search = "", kept = "" } = {}) {
    start("", "");
    const marked = [{ removeAttribute: vi.fn() }];
    (refs[1].current as { querySelectorAll: unknown }).querySelectorAll = () => marked;
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => (k === "aracuya_stay" ? kept || null : null), setItem() {}, removeItem() {} });
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    vi.stubGlobal("window", { location: { search, pathname: "/stay/groups" }, addEventListener() {}, __earlyTaps: taps });
    for (const e of effects.filter((e) => e.deps?.length === 0)) e.run();
    render(); // the tapped room goes on the card one render later, as a kept room does
    for (const e of effects.filter((e) => e.deps?.length === 1 && typeof e.deps[0] === "number")) e.run();
    expect(marked[0].removeAttribute).toHaveBeenCalledWith("data-early");
    return show();
  }

  it("a room tapped before the page's code: chosen and the calendar open, as by the same tap later", () => {
    const html = arrive(["2", "1"]);
    expect([states[TIER], states[OPEN]]).toEqual([startingTier(1), true]);
    expect(html).not.toContain(LINE);
    expect(scroll).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });

  it("a room, then Select dates, before the page's code: both, and the calendar comes to the top as for the field", () => {
    const html = arrive(["2", "dates", "dates"]);
    expect([states[TIER], states[OPEN]]).toEqual([startingTier(2), true]);
    expect(html.includes(LINE)).toBe(paystack === "on");
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("an early room tap with dates in the address, or while the weekend preset is on its way: the room, no calendar", () => {
    arrive(["1"], { search: "?checkin=2027-11-12&checkout=2027-11-14" });
    expect([states[TIER], states[OPEN], states[CHECK_IN]]).toEqual([startingTier(1), false, "2027-11-12"]);
    presetPending = true;
    arrive(["1"]);
    expect([states[TIER], states[OPEN]]).toEqual([startingTier(1), false]);
  });

  it("an early room tap with a stay kept from another page: the tapped room, and no calendar, scroll or focus", () => {
    arrive(["1"], { kept: JSON.stringify({ rooms: 2, checkIn: "2027-11-12", checkOut: "2027-11-14" }) });
    expect([states[TIER], states[OPEN]]).toEqual([startingTier(1), false]);
    expect(scroll).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });

  it("the card itself tapped before the page's code, once or more: the calendar open and at the top, as by a tap on the field", () => {
    for (const taps of [["card"], ["card", "card"], ["card", "card", "card"]]) {
      scroll.mockReset();
      const html = arrive(taps);
      expect([states[TIER], states[OPEN]], JSON.stringify(taps)).toEqual([null, true]);
      expect(html).not.toContain(LINE); // a card tap does not ask for dates, as on a ready page
      expect(scroll).toHaveBeenCalledTimes(1);
    }
  });

  it("the card, then a control (or the other way round), before the page's code: the control's own answer, and the calendar open", () => {
    expect(arrive(["card", "dates"]).includes(LINE)).toBe(paystack === "on");
    expect(states[OPEN]).toBe(true);
    for (const taps of [["card", "1"], ["1", "card"]]) {
      scroll.mockReset();
      arrive(taps);
      expect([states[TIER], states[OPEN]], JSON.stringify(taps)).toEqual([startingTier(1), true]);
      expect(scroll).toHaveBeenCalledTimes(1);
    }
  });

  it.each(["card", "dates"])("%s tapped early while the weekend preset is on its way: the field waits, then the calendar opens with the weekend on the card", (tap) => {
    // `weekend`: the preset found one; without, or when it never ends (6 s), the calendar opens as on any other page.
    for (const end of ["weekend", "none", "never"]) {
      start("", "");
      presetPending = true;
      const cleared: string[] = [];
      (refs[1].current as { querySelectorAll: unknown }).querySelectorAll = (q: string) => (cleared.push(q), []);
      let presetEnded = () => {};
      let sixSeconds = () => {};
      vi.stubGlobal("MutationObserver", class { constructor(f: () => void) { presetEnded = f; } observe() {} disconnect() {} });
      vi.stubGlobal("setTimeout", (f: () => void, ms: number) => (ms === 6000 && (sixSeconds = f), 0));
      vi.stubGlobal("clearTimeout", () => {});
      vi.stubGlobal("sessionStorage", { getItem: () => null, setItem() {}, removeItem() {} });
      vi.stubGlobal("window", { location: { search: "", pathname: "/stay/weekend" }, addEventListener: (name: string, f: () => void) => (on[name] = f), __earlyTaps: [tap] });
      effects.find((e) => e.deps?.length === 0)!.run();
      render();
      expect([states[OPEN], cleared], end).toEqual([false, ["[data-tier-rooms][data-early]"]]); // the field still says "Opening…"
      presetEnded(); // something else changed next to the card: the preset is still on its way
      expect(states[OPEN], end).toBe(false);
      // Taps on the field, the card and "Book on WhatsApp" while it still says "Opening…": nothing, it opens by itself.
      for (let taps = 0; taps < 3; taps++) {
        find((p) => "data-open-calendar" in p)!.onClick();
        find((p) => "data-booking-card" in p)!.onClick({ target: { closest: () => null } });
        find((p) => (p as Props).children === "Book on WhatsApp" && "onClick" in p)?.onClick();
        render();
        expect([states[OPEN], render().includes(LINE)], end).toEqual([false, false]);
      }
      tapRoom(2); // a room tap in the wait still picks the room
      expect([states[TIER], states[OPEN]], end).toEqual([startingTier(2), false]);
      (refs[1].current as { querySelectorAll: unknown }).querySelectorAll = (q: string) => (cleared.push(q), []); // the card shown anew
      if (end === "weekend") on["aracuya:stay"]({ detail: { checkIn: "2027-11-12", checkOut: "2027-11-14" }, preventDefault() {} });
      if (end === "never") sixSeconds();
      else {
        presetPending = false;
        presetEnded();
      }
      (refs[1].current as { querySelectorAll: unknown }).querySelectorAll = () => [];
      const html = show();
      expect([states[CHECK_IN], states[CHECK_OUT], states[OPEN]], end).toEqual(end === "weekend" ? ["2027-11-12", "2027-11-14", true] : ["", "", true]);
      expect(cleared, end).toContain("[data-early]");
      expect(html.includes(LINE), end).toBe(end !== "weekend" && tap === "dates" && paystack === "on");
    }
  });

  it("no early tap, or one that is not a control: the card as it loads", () => {
    for (const taps of [undefined, [], ["reserve", "7"]]) {
      arrive(taps);
      expect([states[TIER], states[OPEN]], JSON.stringify(taps)).toEqual([null, false]);
    }
    expect(scroll).not.toHaveBeenCalled();
  });

  it("the weekends strip arrives after the calendar came to the top: the field follows the taller header, until the guest touches the page", () => {
    const header = { offsetHeight: 72 };
    let grown = () => {};
    const stops: Record<string, () => void> = {};
    vi.stubGlobal("ResizeObserver", class { constructor(f: () => void) { grown = f; } observe() {} disconnect() { grown = () => {}; } });
    vi.stubGlobal("setTimeout", () => 0);
    vi.stubGlobal("window", { location: { search: "" }, addEventListener: (name: string, f: () => void) => (stops[name] = f), removeEventListener() {} });
    vi.stubGlobal("document", { cookie: "", querySelector: (q: string) => (q === "header" ? header : null), addEventListener() {} });
    start("", "");
    find((p) => "data-open-calendar" in p)!.onClick();
    show();
    const field = refs[0].current as { style: { scrollMarginTop?: string }; querySelector: unknown };
    field.querySelector = () => ({}); // the calendar is open
    expect([scroll.mock.calls.length, field.style.scrollMarginTop]).toEqual([1, "80px"]);
    grown(); // the observer's first call: same height, nothing moves
    expect(scroll).toHaveBeenCalledTimes(1);
    header.offsetHeight = 148;
    grown();
    expect([scroll.mock.calls.length, field.style.scrollMarginTop]).toEqual([2, "156px"]);
    stops.touchstart();
    header.offsetHeight = 200;
    grown();
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("no free weekend to fill in: the next room tap opens the calendar", () => {
    start("", "");
    presetPending = true;
    tapRoom(2);
    presetPending = false;
    tapRoom(1);
    expect(states[OPEN]).toBe(true);
  });

  it("with dates picked, or a calendar that cannot load: only picks the room", () => {
    start();
    tapRoom(1);
    expect([states[TIER], states[OPEN], states[CHECK_OUT]]).toEqual([startingTier(1), false, "2027-11-11"]);
    start("", "");
    states[FAILED_TO_LOAD] = true;
    show();
    tapRoom(1);
    expect([states[TIER], states[OPEN]]).toEqual([startingTier(1), false]);
  });
});
