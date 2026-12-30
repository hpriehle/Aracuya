// "Page opened" ping (docs/page-opened-ping.md). Temporary: remove after the reading.

/**
 * Inline script that netlify/edge-functions/opened-insert.js puts right after <head>, ahead of the stylesheet:
 * one ping per page load to /opened<pathname>. DNT and GPC as in the tracker (public/rr.js).
 * The query keys are not "utm_source" and "ref": src/proxy.ts runs on those and would set cookies.
 */
export const openedScript =
  `(function(){try{var n=navigator;if(n.doNotTrack==='1'||n.globalPrivacyControl===true||window.doNotTrack==='1')return;` +
  `var u='/opened'+location.pathname+'?source='+encodeURIComponent(new URLSearchParams(location.search).get('utm_source')||'')+'&from='+encodeURIComponent(document.referrer);` +
  `if(!(n.sendBeacon&&n.sendBeacon(u)))fetch(u,{method:'POST',keepalive:true}).catch(function(){})}catch(e){}})()`;
