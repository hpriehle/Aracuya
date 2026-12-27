import { describe, expect, it } from "vitest";
import { afterCard, beforeCard } from "./prepaint";

const prices = { 1: "GH₵700", 2: "GH₵1,350", 3: "GH₵2,000" };

/** Runs both scripts on a card whose HTML shows 1 Room, as the static page does. */
function run(search: string) {
  const pending = new Set<string>();
  const tabs: Record<string, { className: string }> = { 1: { className: "on" }, 2: { className: "off" }, 3: { className: "off" } };
  const price = { textContent: prices[1] };
  const notice = { hidden: true };
  const document = {
    documentElement: { classList: { add: (c: string) => pending.add(c), remove: (c: string) => pending.delete(c) } },
    querySelector(sel: string) {
      if (sel === "[data-tier-selected]") return tabs[1];
      if (sel === "[data-tier-price]") return price;
      if (sel === "[data-payment-notice]") return notice;
      const m = /^\[data-tier-rooms="(.*)"\]$/.exec(sel);
      if (!m || /["\\]/.test(m[1])) throw new Error("bad selector");
      return tabs[m[1]] ?? null;
    },
  };
  new Function("document", "location", beforeCard)(document, { search });
  const hiddenMeanwhile = pending.has("url-pending");
  new Function("document", "location", afterCard(prices))(document, { search });
  const on = Object.keys(tabs).filter((k) => tabs[k].className === "on").join();
  return { on, price: price.textContent, notice: !notice.hidden, hiddenMeanwhile, stillHidden: pending.size > 0 };
}

describe("/reserve before the first paint", () => {
  it("shows the option and price named in ?rooms=", () => {
    expect(run("?rooms=2")).toEqual({ on: "2", price: "GH₵1,350", notice: false, hiddenMeanwhile: true, stillHidden: false });
    expect(run("?utm_source=meta&rooms=3")).toMatchObject({ on: "3", price: "GH₵2,000", stillHidden: false });
  });
  it("leaves the cheapest option for no, the same or a bad ?rooms=, and never stays hidden", () => {
    for (const s of ["", "?rooms=1", "?rooms=9", "?rooms=", '?rooms=2"]', "?rooms=constructor", "?rooms=__proto__"])
      expect(run(s)).toMatchObject({ on: "1", price: "GH₵700", stillHidden: false });
  });
  it("shows the notice for ?payment=cancelled", () => {
    expect(run("?payment=cancelled&rooms=2")).toMatchObject({ on: "2", notice: true, stillHidden: false });
    expect(run("?payment=done").notice).toBe(false);
  });
});
