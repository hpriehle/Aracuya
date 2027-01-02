// Under the price the card says what the chosen option is, and a room tap that opens the calendar below the screen brings it up.

import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CurrencyProvider } from "@/context/CurrencyContext";
import { BookingWidget } from "./BookingWidget";

vi.mock("./lazy-file", () => ({ lazyFile: () => () => new Promise(() => {}) }));

// No DOM here, as in BookingWidget.keep-stay.test.ts: states and refs live in these lists by render order.
let states: unknown[] = [];
let refs: { current: unknown }[] = [];
let nextState = 0;
let nextRef = 0;
let effects: { run: () => void; deps?: unknown[] }[] = [];
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const i = nextState++;
      if (!(i in states)) states[i] = typeof initial === "function" ? initial() : initial;
      return [states[i], (v: unknown) => void (states[i] = typeof v === "function" ? (v as (p: unknown) => unknown)(states[i]) : v)];
    },
    useRef: (initial: unknown) => (refs[nextRef++] ??= { current: initial }),
    useEffect: (run: () => void, deps?: unknown[]) => void effects.push({ run, deps }),
    useLayoutEffect: () => {},
    useSyncExternalStore: (_: unknown, browser: () => unknown) => browser(),
  };
});
let perPerson = false;
let tree: ReactNode;
const Card = () => {
  nextRef = 0; // the card's own: the dates field first
  effects = [];
  return (tree = BookingWidget({ perPerson }));
};
function render() {
  nextState = 0;
  return renderToStaticMarkup(createElement(CurrencyProvider, null, createElement(Card) as ReactElement));
}
type Props = Record<string, unknown> & { children?: ReactNode };
function find(has: (props: Props) => boolean, node: ReactNode = tree): Props | undefined {
  for (const el of Children.toArray(node)) {
    if (!isValidElement<Props>(el)) continue;
    if (has(el.props)) return el.props;
    const inner = find(has, el.props.children ?? null);
    if (inner) return inner;
  }
}
const [TIER, CHECK_IN, CHECK_OUT, OPEN] = [3, 4, 5, 6];
const tap = (has: (props: Props) => boolean) => (find(has)!.onClick as () => void)();
const tapRoom = (rooms: number) => tap((p) => p["data-tier-rooms"] === rooms);

const scrollBy = vi.fn();
let reducedMotion = false;
/** Opens a page with the card on a screen this high; the second week of an open calendar ends at `twoWeeksBottom`. */
function visit(screenHeight: number, twoWeeksBottom: number) {
  states = ["GHS", 11.6];
  refs = [];
  vi.stubGlobal("window", { location: { search: "", pathname: "/reserve" }, innerHeight: screenHeight, scrollBy, matchMedia: () => ({ matches: reducedMotion }) });
  render();
  const cells = Array.from({ length: 35 }, (_, i) => ({ getBoundingClientRect: () => ({ bottom: i === 13 ? twoWeeksBottom : 0 }) }));
  refs[0].current = { getBoundingClientRect: () => ({ top: 0 }), querySelectorAll: (sel: string) => (sel === ".aspect-square" ? cells : []) };
}
/** The effect that follows an opened calendar (calendar open, taps without dates, the scroll to the dates field). */
function afterOpen() {
  render();
  effects.find((e) => e.deps?.length === 3 && e.deps[0] === true && typeof e.deps[2] === "function")?.run();
}
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "");
  perPerson = false;
  reducedMotion = false;
  scrollBy.mockReset();
  vi.stubGlobal("document", { cookie: "" });
  vi.stubGlobal("requestAnimationFrame", () => 0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the line under the price", () => {
  /** The lines in the card, and the one that shows. */
  const lines = (html: string) => {
    const all = [...html.matchAll(/<span data-tier-sleeps="\d" class="([^"]*)">([^<]*)<\/span>/g)];
    return { all: all.length, shown: all.filter((m) => !m[1].includes("invisible")).map((m) => m[2]) };
  };
  it("says what the chosen option is and changes with it; the others keep their room in the same cell", () => {
    visit(800, 0);
    expect(lines(render())).toEqual({ all: 3, shown: ["Sleeps 6 · all 3 bedrooms, the villa to yourselves"] });
    tapRoom(2);
    expect(lines(render())).toEqual({ all: 3, shown: ["Sleeps 4 · 2 bedrooms"] });
    tapRoom(1);
    expect(lines(render())).toEqual({ all: 3, shown: ["Sleeps 2 · 1 bedroom"] });
    expect(render()).toMatch(/\/ night<\/span><\/p><p class="[^"]*\bgrid\b[^"]*">(<span data-tier-sleeps="\d" class="col-start-1 row-start-1[^"]*">[^<]*<\/span>){3}<\/p>/);
  });
  it("on the groups card it stands above the price per person, which stays", () => {
    perPerson = true;
    visit(800, 0);
    expect(render()).toMatch(/the villa to yourselves<\/span>(<span[^>]*invisible[^>]*>[^<]*<\/span>){2}<\/p><p data-tier-price="each"[^>]*>about GH₵334 each for 6 guests<\/p>/);
    tapRoom(1);
    expect(lines(render()).shown).toEqual(["Sleeps 2 · 1 bedroom"]);
    expect(render()).toMatch(/<p data-tier-price="each"[^>]*>\u00a0<\/p>/);
  });
});

describe("a room tap that opens the calendar", () => {
  it("below the screen: the page moves just far enough for its first two weeks", () => {
    visit(560, 700);
    tapRoom(2);
    expect(states[OPEN]).toBe(true);
    afterOpen();
    expect(scrollBy.mock.calls).toEqual([[{ top: 140, behavior: "smooth" }]]);
  });
  it("at once for a guest who asked for less motion", () => {
    reducedMotion = true;
    visit(640, 700);
    tapRoom(1);
    afterOpen();
    expect(scrollBy.mock.calls).toEqual([[{ top: 60, behavior: "auto" }]]);
  });
  it("already on screen (desktop, tall phones): nothing moves", () => {
    visit(800, 700);
    tapRoom(1);
    afterOpen();
    expect(scrollBy).not.toHaveBeenCalled();
  });
  it("only the tap that opened it: a second room tap, and the calendar opened by the dates button, move nothing here", () => {
    visit(560, 700);
    tapRoom(2);
    afterOpen();
    tapRoom(1);
    afterOpen();
    expect(scrollBy).toHaveBeenCalledTimes(1);
    visit(560, 700);
    tap((p) => "data-open-calendar" in p);
    expect(states[OPEN]).toBe(true);
    afterOpen();
    expect(scrollBy).toHaveBeenCalledTimes(1);
  });
  it("with dates on the card, or a room that was not tapped (page load, a link): no calendar, nothing moves", () => {
    visit(560, 700);
    afterOpen();
    states[TIER] = 2; // as ?rooms= or a kept room puts it there
    afterOpen();
    states[CHECK_IN] = "2031-03-07";
    states[CHECK_OUT] = "2031-03-09";
    render();
    tapRoom(2);
    expect(states[OPEN]).toBe(false);
    afterOpen();
    expect(scrollBy).not.toHaveBeenCalled();
  });
});
