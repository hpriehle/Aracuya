import { WHATSAPP_NUMBER } from "@/data/rooms";
import { whatsappAdRef } from "@/lib/booking/whatsapp";

/**
 * Where a landing page's two buttons go. `search` is the landing URL's query (the ad's utm_*),
 * carried into /reserve; `cookies` is document.cookie, for the same "Ref:" line the checkout sends.
 */
export function stayLinks(rooms: number, offer: string, search: string, cookies: string) {
  const adRef = whatsappAdRef(cookies);
  const text = `Hello Aracuya, I'd like to book ${offer}.` + (adRef ? `\nRef: ${adRef}` : "");
  return {
    book: `/reserve?rooms=${rooms}${search.length > 1 ? `&${search.slice(1)}` : ""}`,
    whatsapp: `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`,
  };
}
