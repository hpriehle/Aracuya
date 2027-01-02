// /reserve is a static page, so its HTML always carries the Entire House. These inline scripts run
// while the page is parsed, before the first paint and long before the page's JavaScript on a slow phone:
// a visitor to /reserve?rooms=1 never sees the Entire House price or gets its WhatsApp message, and ?payment=cancelled shows its notice at once.
// BookingWidget (fromUrl) then takes over with the same values.

import { encodeRef, encodeRefScript } from "@/lib/booking/ref-code";

/** While the class is on <html> the options and the price are not painted (their space is kept). */
export const pendingStyle = `.url-pending [data-tier-rooms],.url-pending [data-tier-price],.url-pending [data-tier-sleeps]{visibility:hidden}`;

/** Without JavaScript nothing can read the URL: better no price in the card than maybe the wrong one. */
export const noScriptStyle = `[data-tier-rooms],[data-tier-price],[data-tier-sleeps]{visibility:hidden}`;

/** Goes before the card. */
export const beforeCard = `if(/[?&]rooms=/.test(location.search))document.documentElement.classList.add('url-pending')`;

/**
 * Goes right after the card. `prices`: the price text of each option by its room count, as the server renders it.
 * `priceTag`: the server already wrote "Ref: 000800" for a visitor in the price test (docs/price-test.md); the ad's code replaces it.
 */
export const afterCard = (prices: Record<string, string>, priceTag = "") =>
  `(function(){var d=document,q=new URLSearchParams(location.search),p=${JSON.stringify(prices)},r=q.get('rooms');try{` +
  `if(Object.prototype.hasOwnProperty.call(p,r)){var t=d.querySelector('[data-tier-rooms="'+r+'"]'),s=d.querySelector('[data-tier-selected]');` +
  `if(t&&s&&t!=s){var c=t.className,e=d.querySelector('[data-tier-price]'),u=encodeURIComponent,o=e.textContent;t.className=s.className;s.className=c;e.textContent=p[r];` +
  // The line under the price that says how many the option sleeps: the one for this option.
  `var a=d.querySelector('[data-tier-sleeps="'+r+'"]'),b=d.querySelector('[data-tier-sleeps]:not(.invisible)');if(a&&b){b.classList.add('invisible');a.classList.remove('invisible')}` +
  // The WhatsApp links carry the option and its price in their message: the same swap there.
  `[].forEach.call(d.querySelectorAll('[data-whatsapp-booking]'),function(a){a.setAttribute('href',a.getAttribute('href').replace(u(s.textContent),u(t.textContent)).replace(u(o),u(p[r])))})}}` +
  // An ad guest's Ref line (whatsappAdRef, from the cookie src/proxy.ts sets), so a tap before the page's JavaScript is credited too.
  `try{var m=/(?:^|; )aracuya_utm=([^;]*)/.exec(d.cookie),k=m&&new URLSearchParams(decodeURIComponent(m[1])),f=function(n){return(k.get(n)||'').replace(/[\\x00-\\x1f\\x7f]/g,'').trim().slice(0,100)},` +
  `x=k&&[f('utm_source'),f('utm_campaign')].filter(Boolean).join('-');` +
  `if(x)[].forEach.call(d.querySelectorAll('[data-whatsapp-booking]'),function(a){a.setAttribute('href',a.getAttribute('href')${priceTag && `.replace(encodeURIComponent('\\nRef: ${encodeRef("", priceTag)}'),'')`}+encodeURIComponent('\\nRef: '+${encodeRefScript(priceTag)}(x)))})}catch(z){}` +
  `var n=d.querySelector('[data-payment-notice]');if(n&&q.get('payment')=='cancelled')n.hidden=!1` +
  `}finally{d.documentElement.classList.remove('url-pending')}})()`;
