import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BookingWidget } from "@/components/ui/BookingWidget";
import { rooms } from "@/data/rooms";
import ReservePage from "@/app/reserve/page";
import StayPage from "@/app/stay/[audience]/page";
import { RoomPhotoRow } from "./RoomPhotoRow";

const Lightbox = () => null;
const { load } = vi.hoisted(() => ({ load: vi.fn<() => Promise<unknown>>() }));
vi.mock("@/components/ui/lazy-file", () => ({ lazyFile: () => load }));
vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ formatPrice: (n: number) => `GH₵${n}` }) }));

// No DOM here: while `own` is on, states and effects live in these lists by render order, and show() renders anew.
let own = false;
let states: unknown[] = [];
let next = 0;
let effects: { run: () => void | (() => void); deps?: unknown[] }[] = [];
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      if (!own) return react.useState(initial);
      const i = next++;
      if (!(i in states)) states[i] = initial;
      return [states[i], (v: unknown) => void (states[i] = typeof v === "function" ? v(states[i]) : v)];
    },
    useEffect: (run: () => void, deps?: unknown[]) => void (own && effects.push({ run, deps })),
    useLayoutEffect: () => {},
    useCallback: (f: unknown) => f,
    useContext: (context: { _currentValue: unknown }) => (own ? context._currentValue : react.useContext(context as never)),
    useRef: (current: unknown) => ({ current }),
    useSyncExternalStore: (_: unknown, browser: () => unknown, server: () => unknown) => (own ? browser() : server()),
  };
});

type Props = Record<string, unknown> & { children?: ReactNode };
function find(node: ReactNode, test: (el: ReactElement<Props>) => boolean): ReactElement<Props>[] {
  return Children.toArray(node).flatMap((el) =>
    isValidElement<Props>(el) ? [...(test(el) ? [el] : []), ...find(el.props.children, test)] : []
  );
}
const room = rooms[0];
const photos = [room.images.hero, ...room.images.gallery];
let listeners: Record<string, (e: unknown) => void>;
let stop: void | (() => void);
/** Renders the row and runs its effect, as a browser would after every change. */
function show() {
  stop?.();
  [next, effects] = [0, []];
  const tree = RoomPhotoRow({ room });
  const stops = effects.map((e) => e.run());
  stop = () => stops.forEach((f) => f?.());
  return {
    tree,
    thumbs: find(tree, (el) => el.type === "button") as ReactElement<Props & { onClick: () => void }>[],
    viewer: find(tree, (el) => el.type === Lightbox)[0]?.props as { images: string[]; initialIndex: number; onClose: () => void } | undefined,
  };
}
const settle = () => new Promise((done) => setTimeout(done));
async function tap(i: number) {
  show().thumbs[i].props.onClick();
  await settle();
}

beforeEach(() => {
  [own, states, listeners, stop] = [true, [], {}, undefined];
  vi.stubGlobal("document", { readyState: "complete" });
  load.mockReset().mockResolvedValue({ Lightbox });
  vi.stubGlobal("window", {
    location: { search: "", pathname: "/reserve" },
    addEventListener: (name: string, f: () => void) => (listeners[name] = f),
    removeEventListener: (name: string) => delete listeners[name],
  });
});
afterEach(() => vi.unstubAllGlobals());

it("shows the photos and alt texts of rooms.ts, in order, and loads no viewer before a tap", () => {
  show(); // its effect finds the page loaded
  const { tree } = show();
  vi.unstubAllGlobals(); // from here as on the server
  const html = renderToStaticMarkup(tree);
  const alts = [...html.matchAll(/<button type="button" aria-label="([^"]*)"[^>]*><img alt="\1"/g)].map((m) => m[1].replaceAll("&#x27;", "'"));
  expect(alts).toEqual(room.images.alts);
  expect(alts).toHaveLength(photos.length);
  const order = photos.map((src) => html.indexOf(encodeURIComponent(src)));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order).not.toContain(-1);
  expect(html.match(/loading="lazy"/g)).toHaveLength(photos.length);
  expect(html.replace(/<[^>]*>/g, "")).toBe(""); // no words of its own
  expect(load).not.toHaveBeenCalled();
});

it.each(["load", "scroll"])("asks for no photo before the page has loaded or is scrolled (%s), and the buttons have their names already", (event) => {
  vi.stubGlobal("document", { readyState: "interactive" });
  show();
  const before = show().thumbs;
  expect(before.map((b) => b.props["aria-label"])).toEqual(room.images.alts);
  expect(before.every((b) => !b.props.children)).toBe(true);
  listeners[event]({});
  expect(show().thumbs.every((b) => b.props.children)).toBe(true);
});

it.each(photos.map((_, i) => i))("a tap on photo %i opens the viewer on it, and closing ends at the row again", async (i) => {
  await tap(i);
  const { viewer } = show();
  expect(viewer).toMatchObject({ images: photos, initialIndex: i });
  viewer!.onClose();
  expect(show().viewer).toBeUndefined();
});

it("Escape closes the viewer and goes no further, so the card's calendar stays open", async () => {
  await tap(1);
  expect(show().viewer).toBeDefined();
  const stopPropagation = vi.fn();
  listeners.keydown({ key: "ArrowRight", stopPropagation });
  expect(stopPropagation).not.toHaveBeenCalled(); // next and previous are the viewer's own
  listeners.keydown({ key: "Escape", stopPropagation });
  expect(stopPropagation).toHaveBeenCalledOnce();
  expect(show().viewer).toBeUndefined();
  expect(listeners).toEqual({}); // closed: Escape is the card's again
});

it("a tap elsewhere while the viewer is on its way takes the first one back", async () => {
  show().thumbs[2].props.onClick();
  expect(show().thumbs[2].props["aria-busy"]).toBe(true);
  listeners.click({});
  await settle();
  expect(show().viewer).toBeUndefined();
});

it("a viewer that fails to load leaves the row as it was, and the next tap asks again", async () => {
  load.mockRejectedValueOnce(new Error());
  await tap(0);
  expect(show().thumbs[0].props["aria-busy"]).toBeUndefined();
  await tap(0);
  expect(show().viewer?.initialIndex).toBe(0);
});

it("taps on the row and in the viewer leave the card's open calendar open; a tap elsewhere closes it", async () => {
  await tap(0);
  const wrap = show().tree as ReactElement<Props>;
  expect(wrap.props["data-stay-ctas"]).toBe(true); // around the thumbnails and the viewer
  expect(find(wrap, (el) => el.type === Lightbox)).toHaveLength(1);

  // The card's own outside-tap handler, with its calendar open.
  [states, next, effects] = [[null, null, "2027-02-12", "2027-02-14", true], 0, []];
  const on: Record<string, (e: unknown) => void> = {};
  vi.stubGlobal("document", { cookie: "", addEventListener: (name: string, f: () => void) => (on[name] = f) });
  const card = BookingWidget({}) as ReactElement<Props>;
  const field = find(card, (el) => "ref" in el.props && el.props.className === "relative")[0];
  (field.props.ref as { current: unknown }).current = { contains: () => false };
  effects.find((e) => String(e.run).includes("mousedown"))!.run();
  const target = (marks: string[]) => ({ target: { closest: (s: string) => (marks.includes(s) ? {} : null) } });
  on.mousedown(target(["[data-stay-ctas]"]));
  expect(states.slice(2, 5)).toEqual(["2027-02-12", "2027-02-14", true]);
  on.mousedown(target([]));
  expect(states[4]).toBe(false);
});

it.each(["couples", "groups", "weekend", "reserve"])("%s has the row once, right below the booking card", async (name) => {
  own = false;
  vi.unstubAllGlobals();
  const page = name === "reserve" ? ReservePage() : StayPage({ params: Promise.resolve({ audience: name }) });
  const html = renderToStaticMarkup(await page);
  const row = html.indexOf(`aria-label="${room.images.alts[0]}"`);
  expect(html).not.toMatch(/rooms%2Fsuite/); // no thumbnail in the first screen's HTML
  expect(row).toBeGreaterThan(html.indexOf("data-open-calendar=\"true\""));
  expect(html.split(`aria-label="${room.images.alts[1]}"`)).toHaveLength(2);
  if (name !== "reserve") expect(row).toBeLessThan(html.indexOf("Why stay here"));
});
