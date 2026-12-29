// A/B split of the ad landing pages (docs/ab-split.md): a visitor to /stay/<audience> is put in
// arm "page" (the audience page) or "control" (today's /reserve, served under the same URL).
// Edge-safe (used by src/proxy.ts): no Node imports here.

/** The pages under test: the keys of `audiences` in src/app/stay/[audience]/page.tsx. */
export const AB_PATH = /^\/stay\/(couples|groups|weekend)\/?$/;

export type Arm = "page" | "control";

/** One cookie per audience, value = the arm, kept 30 days from the first visit. */
export const abCookie = (audience: string) => `aracuya_ab_${audience}`;

/** How the arm travels with the visit: utm_term in the URL (the tracker) and in the aracuya_utm cookie (Meta, bookings). */
export const abTerm = (audience: string, arm: Arm) => `ab-${audience}-${arm}`;

/** The switch: AB_SPLIT=off sends every visitor to the audience page. Anything else, or unset, is on. */
export const splitOn = (env = process.env.AB_SPLIT) => env !== "off";

/** Crawlers and link previews always get the audience page and no cookie. CUBOT is a phone brand, not a bot. */
export const isBot = (ua: string | null) => !ua || /(?<!cu)bot|crawl|spider|facebookexternalhit|preview|lighthouse|headless/i.test(ua);

/** The arm a visitor already has (their cookie), or a new one, half and half. */
export function pickArm(cookie: string | undefined, random = Math.random()): Arm {
  return cookie === "page" || cookie === "control" ? cookie : random < 0.5 ? "page" : "control";
}

/**
 * Inline script for the first screen of each arm, run before the tracker (public/rr.js, deferred):
 * with the arm's cookie it writes utm_term=ab-<audience>-<arm> into the URL, so the tracker's
 * session carries the arm. Without the cookie (cookies off) the visitor is not in the test:
 * the control arm sends them to the audience page (?ab=page, which src/proxy.ts never splits).
 */
export const abTagScript = (arm: Arm) =>
  `(function(){var m=${AB_PATH}.exec(location.pathname);if(!m)return;` +
  `var q=new URLSearchParams(location.search),u=location.pathname+'?';` +
  `if(document.cookie.split('; ').indexOf('aracuya_ab_'+m[1]+'=${arm}')>=0){q.set('utm_term','ab-'+m[1]+'-${arm}');history.replaceState(history.state,'',u+q+location.hash)}` +
  (arm === "control" ? `else{q.set('ab','page');location.replace(u+q)}` : "") +
  `})()`;
