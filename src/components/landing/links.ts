import { WHATSAPP_NUMBER } from "@/data/rooms";
import { UTM_COOKIE, parseUtm } from "@/lib/referral";
import { refWithPrice, whatsappAdRef } from "@/lib/booking/whatsapp";

/**
 * "aracuya_utm=<value>" for a landing URL that carries an ad's utm_* or fbclid, or "" without one.
 * The site keeps the first ad a visitor came from; a landing page is the ad's own page, so the
 * newest one wins here. Same value format as the cookie src/proxy.ts sets.
 */
export function latestAdCookie(search: string): string {
  const utm = parseUtm(new URLSearchParams(search));
  // utm_term alone is the A/B arm the page wrote into its own URL (docs/ab-split.md), not an ad: keep the stored one.
  if (!Object.keys(utm).some((key) => key !== "utm_term")) return "";
  return `${UTM_COOKIE}=${encodeURIComponent(new URLSearchParams(utm).toString())}`;
}

/**
 * Where a landing page's two buttons go. `search` is the landing URL's query (the ad's utm_*),
 * carried into /reserve; `cookies` is document.cookie, for the same "Ref:" line the checkout sends;
 * `priceTag` is the visitor's price-test tag ("p800", or "" outside the test).
 */
export function stayLinks(rooms: number, offer: string, search: string, cookies: string, priceTag = "") {
  const adRef = refWithPrice(whatsappAdRef(latestAdCookie(search) || cookies), priceTag);
  const text = `Hello Aracuya, I'd like to book ${offer}.` + (adRef ? `\nRef: ${adRef}` : "");
  return {
    book: `/reserve?rooms=${rooms}${search.length > 1 ? `&${search.slice(1)}` : ""}`,
    whatsapp: `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`,
  };
}
