// The room and dates a guest chose on one booking card are on the card of the next page they open in the same tab.

import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CurrencyProvider } from "@/context/CurrencyContext";
import { STAY_EVENT } from "@/lib/booking/availability";
import { type SentRequest, saveSentRequest } from "@/lib/booking/whatsapp";
import { rooms } from "@/data/rooms";
import { BookingWidget } from "./BookingWidget";

vi.mock("./lazy-file", () => ({ lazyFile: () => () => new Promise(() => {}) }));

// No DOM here, as in BookingWidget.slow-form.test.ts: states live in this list by render order, a setter only writes
// there, render() shows the card anew. Currency, rate, then the card's: ?rooms=, tapped option, check-in, check-out, calendar open.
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
      const [value, set] = react.useState(states[i]);
      return [value, (v: unknown) => {
        states[i] = typeof v === "function" ? (v as (p: unknown) => unknown)(states[i]) : v;
        if (rendering) set(() => states[i]);
      }];
    },
    useEffect: (run: () => void, deps?: unknown[]) => void effects.push({ run, deps }),
    useLayoutEffect: (run: () => void) => void effects.push({ run, deps: ["layout"] }),
    useSyncExternalStore: (_: unknown, browser: () => unknown) => browser(),
  };
});
let rendering = false;
let tree: ReactNode;
let fromUrl = true;
let perPerson = false;
const Card = () => {
  next = 2;
  effects = [];
  return (tree = BookingWidget({ fromUrl, perPerson }));
};
const [TIER, CHECK_IN, CHECK_OUT, OPEN] = [3, 4, 5, 6];
let commits: string[] = []; // every render of the page being visited, in order
function render() {
  next = 0;
  rendering = true;
  const html = renderToStaticMarkup(createElement(CurrencyProvider, null, createElement(Card) as ReactElement));
  rendering = false;
  commits.push(html);
  return html;
}
const settle = () => new Promise((done) => setTimeout(done));

type Props = Record<string, unknown> & { children?: ReactNode };
function find(has: (props: Props) => boolean, node: ReactNode = tree): Props | undefined {
  for (const el of Children.toArray(node)) {
    if (!isValidElement<Props>(el)) continue;
    if (has(el.props)) return el.props;
    const inner = find(has, el.props.children ?? null);
    if (inner) return inner;
  }
}

const KEY = "aracuya_stay";
const WEEKEND = { checkIn: "2031-03-07", checkOut: "2031-03-09" };
const OTHER = { checkIn: "2031-03-14", checkOut: "2031-03-16" };
let store: Map<string, string>;
let free: Record<string, number> | null; // what /api/availability answers for the nights it is asked; null: it fails
let on: Record<string, (e?: unknown) => void>;
let asked: string[];
const scrolled = vi.fn();
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "on");
  store = new Map();
  free = {};
  on = {};
  asked = [];
  fromUrl = true;
  perPerson = false;
  scrolled.mockReset();
  vi.stubGlobal("document", { cookie: "" });
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    const [, start, end] = /start=([\d-]+)&end=([\d-]+)/.exec(url)!;
    if (!free) throw new Error("offline");
    const nights: Record<string, number> = {};
    for (let d = new Date(start + "T00:00:00Z"); d.toISOString().slice(0, 10) <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      const night = d.toISOString().slice(0, 10);
      nights[night] = free[night] ?? 3;
    }
    return { json: async () => ({ nights, totalRooms: 3 }) };
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Opens a page with a booking card in this tab: first render, the effects that run once, the answers, the card after them. */
async function visit(search = "", pathname = "/reserve") {
  states = ["GHS", 11.6];
  commits = [];
  vi.stubGlobal("window", {
    location: { search, pathname },
    history: { replaceState() {} },
    addEventListener: (name: string, f: () => void) => (on[name] = f),
    removeEventListener() {},
    scrollTo: scrolled,
  });
  render();
  for (const e of effects.filter((e) => e.deps?.length === 0 || e.deps?.[0] === "layout")) e.run();
  render();
  // The kept room goes on one render after ?rooms= (the only effect that depends on one number), before any answer.
  effects.find((e) => e.deps?.length === 1 && typeof e.deps[0] === "number")?.run();
  await settle();
  const html = render();
  // The card's own look at the nights of dates that did not come through the calendar.
  effects.find((e) => e.deps?.length === 3 && typeof e.deps[2] === "object")!.run();
  await settle();
  keepRoom();
  return html === render() ? html : render();
}
/** The effect that follows the tapped option, chosen dates and the card's room (the only one whose third dependency is a number). */
function keepRoom() {
  render();
  effects.find((e) => e.deps?.length === 3 && typeof e.deps[2] === "number")?.run();
}
const shown = (html: string) => ({
  room: /data-tier-selected="true"[^>]*>([^<]*)</.exec(html)?.[1],
  dates: /data-open-calendar[^>]*><span>([^<]*)</.exec(html)?.[1],
  total: /<span class="text-(?:cream|black)">([^<]*)<\/span><\/p>/.exec(html)?.[1],
  reserve: />Reserve</.test(html) ? (/<button[^>]*disabled=""[^>]*>Reserve</.test(html) ? "disabled" : "yes") : "no",
});
const EMPTY = { room: "Entire House", dates: "Select dates", total: undefined, reserve: "no" };
function tapRoom(rooms: number) {
  (find((p) => p["data-tier-rooms"] === rooms)!.onClick as () => void)();
  keepRoom();
}
/** The guest picks both days in the card's calendar. */
function pickInCalendar({ checkIn, checkOut }: typeof WEEKEND) {
  states[OPEN] = true;
  render();
  const calendar = find((p) => "onSelectCheckIn" in p) as { onSelectCheckIn: (d: string) => void; onSelectCheckOut: (d: string) => void };
  calendar.onSelectCheckIn(checkIn);
  calendar.onSelectCheckOut("");
  calendar.onSelectCheckOut(checkOut);
  states[OPEN] = false;
  keepRoom();
}
/** The weekend strip hands the card a stay: after a tap on its button, or (the weekend page's own first stay) without one. */
async function stripStay(stay: typeof WEEKEND, { tapped = true } = {}) {
  if (tapped) on.click?.(); // the card listens for the tap only since it keeps stays
  on[STAY_EVENT]({ detail: stay, preventDefault() {} });
  await settle();
  keepRoom();
  return render();
}

describe("chosen on one page, still chosen on the next", () => {
  it("the weekend strip's stay on /stay/groups is on /reserve, with its total and Reserve", async () => {
    await visit("", "/stay/groups");
    const there = shown(await stripStay(WEEKEND));
    expect(there).toEqual({ room: "Entire House", dates: "Mar 7 — Mar 9", total: "GH₵4,000", reserve: "yes" });
    expect(shown(await visit())).toEqual(there);
  });

  it("dates picked in the calendar and a tapped room are on the next card", async () => {
    await visit("", "/stay/groups");
    tapRoom(2);
    pickInCalendar(WEEKEND);
    const there = shown(render());
    expect(there).toEqual({ room: "2 Rooms", dates: "Mar 7 — Mar 9", total: "GH₵2,700", reserve: "yes" });
    expect(shown(await visit())).toEqual(there);
    fromUrl = false; // the home page's and the room page's card
    expect(shown(await visit("", "/"))).toEqual(there);
  });

  it("a room alone, or dates alone, come along", async () => {
    await visit();
    tapRoom(1);
    expect(shown(await visit("", "/stay/groups"))).toEqual({ ...EMPTY, room: "1 Room" });
    store.clear();
    await visit();
    pickInCalendar(WEEKEND);
    expect(shown(await visit("", "/stay/groups"))).toEqual({ room: "Entire House", dates: "Mar 7 — Mar 9", total: "GH₵4,000", reserve: "yes" });
  });

  it("an arrival without a leaving day is not a stay: the next card is empty", async () => {
    await visit();
    pickInCalendar(WEEKEND);
    states[OPEN] = true;
    render();
    (find((p) => "onSelectCheckIn" in p)!.onSelectCheckIn as (d: string) => void)(OTHER.checkIn);
    (find((p) => "onSelectCheckIn" in p)!.onSelectCheckOut as (d: string) => void)("");
    expect(shown(await visit())).toEqual(EMPTY);
  });
});

describe("who wins", () => {
  beforeEach(() => store.set(KEY, JSON.stringify({ rooms: 2, ...WEEKEND })));

  it("the address: ?rooms=, ?checkin= and ?checkout= (also back from a cancelled payment)", async () => {
    const html = await visit(`?rooms=1&checkin=${OTHER.checkIn}&checkout=${OTHER.checkOut}&payment=cancelled`);
    expect(shown(html)).toEqual({ room: "1 Room", dates: "Mar 14 — Mar 16", total: "GH₵1,400", reserve: "yes" });
  });

  it("?rooms= alone wins over the kept room, the kept dates stay", async () => {
    expect(shown(await visit("?rooms=1"))).toEqual({ room: "1 Room", dates: "Mar 7 — Mar 9", total: "GH₵1,400", reserve: "yes" });
  });

  it("a link's ?rooms= becomes the kept room: the next card shows the card the guest last saw", async () => {
    // the home page's "Entire House" price, then the logo and Reserve
    expect(shown(await visit("?rooms=3"))).toEqual({ room: "Entire House", dates: "Mar 7 — Mar 9", total: "GH₵4,000", reserve: "yes" });
    expect(shown(await visit())).toEqual({ room: "Entire House", dates: "Mar 7 — Mar 9", total: "GH₵4,000", reserve: "yes" });
    store.set(KEY, JSON.stringify(WEEKEND)); // only dates kept: they get the link's room too
    await visit("?rooms=1");
    expect(shown(await visit()).room).toBe("1 Room");
    await visit("?rooms=7"); // no such room: the kept one stays
    expect(JSON.parse(store.get(KEY)!)).toEqual({ rooms: 1, ...WEEKEND });
  });

  it("a link's ?rooms= with nothing kept is not a choice: nothing is stored", async () => {
    store.clear();
    expect(shown(await visit("?rooms=1")).room).toBe("1 Room");
    expect(store.has(KEY)).toBe(false);
    expect(shown(await visit())).toEqual(EMPTY);
  });

  it("a stay tapped on the strip of this page wins, also while the kept one is still being checked", async () => {
    await visit();
    expect(shown(await stripStay(OTHER))).toMatchObject({ room: "2 Rooms", dates: "Mar 14 — Mar 16" });
    // the tap comes before the answer about the kept nights
    const answers: (() => void)[] = [];
    const answer = fetch;
    vi.stubGlobal("fetch", (url: string) => new Promise((done) => answers.push(() => done(answer(url)))));
    store.set(KEY, JSON.stringify({ rooms: 2, ...WEEKEND }));
    states = ["GHS", 11.6];
    render();
    effects.find((e) => e.deps?.length === 0)!.run();
    await stripStay(OTHER);
    answers.forEach((a) => a());
    await settle();
    expect(shown(render())).toMatchObject({ dates: "Mar 14 — Mar 16" });
  });

  it("the guest's kept choice wins over what a page fills in by itself, and that is never kept", async () => {
    // the weekend page: 1 Room written into its own address, then its first open weekend put on the card
    vi.stubGlobal("performance", { getEntriesByType: () => [{ name: "https://aracuya.com/stay/weekend?utm_source=fb" }] });
    free = null; // the answer about the kept nights is not here yet
    await visit("?rooms=1", "/stay/weekend");
    expect(shown(await stripStay(OTHER, { tapped: false }))).toMatchObject({ room: "2 Rooms", dates: "Mar 14 — Mar 16" });
    expect(JSON.parse(store.get(KEY)!)).toEqual({ rooms: 2, ...WEEKEND });
    states[9] = { "2031-03-07": 3, "2031-03-08": 3 }; // now it is
    expect(shown(render())).toEqual({ room: "2 Rooms", dates: "Mar 7 — Mar 9", total: "GH₵2,700", reserve: "yes" });
  });

  it("nothing kept: the page's own room and weekend show as today, and the next page opens empty", async () => {
    store.clear();
    vi.stubGlobal("performance", { getEntriesByType: () => [{ name: "https://aracuya.com/stay/weekend" }] });
    await visit("?rooms=1", "/stay/weekend");
    expect(shown(await stripStay(OTHER, { tapped: false }))).toEqual({ room: "1 Room", dates: "Mar 14 — Mar 16", total: "GH₵1,400", reserve: "yes" });
    expect(store.has(KEY)).toBe(false);
    expect(shown(await visit())).toEqual(EMPTY);
  });

  it("the form open on the page's own weekend is not changed under the guest", async () => {
    free = null;
    await visit("", "/stay/weekend");
    await stripStay(OTHER, { tapped: false });
    states[10] = "details";
    states[9] = { "2031-03-07": 3, "2031-03-08": 3 };
    render();
    expect([states[CHECK_IN], states[CHECK_OUT]]).toEqual([OTHER.checkIn, OTHER.checkOut]);
  });
});

describe("a /stay page that opens on its own room, reloaded", () => {
  it("the room the guest tapped there stays after a reload and Back, with its total; a link's ?rooms= still wins", async () => {
    // /stay/groups writes ?rooms=3 into its address; nothing kept yet
    vi.stubGlobal("performance", { getEntriesByType: () => [{ name: "https://aracuya.com/stay/groups" }] });
    await visit("?rooms=3", "/stay/groups");
    tapRoom(1);
    pickInCalendar(WEEKEND);
    const there = shown(render());
    expect(there).toEqual({ room: "1 Room", dates: "Mar 7 — Mar 9", total: "GH₵1,400", reserve: "yes" });
    // reload: the document is now loaded with the address the page wrote
    vi.stubGlobal("performance", { getEntriesByType: () => [{ name: "https://aracuya.com/stay/groups?rooms=3" }] });
    expect(shown(await visit("?rooms=3", "/stay/groups"))).toEqual(there);
    expect(shown(await visit("?rooms=3", "/stay/groups"))).toEqual(there); // Back or Forward to it
    expect(shown(await visit("?rooms=2", "/stay/groups")).room).toBe("2 Rooms"); // a link
    vi.stubGlobal("performance", { getEntriesByType: () => [{ name: "https://aracuya.com/reserve?rooms=3" }] });
    expect(shown(await visit("?rooms=3", "/reserve")).room).toBe("Entire House"); // the home page's price link
  });
});

describe("the dates come with the room they were chosen under", () => {
  const ONE = { room: "1 Room", dates: "Mar 7 — Mar 9", total: "GH₵1,400", reserve: "yes" };

  it("a link's ?rooms=1, then dates in the calendar: the next card has 1 Room and the same total", async () => {
    await visit("?rooms=1");
    pickInCalendar(WEEKEND);
    expect(shown(render())).toEqual(ONE);
    expect(shown(await visit())).toEqual(ONE);
  });

  it("the room a /stay page opens on, then dates in the calendar or on the strip: the same on the next card", async () => {
    for (const pick of [() => pickInCalendar(WEEKEND), () => stripStay(WEEKEND)]) {
      store.clear();
      vi.stubGlobal("performance", { getEntriesByType: () => [{ name: "https://aracuya.com/stay/couples" }] });
      await visit("?rooms=1", "/stay/couples");
      await pick();
      expect(shown(render())).toEqual(ONE);
      vi.stubGlobal("performance", { getEntriesByType: () => [{ name: "https://aracuya.com/reserve" }] });
      expect(shown(await visit())).toEqual(ONE);
    }
  });

  it("an older tapped room does not come back under newer dates", async () => {
    await visit();
    tapRoom(2);
    await visit("?rooms=1");
    pickInCalendar(WEEKEND);
    expect(shown(await visit())).toEqual(ONE);
  });

  it("back from a cancelled payment: the room of the address is kept with its dates", async () => {
    store.set(KEY, JSON.stringify({ rooms: 2, ...WEEKEND }));
    const back = shown(await visit(`?rooms=1&checkin=${OTHER.checkIn}&checkout=${OTHER.checkOut}&payment=cancelled`));
    expect(back).toEqual({ room: "1 Room", dates: "Mar 14 — Mar 16", total: "GH₵1,400", reserve: "yes" });
    expect(shown(await visit())).toEqual(back);
  });

  it("a page's own room alone, or with its own untapped weekend, is still not kept", async () => {
    vi.stubGlobal("performance", { getEntriesByType: () => [{ name: "https://aracuya.com/stay/weekend" }] });
    await visit("?rooms=1", "/stay/weekend");
    await stripStay(OTHER, { tapped: false });
    expect(store.has(KEY)).toBe(false);
    await visit("?rooms=1");
    expect(store.has(KEY)).toBe(false);
  });
});

describe("a kept stay is checked before it is shown", () => {
  it("nights no longer free for the room: the empty card, no Reserve", async () => {
    store.set(KEY, JSON.stringify(WEEKEND));
    free = { "2031-03-08": 2 };
    expect(shown(await visit())).toEqual(EMPTY);
    store.set(KEY, JSON.stringify({ rooms: 2, ...WEEKEND })); // two rooms still fit
    expect(shown(await visit())).toEqual({ room: "2 Rooms", dates: "Mar 7 — Mar 9", total: "GH₵2,700", reserve: "yes" });
  });

  it("nothing is shown until the nights are known, and nothing when they cannot be", async () => {
    store.set(KEY, JSON.stringify(WEEKEND));
    free = null;
    states = ["GHS", 11.6];
    vi.stubGlobal("window", { location: { search: "", pathname: "/reserve" }, addEventListener() {}, removeEventListener() {} });
    render();
    effects.find((e) => e.deps?.length === 0)!.run();
    expect(shown(render())).toEqual(EMPTY); // asked, not answered
    expect(asked).toEqual(["/api/availability?start=2031-03-07&end=2031-03-09"]);
    expect(shown(await visit())).toEqual(EMPTY); // the answer never came
  });

  it.each([
    ["an arrival that is past", '{"checkIn":"2020-03-06","checkOut":"2020-03-08"}'],
    ["a room that does not exist", '{"rooms":9}'],
    ["rubbish", "{not json"],
    ["dates that are none", '{"checkIn":"soon","checkOut":["2031-03-09"]}'],
  ])("%s: the empty card, nothing thrown", async (_, raw) => {
    store.set(KEY, raw);
    expect(shown(await visit())).toEqual(EMPTY);
    expect(asked.filter((url) => !url.includes(new Date().toISOString().slice(0, 10)))).toEqual([]);
  });

  it("storage that throws (in-app browsers): the card works as today", async () => {
    const refuse = () => {
      throw new Error("SecurityError");
    };
    vi.stubGlobal("sessionStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
    expect(shown(await visit())).toEqual(EMPTY);
    tapRoom(2);
    pickInCalendar(WEEKEND);
    expect(shown(render())).toEqual({ room: "2 Rooms", dates: "Mar 7 — Mar 9", total: "GH₵2,700", reserve: "yes" });
    expect(shown(await stripStay(OTHER))).toMatchObject({ dates: "Mar 14 — Mar 16" });
  });
});

describe("a kept room on a /stay page whose pre-paint script already drew the page's own room", () => {
  // prepaint.ts draws the room of ?rooms= into the HTML before React, which never learns of it: React writes a tab or
  // the price only when it differs between two of its own renders. This replays the visit's renders that way.
  const look = (html: string) => ({
    tabs: [...html.matchAll(/data-tier-rooms="(\d)"( data-tier-selected="true")?/g)].map((m) => !!m[2]),
    price: /data-tier-price[^>]*>([^<]*)</.exec(html)![1],
  });
  function drawn(prepainted: string) {
    const dom = look(prepainted);
    commits.forEach((html, i) => {
      if (!i) return;
      const [was, now] = [look(commits[i - 1]), look(html)];
      now.tabs.forEach((selected, t) => selected !== was.tabs[t] && (dom.tabs[t] = selected));
      if (now.price !== was.price) dom.price = now.price;
    });
    return dom;
  }

  // the room each /stay page opens on (src/app/stay/[audience]/page.tsx)
  for (const [audience, own] of Object.entries({ couples: 1, groups: 3, weekend: 1 }))
    for (const kept of [1, 2, 3])
      it(`/stay/${audience} (opens on ${own}), ${kept} kept: one tab, its price and its total, the room Reserve books`, async () => {
        vi.stubGlobal("performance", { getEntriesByType: () => [{ name: `https://aracuya.com/stay/${audience}` }] });
        const prepainted = await visit(`?rooms=${own}`, `/stay/${audience}`); // nothing kept: the page's own room
        expect(look(prepainted).tabs.filter(Boolean)).toHaveLength(1);
        store.set(KEY, JSON.stringify({ rooms: kept, ...WEEKEND }));
        const html = await visit(`?rooms=${own}`, `/stay/${audience}`);
        const tier = rooms[0].pricingTiers.find((t) => t.rooms === kept)!;
        expect(shown(html)).toEqual({ room: tier.label, dates: "Mar 7 — Mar 9", total: `GH₵${(2 * tier.price).toLocaleString("en-US")}`, reserve: "yes" });
        expect(drawn(prepainted)).toEqual(look(html));
        expect(look(html).price).toBe(`GH₵${tier.price.toLocaleString("en-US")}`);
        expect(JSON.parse(store.get(KEY)!).rooms).toBe(kept); // and it is what the form and Reserve get
      });

  it("what was sent on WhatsApp from this page wins over the kept room, drawn the same way", async () => {
    vi.stubGlobal("performance", { getEntriesByType: () => [{ name: "https://aracuya.com/stay/couples" }] });
    const prepainted = await visit("?rooms=1", "/stay/couples");
    store.set(KEY, JSON.stringify({ rooms: 2 }));
    saveSentRequest({ ...WEEKEND, rooms: 3, path: "/stay/couples", urlStay: "null|null", url: "https://wa.me/1", at: Date.now(), stay: "", total: "" } as SentRequest);
    const html = await visit("?rooms=1", "/stay/couples");
    expect(shown(html).room).toBe("Entire House");
    expect(drawn(prepainted)).toEqual(look(html));
  });
});

describe("the first render and the restore", () => {
  it("the first render does not know the kept stay: same HTML as without it", () => {
    states = ["GHS", 11.6];
    const without = render();
    store.set(KEY, JSON.stringify({ rooms: 2, ...WEEKEND }));
    states = ["GHS", 11.6];
    expect(render()).toBe(without);
    expect(shown(without)).toEqual(EMPTY);
  });

  it("restoring opens no calendar, scrolls nowhere and is not kept again as a new choice", async () => {
    const kept = JSON.stringify({ rooms: 2, ...WEEKEND });
    store.set(KEY, kept);
    const html = await visit();
    expect(shown(html).dates).toBe("Mar 7 — Mar 9");
    expect(states[OPEN]).toBe(false);
    expect(html).not.toContain("Next month");
    expect(scrolled).not.toHaveBeenCalled();
    expect(store.get(KEY)).toBe(kept);
    expect(states[TIER]).toBe(1);
  });
});

describe("a room tap and a kept stay", () => {
  it("nothing kept: the tap opens the calendar; a kept or linked room alone opens none until a tap", async () => {
    await visit();
    tapRoom(1);
    expect(states[OPEN]).toBe(true);
    await visit(); // the 1 Room just tapped, kept
    expect(shown(render()).room).toBe("1 Room");
    expect(states[OPEN]).toBe(false);
    store.clear();
    await visit("?rooms=2");
    expect(states[OPEN]).toBe(false);
    tapRoom(1);
    expect(states[OPEN]).toBe(true);
  });

  it.each([["kept", "", { rooms: 2, ...WEEKEND }], ["in the address", "?checkin=2031-03-07&checkout=2031-03-09&rooms=2", {}]])(
    "dates %s: a tap changes the price and the total, keeps the dates and opens no calendar",
    async (_, search, before) => {
      store.set(KEY, JSON.stringify(before));
      expect(shown(await visit(search))).toMatchObject({ room: "2 Rooms", dates: "Mar 7 — Mar 9", total: "GH₵2,700" });
      tapRoom(1);
      expect(shown(render())).toEqual({ room: "1 Room", dates: "Mar 7 — Mar 9", total: "GH₵1,400", reserve: "yes" });
      expect(render()).toContain("GH₵700");
      expect(states[OPEN]).toBe(false);
      expect(JSON.parse(store.get(KEY)!)).toEqual({ rooms: 1, ...WEEKEND });
      expect(shown(await visit())).toMatchObject({ room: "1 Room", dates: "Mar 7 — Mar 9", total: "GH₵1,400" });
    }
  );

  it("a tap while the kept dates are still being checked opens no calendar, and the dates come under the tapped room", async () => {
    const answers: (() => void)[] = [];
    const answer = fetch;
    vi.stubGlobal("fetch", (url: string) => new Promise((done) => answers.push(() => done(answer(url)))));
    store.set(KEY, JSON.stringify({ rooms: 2, ...WEEKEND }));
    states = ["GHS", 11.6];
    vi.stubGlobal("window", { location: { search: "", pathname: "/reserve" }, addEventListener() {}, removeEventListener() {} });
    render();
    effects.find((e) => e.deps?.length === 0)!.run();
    render();
    tapRoom(3);
    expect(states[OPEN]).toBe(false);
    answers.forEach((a) => a());
    await settle();
    expect(shown(render())).toEqual({ room: "Entire House", dates: "Mar 7 — Mar 9", total: "GH₵4,000", reserve: "yes" });
    expect(states[OPEN]).toBe(false);
  });
});

describe("the price per person on the groups card, with a kept stay", () => {
  const each = (html: string) => /<p data-tier-price="each"[^>]*>([^<]*)<\/p>/.exec(html)?.[1];
  beforeEach(() => void (perPerson = true));

  it("the kept Entire House: the line is the total's own price a night, split by 6", async () => {
    store.set(KEY, JSON.stringify({ rooms: 3, ...WEEKEND }));
    const html = await visit("", "/stay/groups");
    expect(shown(html)).toMatchObject({ room: "Entire House", total: "GH₵4,000" }); // 2 nights of GH₵2,000
    expect(each(html)).toBe("about GH₵334 each for 6 guests"); // 2,000 / 6, rounded up
  });

  it("kept fewer rooms: no line beside their total; a tap on the Entire House brings line and total together", async () => {
    store.set(KEY, JSON.stringify({ rooms: 2, ...WEEKEND }));
    const html = await visit("", "/stay/groups");
    expect(shown(html)).toMatchObject({ room: "2 Rooms", total: "GH₵2,700" });
    expect(each(html)).toBe("\u00a0");
    tapRoom(3);
    expect(shown(render()).total).toBe("GH₵4,000");
    expect(each(render())).toBe("about GH₵334 each for 6 guests");
    tapRoom(1);
    expect(shown(render()).total).toBe("GH₵1,400");
    expect(each(render())).toBe("\u00a0");
  });
});
