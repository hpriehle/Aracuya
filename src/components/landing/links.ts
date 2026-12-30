import { WHATSAPP_NUMBER } from "@/data/rooms";
import { UTM_COOKIE, parseUtm } from "@/lib/referral";
import { encodeRef, encodeRefScript } from "@/lib/booking/ref-code";
import { refWithPrice, whatsappAdRef, whatsappCardText } from "@/lib/booking/whatsapp";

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
 * The page's WhatsApp link before dates are picked. `search` is the landing URL's query (the ad's utm_*),
 * `cookies` is document.cookie, for the same "Ref:" line the checkout sends;
 * `priceTag` is the visitor's price-test tag ("p800", or "" outside the test).
 */
export const stayLink = (offer: string, search: string, cookies: string, priceTag = "") =>
  stayWhatsapp(offer, refWithPrice(whatsappAdRef(latestAdCookie(search) || cookies), priceTag));

/**
 * Inline script for before the booking card: writes the page's room into its own URL, where the card (BookingWidget fromUrl)
 * and the pre-paint scripts of src/app/reserve/prepaint.ts read it. A ?rooms= already there wins.
 */
export const presetRoomsScript = (rooms: number) =>
  `(function(){var q=new URLSearchParams(location.search);if(q.has('rooms'))return;q.set('rooms','${rooms}');` +
  `history.replaceState(history.state,'',location.pathname+'?'+q+location.hash)})()`;

/** The WhatsApp link of a landing page: the offer, then the "My dates: " (open, or the `dates` picked on the page's booking card) and "Guests: " lines (and "Ref:") the guest completes. */
export function stayWhatsapp(offer: string, adRef: string, dates = ""): string {
  // The lines after the first are the booking card's own (/reserve), so the two cannot drift.
  const card = whatsappCardText("", "", "", adRef);
  const lines = card.slice(card.indexOf("\n")).replace("My dates: ", `My dates: ${dates}`);
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(`Hello Aracuya, I'd like to book ${offer}.` + lines)}`;
}

/**
 * Inline script for after the WhatsApp button: the page is prerendered, so its HTML has no "Ref:" line.
 * This adds an ad guest's line to the WhatsApp buttons (data-whatsapp-stay) while the page is parsed, as stayLink
 * does after the page's JavaScript: the ad in the URL, else the aracuya_utm cookie. Same idea as src/app/reserve/prepaint.ts.
 * `priceTag`: the server already wrote "Ref: 000800" for a visitor in the price test; the ad's code replaces it.
 */
export const stayRefScript = (priceTag = "") =>
  `(function(){try{var d=document,f=function(k,n){return(k.get(n)||'').replace(/[\\x00-\\x1f\\x7f]/g,'').trim().slice(0,100)},` +
  `q=new URLSearchParams(location.search),m=/(?:^|; )${UTM_COOKIE}=([^;]*)/.exec(d.cookie),` +
  `k=['utm_source','utm_medium','utm_campaign','utm_content','fbclid'].some(function(n){return f(q,n)})?q:m&&new URLSearchParams(decodeURIComponent(m[1])),` +
  `x=k&&[f(k,'utm_source'),f(k,'utm_campaign')].filter(Boolean).join('-'),e=encodeURIComponent('\\nRef: ');` +
  // A button that already has its line is left alone.
  `if(x)[].forEach.call(d.querySelectorAll('[data-whatsapp-stay]'),function(a){var h=a.getAttribute('href')` +
  (priceTag ? `.replace(new RegExp(e+'${encodeRef("", priceTag)}$'),'')` : "") +
  `;if(h.indexOf(e)<0)a.setAttribute('href',h+e+${encodeRefScript(priceTag)}(x))})` +
  `}catch(z){}})()`;
