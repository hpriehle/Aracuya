import { describe, expect, it } from "vitest";
import { earlyTapScript, earlyTapStyle, replayEarlyTaps } from "./early-taps";

const OFFERED = [3, 2, 1];

describe("replayEarlyTaps (taps made before the page's code)", () => {
  it("no taps, or no list: nothing", () => {
    for (const none of [undefined, null, [], 1, "dates", {}]) expect(replayEarlyTaps(none, OFFERED)).toEqual({ rooms: null, dates: false });
  });
  it("rooms in order: the last one tapped", () => {
    expect(replayEarlyTaps(["1", "2"], OFFERED)).toEqual({ rooms: 2, dates: false });
    expect(replayEarlyTaps(["2", "dates", "3", "1"], OFFERED)).toEqual({ rooms: 1, dates: true });
  });
  it("two taps on Select dates open it once: never open then closed", () => {
    expect(replayEarlyTaps(["dates", "dates"], OFFERED)).toEqual({ rooms: null, dates: true });
    expect(replayEarlyTaps(["dates", "dates", "dates"], OFFERED)).toEqual({ rooms: null, dates: true });
  });
  it("an unknown target is not a tap", () => {
    expect(replayEarlyTaps(["reserve", "", null, 2, {}, ["1"], "1.5", "dates "], OFFERED)).toEqual({ rooms: null, dates: false });
    expect(replayEarlyTaps(["2", "nonsense"], OFFERED)).toEqual({ rooms: 2, dates: false });
  });
  it("a room the card no longer offers is passed over; the one before it stays", () => {
    expect(replayEarlyTaps(["1", "2"], [3, 1])).toEqual({ rooms: 1, dates: false });
    expect(replayEarlyTaps(["2", "dates"], [])).toEqual({ rooms: null, dates: true });
  });
});

describe("earlyTapScript (inline, before the card)", () => {
  type El = { attrs: Record<string, string>; closest: (s: string) => El | null; getAttribute: (n: string) => string | null; setAttribute: (n: string, v: string) => void; removeAttribute: (n: string) => void };
  const el = (attrs: Record<string, string>, control = true): El => {
    const e: El = {
      attrs,
      closest: () => (control ? e : null),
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
    const document = {
      addEventListener: (_: string, f: typeof tap, capture: boolean) => capture && (tap = f),
      querySelectorAll: () => all.filter((e) => "data-tier-rooms" in e.attrs && "data-early" in e.attrs),
    };
    new Function("window", "document", earlyTapScript)(window, document);
    const [dates, house, room] = all;
    return { window, dates, house, room, tap: (target: unknown) => tap({ target }) };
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
    expect(replayEarlyTaps(p.window.__earlyTaps, OFFERED)).toEqual({ rooms: 1, dates: true });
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
