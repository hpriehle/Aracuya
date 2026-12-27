// Price test (docs/price-test.md): a visitor who lands on /stay/<audience> is put in price arm
// "base" (today's 1 Room price) or "test" (PRICE_TEST_GHS a night), one draw for the whole site.
// Edge-safe (used by src/proxy.ts): no Node imports here.

import { rooms } from "@/data/rooms";
import type { PricingTier } from "@/types/room";
import { isBot } from "./split";

export type PriceArm = "base" | "test";

/** One cookie for the whole site, value = the arm, kept 30 days from the first landing. */
export const PRICE_COOKIE = "aracuya_price";

const tiers = rooms[0].pricingTiers;
const base = tiers.find((t) => t.rooms === 1)!.price;
const twoRooms = tiers.find((t) => t.rooms === 2)!.price;

/**
 * The setting: PRICE_TEST_GHS = the 1 Room price a night of the test arm, in whole GH₵.
 * Unset, empty, today's price, or not a whole number from half of today's price to just under
 * the 2 Rooms price: null, the test is off.
 */
export function testPrice(env = process.env.PRICE_TEST_GHS): number | null {
  const n = /^\d+$/.test(env?.trim() ?? "") ? Number(env) : NaN;
  return n >= base / 2 && n < twoRooms && n !== base ? n : null;
}

/** The booking page by its route segments joined with "/": /reserve itself and its page per price arm (src/app/reserve/[arm]), not reserve/confirmed. */
export const isReservePage = (segments: string) => /^reserve(\/(base|test))?$/.test(segments);

/** The arm a request is charged and shown: "test" only with the test on, the arm's cookie, and a browser. */
export const priceArm = (cookie: string | undefined, ua: string | null, test = testPrice()): PriceArm =>
  test && cookie === "test" && !isBot(ua) ? "test" : "base";

/** The prices of an arm: only 1 Room differs. */
export const tiersFor = (arm: PriceArm, test = testPrice()): PricingTier[] =>
  arm === "test" && test ? tiers.map((t) => (t.rooms === 1 ? { ...t, price: test } : t)) : tiers;

/** For abTagScript (split.ts): the two prices and the one this page shows; null with the test off. */
export const priceTag = (shown: PriceArm, test = testPrice()) => (test ? { base, test, shown } : null);

/**
 * How a WhatsApp message carries the price the guest saw: its Ref line ends in ".p800" (or is "p800" with no ad),
 * the same p<price> as utm_term. `ad` is the Ref without it, `ghs` the price when it is today's or a sane test price.
 */
/** The same tag on the Ref line of a whole pasted message; group 1 = the price. The /booked page's script uses this very pattern. */
export const PRICE_REF_LINE = /^\s*Ref:\s*(?:.*\.)?p(\d{3,4})\s*$/im;

export function splitPriceRef(siteRef: string): { ad: string; ghs: number | null } {
  const m = /^(?:(.*)\.)?p(\d{3,4})$/.exec(siteRef);
  const n = m ? Number(m[2]) : NaN;
  return m && (n === base || testPrice(m[2]) === n) ? { ad: m[1] ?? "", ghs: n } : { ad: siteRef, ghs: null };
}

/**
 * Inline script for every page, run before the tracker (public/rr.js): an address that carries the split's term
 * from an earlier visit (a kept or shared /reserve?…&utm_term=ab-couples-page.p800) gets the price of now, as termNow()
 * gives a booking: the visitor's price cookie and this build's setting, or no price. An ad's own utm_term is left alone.
 */
export const termScript = (test = testPrice()) =>
  `(function(){var q=new URLSearchParams(location.search),t=q.get('utm_term');if(!t||t.indexOf('ab-'))return;` +
  `var c=document.cookie.split('; '),n=t.replace(/\\.p\\d+$/,'')` +
  (test ? `+(c.indexOf('aracuya_price=test')>=0?'.p${test}':c.indexOf('aracuya_price=base')>=0?'.p${base}':'')` : "") +
  `;if(n!=t){q.set('utm_term',n);history.replaceState(history.state,'',location.pathname+'?'+q+location.hash)}})()`;

/** 1 Room a night in an arm. */
export const nightly = (arm: PriceArm, test = testPrice()) => tiersFor(arm, test).find((t) => t.rooms === 1)!.price;

/** "p700" / "p800": the price a visitor in the test is shown and charged now; "" outside the test (test off, no price cookie, a crawler). */
export function visitorTag(cookie: string | undefined, ua: string | null, test = testPrice()): string {
  const arm = priceArm(cookie, ua, test);
  return test && (arm === "test" || cookie === "base") ? `p${nightly(arm, test)}` : "";
}

/**
 * The split's term as stored at the landing (aracuya_utm: "ab-couples-page.p800"), with the price of now:
 * the stored one outlives the test being switched off or its price changing. An ad's own utm_term is left alone.
 */
export function termNow(term: string, cookie: string | undefined, ua: string | null, test = testPrice()): string {
  if (!term.startsWith("ab-")) return term;
  return [term.replace(/\.p\d+$/, ""), visitorTag(cookie, ua, test)].filter(Boolean).join(".");
}
