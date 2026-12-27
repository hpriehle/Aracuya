// A/B split of the ad landing pages (docs/ab-split.md): a visitor to /stay/<audience> is put in
// arm "page" (the audience page) or "control" (today's /reserve, served under the same URL).
// Edge-safe (used by src/proxy.ts): no Node imports here.

/** The pages under test: the keys of `audiences` in src/app/stay/[audience]/page.tsx. */
export const AB_PATH = /^\/stay\/(couples|groups|weekend)\/?$/;

export type Arm = "page" | "control";

/** One cookie per audience, value = the arm, kept 30 days from the first visit. */
export const abCookie = (audience: string) => `aracuya_ab_${audience}`;

/** How the arm travels with the visit: utm_term in the URL (the tracker) and in the aracuya_utm cookie (Meta, bookings). */
/** With the price test on (docs/price-test.md) the visitor's 1 Room price follows: ab-couples-page.p700. */
export const abTerm = (audience: string, arm: Arm, nightlyGhs?: number) => `ab-${audience}-${arm}${nightlyGhs ? `.p${nightlyGhs}` : ""}`;

/** The switch: AB_SPLIT=off sends every visitor to the audience page. Anything else, or unset, is on. */
export const splitOn = (env = process.env.AB_SPLIT) => env !== "off";

/** Crawlers and link previews always get the audience page and no cookie. CUBOT is a phone brand, not a bot; "WhatsApp/2.x" is its link-preview fetcher. */
export const isBot = (ua: string | null) => !ua || /(?<!cu)bot|crawl|spider|facebookexternalhit|^whatsapp\/|preview|lighthouse|headless/i.test(ua);

/** The arm a visitor already has (their cookie), or a new one, half and half. */
export function pickArm(cookie: string | undefined, random = Math.random()): Arm {
  return cookie === "page" || cookie === "control" ? cookie : random < 0.5 ? "page" : "control";
}

/**
 * Inline script for the first screen of each arm, run before the tracker (public/rr.js, deferred):
 * with the arm's cookie it writes utm_term=ab-<audience>-<arm> into the URL, so the tracker's
 * session carries the arm. Without the cookie (cookies off) the visitor is not in the test:
 * the control arm sends them to the audience page (?ab=page, which src/proxy.ts never splits).
 * Price test (docs/price-test.md, `price` = priceTag() while it is on): the term ends in the price of
 * the visitor's price cookie (.p700 or .p<test>). A page shown at the test price whose price cookie
 * was refused goes to ?ab=page too, where no price is drawn: that visitor sees today's price everywhere.
 */
export const abTagScript = (arm: Arm, price: { base: number; test: number; shown: "base" | "test" } | null = null) =>
  `(function(){var m=${AB_PATH}.exec(location.pathname);if(!m)return;` +
  `var q=new URLSearchParams(location.search),u=location.pathname+'?',c=document.cookie.split('; ');` +
  (price?.shown === "test" ? `if(c.indexOf('aracuya_price=test')<0&&q.get('ab')!='page'){q.set('ab','page');location.replace(u+q);return}` : "") +
  `if(c.indexOf('aracuya_ab_'+m[1]+'=${arm}')>=0){q.set('utm_term','ab-'+m[1]+'-${arm}'` +
  (price ? `+(c.indexOf('aracuya_price=test')>=0?'.p${price.test}':c.indexOf('aracuya_price=base')>=0?'.p${price.base}':'')` : "") +
  `);history.replaceState(history.state,'',u+q+location.hash)}` +
  (arm === "control" ? `else{q.set('ab','page');location.replace(u+q)}` : "") +
  `})()`;
