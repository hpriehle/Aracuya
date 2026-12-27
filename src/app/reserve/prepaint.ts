// /reserve is a static page, so its HTML always carries the cheapest option. These inline scripts run
// while the page is parsed, before the first paint and long before the page's JavaScript on a slow phone:
// a visitor to /reserve?rooms=3 never sees the 1 Room price or gets its WhatsApp message, and ?payment=cancelled shows its notice at once.
// BookingWidget (fromUrl) then takes over with the same values.

/** While the class is on <html> the options and the price are not painted (their space is kept). */
export const pendingStyle = `.url-pending [data-tier-rooms],.url-pending [data-tier-price]{visibility:hidden}`;

/** Without JavaScript nothing can read the URL: better no price in the card than maybe the wrong one. */
export const noScriptStyle = `[data-tier-rooms],[data-tier-price]{visibility:hidden}`;

/** Goes before the card. */
export const beforeCard = `if(/[?&]rooms=/.test(location.search))document.documentElement.classList.add('url-pending')`;

/** Goes right after the card. `prices`: the price text of each option by its room count, as the server renders it. */
export const afterCard = (prices: Record<string, string>) =>
  `(function(){var d=document,q=new URLSearchParams(location.search),p=${JSON.stringify(prices)},r=q.get('rooms');try{` +
  `if(Object.prototype.hasOwnProperty.call(p,r)){var t=d.querySelector('[data-tier-rooms="'+r+'"]'),s=d.querySelector('[data-tier-selected]');` +
  `if(t&&s&&t!=s){var c=t.className,e=d.querySelector('[data-tier-price]'),u=encodeURIComponent,o=e.textContent;t.className=s.className;s.className=c;e.textContent=p[r];` +
  // The WhatsApp links carry the option and its price in their message: the same swap there.
  `[].forEach.call(d.querySelectorAll('[data-whatsapp-booking]'),function(a){a.setAttribute('href',a.getAttribute('href').replace(u(s.textContent),u(t.textContent)).replace(u(o),u(p[r])))})}}` +
  `var n=d.querySelector('[data-payment-notice]');if(n&&q.get('payment')=='cancelled')n.hidden=!1` +
  `}finally{d.documentElement.classList.remove('url-pending')}})()`;

/**
 * Price test (docs/price-test.md), emitted only while it is on. Back, or a restored tab, shows the browser's stored copy of
 * this page without asking src/proxy.ts: it may be the page of before the visitor's price was drawn. `built` = the arm this
 * page was built for ("" = the plain page). If the price cookie asks for another one, nothing is shown and the page is
 * fetched again. Once per address and cookie, so a crawler (the plain page whatever its cookie) cannot loop.
 */
export const armCheck = (built: string) =>
  `(function(){function k(){var m=/(?:^|; )aracuya_price=(test|base)(?:;|$)/.exec(document.cookie),w=m?m[1]:'';if(w==${JSON.stringify(built)})return;` +
  `try{var g=location.pathname+location.search+'|'+w;if(sessionStorage.getItem('aracuya_price_reload')==g)return;sessionStorage.setItem('aracuya_price_reload',g)}catch(e){return}` +
  `document.documentElement.style.visibility='hidden';location.reload()}` +
  // pageshow: a page restored from the back/forward cache runs no script again.
  `k();addEventListener('pageshow',function(e){if(e.persisted)k()})})()`;
