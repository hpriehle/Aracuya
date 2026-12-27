import { describe, expect, it } from "vitest";
import { afterCard, armCheck, beforeCard } from "./prepaint";

const prices = { 1: "GH₵700", 2: "GH₵1,350", 3: "GH₵2,000" };

/** The card's WhatsApp link as BookingWidget builds it (getWhatsAppUrl, no dates, no ad). */
const wa = (label: string, price: string) =>
  `https://wa.me/233000?text=${encodeURIComponent(`Hello, I'd like to book ${label} at Aracuya. (${price}/night)`)}`;

/** Runs both scripts on a card whose HTML shows 1 Room, as the static page does. */
function run(search: string) {
  const pending = new Set<string>();
  const tabs: Record<string, { className: string; textContent: string }> = {
    1: { className: "on", textContent: "1 Room" },
    2: { className: "off", textContent: "2 Rooms" },
    3: { className: "off", textContent: "Entire House" },
  };
  const link = () => {
    let href = wa("1 Room", prices[1]);
    return { getAttribute: () => href, setAttribute: (_: string, v: string) => void (href = v) };
  };
  const links = [link(), link()];
  const price = { textContent: prices[1] };
  const notice = { hidden: true };
  const document = {
    documentElement: { classList: { add: (c: string) => pending.add(c), remove: (c: string) => pending.delete(c) } },
    querySelectorAll: (sel: string) => (sel === "[data-whatsapp-booking]" ? links : []),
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
  const hrefs = [...new Set(links.map((l) => l.getAttribute()))];
  return { on, price: price.textContent, href: hrefs.length === 1 ? hrefs[0] : hrefs, notice: !notice.hidden, hiddenMeanwhile, stillHidden: pending.size > 0 };
}

describe("/reserve before the first paint", () => {
  it("shows the option and price named in ?rooms=", () => {
    expect(run("?rooms=2")).toEqual({ on: "2", price: "GH₵1,350", href: wa("2 Rooms", "GH₵1,350"), notice: false, hiddenMeanwhile: true, stillHidden: false });
    expect(run("?utm_source=meta&rooms=3")).toMatchObject({ on: "3", price: "GH₵2,000", href: wa("Entire House", "GH₵2,000"), stillHidden: false });
  });
  it("leaves the cheapest option for no, the same or a bad ?rooms=, and never stays hidden", () => {
    for (const s of ["", "?rooms=1", "?rooms=9", "?rooms=", '?rooms=2"]', "?rooms=constructor", "?rooms=__proto__"])
      expect(run(s)).toMatchObject({ on: "1", price: "GH₵700", href: wa("1 Room", "GH₵700"), stillHidden: false });
  });
  it("shows the notice for ?payment=cancelled", () => {
    expect(run("?payment=cancelled&rooms=2")).toMatchObject({ on: "2", notice: true, stillHidden: false });
    expect(run("?payment=done").notice).toBe(false);
  });
});

describe("armCheck: a stored copy of /reserve that is not the visitor's price arm (Back, a restored tab)", () => {
  /** One browser tab: its cookie and session storage outlive the page loads. */
  function tab(cookie: string) {
    const store: Record<string, string> = {};
    const sessionStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = String(v)) };
    return (built: string, search = "", restored = false) => {
      const style = { visibility: "" };
      let reloads = 0;
      let onShow = (e: { persisted: boolean }) => void e;
      new Function("document", "location", "sessionStorage", "addEventListener", armCheck(built))(
        { cookie, documentElement: { style } },
        { pathname: "/reserve", search, reload: () => reloads++ },
        sessionStorage,
        (_: string, f: typeof onShow) => (onShow = f)
      );
      if (restored) {
        reloads = 0;
        style.visibility = "";
        onShow({ persisted: true });
      }
      return { reloads, hidden: style.visibility === "hidden" };
    };
  }

  it("the page of the visitor's arm is left alone", () => {
    expect(tab("")("")).toEqual({ reloads: 0, hidden: false });
    expect(tab("a=1; aracuya_price=test")("test")).toEqual({ reloads: 0, hidden: false });
    expect(tab("aracuya_price=base; b=2")("base")).toEqual({ reloads: 0, hidden: false });
    expect(tab("aracuya_price=cheap")("")).toEqual({ reloads: 0, hidden: false }); // a tampered cookie is no arm
  });

  it("another arm's page is hidden and fetched again: the plain page after the draw, an arm's page without its cookie", () => {
    expect(tab("aracuya_price=test")("")).toEqual({ reloads: 1, hidden: true });
    expect(tab("aracuya_price=test")("base")).toEqual({ reloads: 1, hidden: true });
    expect(tab("")("test")).toEqual({ reloads: 1, hidden: true });
  });

  it("also when the page comes back from the back/forward cache, where no script runs again", () => {
    const load = tab("aracuya_price=test");
    expect(load("test", "", true)).toEqual({ reloads: 0, hidden: false });
    expect(tab("aracuya_price=test")("", "?x=1", true).reloads).toBe(0); // already fetched again at load
  });

  it("once per address: a crawler holding the cookie keeps getting the plain page and is not sent round again", () => {
    const load = tab("aracuya_price=test");
    expect(load("")).toEqual({ reloads: 1, hidden: true });
    expect(load("")).toEqual({ reloads: 0, hidden: false });
    expect(load("", "?rooms=3")).toEqual({ reloads: 1, hidden: true }); // another stored address is its own case
  });
});
