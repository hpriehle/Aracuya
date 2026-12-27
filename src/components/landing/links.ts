import { WHATSAPP_NUMBER } from "@/data/rooms";
import { UTM_COOKIE, parseUtm } from "@/lib/referral";
import { whatsappAdRef } from "@/lib/booking/whatsapp";

/**
 * "aracuya_utm=<value>" for a landing URL that carries an ad's utm_* or fbclid, or "" without one.
 * The site keeps the first ad a visitor came from; a landing page is the ad's own page, so the
 * newest one wins here. Same value format as the cookie src/proxy.ts sets.
 */
export function latestAdCookie(search: string): string {
  const utm = new URLSearchParams(parseUtm(new URLSearchParams(search))).toString();
  return utm && `${UTM_COOKIE}=${encodeURIComponent(utm)}`;
}

/**
 * Where a landing page's two buttons go. `search` is the landing URL's query (the ad's utm_*),
 * carried into /reserve; `cookies` is document.cookie, for the same "Ref:" line the checkout sends.
 */
export function stayLinks(rooms: number, offer: string, search: string, cookies: string) {
  const adRef = whatsappAdRef(latestAdCookie(search) || cookies);
  const text = `Hello Aracuya, I'd like to book ${offer}.` + (adRef ? `\nRef: ${adRef}` : "");
  return {
    book: `/reserve?rooms=${rooms}${search.length > 1 ? `&${search.slice(1)}` : ""}`,
    whatsapp: `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`,
  };
}
