import { describe, expect, it } from "vitest";
import { afterCard, beforeCard } from "./prepaint";

// Its own import line, below the others: other open branches change the lines above.
import { refWithPrice, whatsappAdRef, whatsappCardText } from "@/lib/booking/whatsapp";

const today = { 1: "GH₵700", 2: "GH₵1,350", 3: "GH₵2,000" };

/** The card's WhatsApp link as BookingWidget builds it (getWhatsAppUrl, no dates, no ad). */
const wa = (label: string, price: string, ref = "") =>
  `https://wa.me/233000?text=${encodeURIComponent(whatsappCardText(label, price, "", ref))}`;

/** Runs both scripts on a card whose HTML shows 1 Room, as the static page does. */
function run(search: string, cookie = "", prices = today, priceTag = "") {
  const pending = new Set<string>();
  const tabs: Record<string, { className: string; textContent: string }> = {
    1: { className: "on", textContent: "1 Room" },
    2: { className: "off", textContent: "2 Rooms" },
    3: { className: "off", textContent: "Entire House" },
  };
  const link = () => {
    let href = wa("1 Room", prices[1], refWithPrice("", priceTag));
    return { getAttribute: () => href, setAttribute: (_: string, v: string) => void (href = v) };
  };
  const links = [link(), link()];
  const price = { textContent: prices[1] };
  const sleeps: Record<string, Set<string>> = { 1: new Set(), 2: new Set(["invisible"]), 3: new Set(["invisible"]) };
  const line = (k: string) => ({ classList: { add: (c: string) => sleeps[k].add(c), remove: (c: string) => sleeps[k].delete(c) } });
  const notice = { hidden: true };
  const document = {
    cookie,
    documentElement: { classList: { add: (c: string) => pending.add(c), remove: (c: string) => pending.delete(c) } },
    querySelectorAll: (sel: string) => (sel === "[data-whatsapp-booking]" ? links : []),
    querySelector(sel: string) {
      if (sel === "[data-tier-selected]") return tabs[1];
      if (sel === "[data-tier-price]") return price;
      if (sel === "[data-payment-notice]") return notice;
      if (sel === "[data-tier-sleeps]:not(.invisible)") return line(Object.keys(sleeps).find((k) => !sleeps[k].size)!);
      const l = /^\[data-tier-sleeps="(\d)"\]$/.exec(sel);
      if (l) return line(l[1]);
      const m = /^\[data-tier-rooms="(.*)"\]$/.exec(sel);
      if (!m || /["\\]/.test(m[1])) throw new Error("bad selector");
      return tabs[m[1]] ?? null;
    },
  };
  new Function("document", "location", beforeCard)(document, { search });
  const hiddenMeanwhile = pending.has("url-pending");
  new Function("document", "location", afterCard(prices, priceTag))(document, { search });
  const on = Object.keys(tabs).filter((k) => tabs[k].className === "on").join();
  const hrefs = [...new Set(links.map((l) => l.getAttribute()))];
  const sleepsOn = Object.keys(sleeps).filter((k) => !sleeps[k].size).join();
  return { on, sleepsOn, price: price.textContent, href: hrefs.length === 1 ? hrefs[0] : hrefs, notice: !notice.hidden, hiddenMeanwhile, stillHidden: pending.size > 0 };
}

describe("/reserve before the first paint", () => {
  it("shows the option and price named in ?rooms=", () => {
    expect(run("?rooms=2")).toEqual({ on: "2", sleepsOn: "2", price: "GH₵1,350", href: wa("2 Rooms", "GH₵1,350"), notice: false, hiddenMeanwhile: true, stillHidden: false });
    expect(run("?utm_source=meta&rooms=3")).toMatchObject({ on: "3", sleepsOn: "3", price: "GH₵2,000", href: wa("Entire House", "GH₵2,000"), stillHidden: false });
  });
  it("leaves the cheapest option for no, the same or a bad ?rooms=, and never stays hidden", () => {
    for (const s of ["", "?rooms=1", "?rooms=9", "?rooms=", '?rooms=2"]', "?rooms=constructor", "?rooms=__proto__"])
      expect(run(s)).toMatchObject({ on: "1", sleepsOn: "1", price: "GH₵700", href: wa("1 Room", "GH₵700"), stillHidden: false });
  });
  it("adds an ad guest's Ref line, as whatsappAdRef reads the cookie", () => {
    const cookie = `aracuya_ref=abc; aracuya_utm=${encodeURIComponent("utm_source=meta&utm_campaign=Couples+Jan&fbclid=x")}`;
    expect(whatsappAdRef(cookie)).toBe("meta-Couples Jan");
    expect(run("", cookie).href).toBe(wa("1 Room", "GH₵700", "199"));
    expect(run("?rooms=3", cookie)).toMatchObject({ on: "3", href: wa("Entire House", "GH₵2,000", "199"), stillHidden: false });
    expect(run("", "aracuya_utm=" + encodeURIComponent("utm_source=meta&utm_campaign=siteboard-rounds")).href).toBe(wa("1 Room", "GH₵700", "101"));
    for (const bad of ["aracuya_utm=%E0%A4%A", "aracuya_utm=fbclid%3Dx", "aracuya_utm="])
      expect(run("?rooms=2", bad)).toMatchObject({ on: "2", href: wa("2 Rooms", "GH₵1,350", whatsappAdRef(bad)), stillHidden: false });
  });
  it("shows the notice for ?payment=cancelled", () => {
    expect(run("?payment=cancelled&rooms=2")).toMatchObject({ on: "2", notice: true, stillHidden: false });
    expect(run("?payment=done").notice).toBe(false);
  });
  it("price test: the visitor's 1 Room price, and one Ref line with the ad’s code before the price", () => {
    const ad = "aracuya_utm=" + encodeURIComponent("utm_source=meta&utm_campaign=siteboard-rounds");
    const test = { ...today, 1: "GH₵800" };
    expect(run("?rooms=1", "", test, "p800")).toMatchObject({ on: "1", price: "GH₵800", href: wa("1 Room", "GH₵800", "000800") });
    expect(run("?rooms=1", ad, test, "p800").href).toBe(wa("1 Room", "GH₵800", "101800"));
    expect(run("?rooms=3", ad, test, "p800")).toMatchObject({ on: "3", price: "GH₵2,000", href: wa("Entire House", "GH₵2,000", "101800") });
    expect(run("", ad, today, "p700").href).toBe(wa("1 Room", "GH₵700", "101700"));
  });
});
