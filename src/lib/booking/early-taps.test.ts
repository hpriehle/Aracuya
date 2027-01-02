import { describe, expect, it } from "vitest";
import { earlyTapScript, earlyTapStyle, replayEarlyTaps } from "./early-taps";

const OFFERED = [3, 2, 1];

describe("replayEarlyTaps (taps made before the page's code)", () => {
  it("no taps, or no list: nothing", () => {
    for (const none of [undefined, null, [], 1, "dates", {}]) expect(replayEarlyTaps(none, OFFERED)).toEqual({ rooms: null, dates: false, card: false });
  });
  it("rooms in order: the last one tapped", () => {
    expect(replayEarlyTaps(["1", "2"], OFFERED)).toEqual({ rooms: 2, dates: false, card: false });
    expect(replayEarlyTaps(["2", "dates", "3", "1"], OFFERED)).toEqual({ rooms: 1, dates: true, card: false });
  });
  it("two taps on Select dates open it once: never open then closed", () => {
    expect(replayEarlyTaps(["dates", "dates"], OFFERED)).toEqual({ rooms: null, dates: true, card: false });
    expect(replayEarlyTaps(["dates", "dates", "dates"], OFFERED)).toEqual({ rooms: null, dates: true, card: false });
  });
  it("a tap on the card itself, however often and whatever else was tapped: it opens, never open then closed", () => {
    expect(replayEarlyTaps(["card"], OFFERED)).toEqual({ rooms: null, dates: false, card: true });
    expect(replayEarlyTaps(["card", "card"], OFFERED)).toEqual({ rooms: null, dates: false, card: true });
    expect(replayEarlyTaps(["card", "dates", "2", "card"], OFFERED)).toEqual({ rooms: 2, dates: true, card: true });
  });
  it("an unknown target is not a tap", () => {
    expect(replayEarlyTaps(["reserve", "", null, 2, {}, ["1"], "1.5", "dates "], OFFERED)).toEqual({ rooms: null, dates: false, card: false });
    expect(replayEarlyTaps(["2", "nonsense"], OFFERED)).toEqual({ rooms: 2, dates: false, card: false });
  });
  it("a room the card no longer offers is passed over; the one before it stays", () => {
    expect(replayEarlyTaps(["1", "2"], [3, 1])).toEqual({ rooms: 1, dates: false, card: false });
    expect(replayEarlyTaps(["2", "dates"], [])).toEqual({ rooms: null, dates: true, card: false });
  });
});

describe("earlyTapScript (inline, before the card)", () => {
  type El = { attrs: Record<string, string>; closest: (s: string) => El | null; querySelector: (s: string) => El | null; getAttribute: (n: string) => string | null; setAttribute: (n: string, v: string) => void; removeAttribute: (n: string) => void };
  // `within`: what closest() finds from this element (itself for a control or the card, the card for its text, nothing outside it).
  const el = (attrs: Record<string, string>, control: boolean | El = true, field: El | null = null): El => {
    const e: El = {
      attrs,
      closest: () => (control === true ? e : control || null),
      querySelector: () => field,
      getAttribute: (n) => attrs[n] ?? null,
      setAttribute: (n, v) => void (attrs[n] = v),
      removeAttribute: (n) => void delete attrs[n],
    };
    return e;
  };
  function page() {
    const window: { __earlyTaps?: unknown[] } = {};
    const all = [el({ "data-open-calendar": "" }), el({ "data-tier-rooms": "3" }), el({ "data-tier-rooms": "1" })];
    let tap: (e: { target: unknown }) => void = () => {};
    const listened: string[] = [];
    const document = {
      addEventListener: (name: string, f: typeof tap, capture: boolean) => void (listened.push(name), capture && (tap = f)),
      querySelectorAll: () => all.filter((e) => "data-tier-rooms" in e.attrs && "data-early" in e.attrs),
    };
    new Function("window", "document", earlyTapScript)(window, document);
    const [dates, house, room] = all;
    const card = el({ "data-booking-card": "" }, true, dates);
    return { window, dates, house, room, card, listened, tap: (target: unknown) => tap({ target }) };
  }

  it("stays tiny", () => {
    expect(earlyTapScript.length).toBeLessThan(1000);
    expect(earlyTapStyle.length).toBeLessThan(1000);
  });
  it("keeps each tap in order and marks what was tapped: the field, and the last room only", () => {
    const p = page();
    p.tap(p.house);
    p.tap(p.dates);
    p.tap(p.dates);
    p.tap(p.room);
    expect(p.window.__earlyTaps).toEqual(["3", "dates", "dates", "1"]);
    expect(["data-early" in p.dates.attrs, "data-early" in p.house.attrs, "data-early" in p.room.attrs]).toEqual([true, false, true]);
    expect(replayEarlyTaps(p.window.__earlyTaps, OFFERED)).toEqual({ rooms: 1, dates: true, card: false });
  });
  it("a tap on the card's own parts (the label, the price, its padding) is kept, and the dates field says so", () => {
    const p = page();
    p.tap(el({}, p.card)); // the "ROOMS" label
    expect(p.window.__earlyTaps).toEqual(["card"]);
    expect("data-early" in p.dates.attrs).toBe(true);
    p.tap(p.card); // the padding
    p.tap(p.dates);
    expect(p.window.__earlyTaps).toEqual(["card", "card", "dates"]);
    expect("data-early" in p.card.attrs || "data-early" in p.house.attrs).toBe(false);
  });
  it("only a tap counts (a scroll or swipe that starts on the card makes no click), and not one on another control or a link in the card", () => {
    const p = page();
    expect(p.listened).toEqual(["click"]);
    p.tap(p.card);
    for (const other of ["a", "button", "input", "select", "label"]) p.tap(el({ is: other })); // closest() stops at it, before the card
    expect(p.window.__earlyTaps).toEqual(["card"]);
    expect(earlyTapScript).toContain("button,a,input,select,label,[data-booking-card]"); // as openFromCard leaves them out
    expect(earlyTapScript).not.toMatch(/preventDefault|stopPropagation/);
  });
  it("a card without its dates field: the tap is not kept", () => {
    const p = page();
    p.tap(el({ "data-booking-card": "" }));
    expect(p.window.__earlyTaps).toEqual([]);
  });
  it("a tap elsewhere on the page is not kept", () => {
    const p = page();
    p.tap(el({}, false));
    p.tap({}); // no closest(): a text node
    expect(p.window.__earlyTaps).toEqual([]);
  });
  it("once the card has taken the taps, later ones are the card's alone", () => {
    const p = page();
    p.tap(p.dates);
    const taken = p.window.__earlyTaps;
    delete p.window.__earlyTaps;
    delete p.dates.attrs["data-early"];
    p.tap(p.dates);
    p.tap(p.room);
    expect(taken).toEqual(["dates"]);
    expect("data-early" in p.dates.attrs || "data-early" in p.room.attrs).toBe(false);
  });
});
