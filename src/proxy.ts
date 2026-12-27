// Runs only for requests carrying ?ref=CODE (see matcher): remember the
// partner's code in a 30-day first-party cookie (a later ?ref overwrites it)
// and count the click on the partner's Abeiku dashboard. The click report is
// best effort: it waits at most 2 s and never blocks or fails the page.
// It also runs for ad clicks (utm_*, fbclid): the first one is kept 30 days.
// And for /stay/<audience>: the A/B split between the audience page and /reserve (docs/ab-split.md).

import { NextResponse, type NextRequest } from "next/server";
import { REF_COOKIE, REF_MAX_AGE_SECONDS, UTM_COOKIE, parseRefCode, parseUtm } from "@/lib/referral";
import { AB_PATH, abCookie, abTerm, isBot, pickArm, splitOn } from "@/lib/ab/split";
import { PRICE_COOKIE, nightly, priceArm, testPrice, visitorTag, type PriceArm } from "@/lib/ab/price";

const VISIT_URL =
  process.env.ABEIKU_VISIT_URL || "https://abeiku.com/api/public/referral/aracuya/visit";
const VISIT_TIMEOUT_MS = 2000;

export async function proxy(request: NextRequest) {
  const { pathname, searchParams, search, protocol } = request.nextUrl;
  const audience = AB_PATH.exec(pathname)?.[1];
  // In the test: a known audience page, the switch on, a browser, and not sent back by the cookie check (?ab=page).
  const inTest = audience && searchParams.get("ab") !== "page" && !isBot(request.headers.get("user-agent"));
  // Price test (docs/price-test.md): one draw for the whole site, on its own coin, kept as it is once the cookie exists.
  const priced = request.cookies.get(PRICE_COOKIE)?.value;
  const price: PriceArm | null =
    inTest && testPrice() ? (priced === undefined ? (Math.random() < 0.5 ? "base" : "test") : priced === "test" ? "test" : "base") : null;
  // With the split switched off the price test goes on: everyone is in arm "page".
  const arm = inTest ? (splitOn() ? pickArm(request.cookies.get(abCookie(audience))?.value) : price ? "page" : null) : null;
  // A price drawn on this request reaches this request's page: the page reads the cookie.
  if (price && priced === undefined) request.cookies.set(PRICE_COOKIE, price);
  const forward = price && priced === undefined ? { request: { headers: request.headers } } : undefined;
  // /reserve is built once per price arm (src/app/reserve/[arm]): a visitor in the price test gets their arm's page, everyone else the plain one.
  const ua = request.headers.get("user-agent");
  const held = request.cookies.get(PRICE_COOKIE)?.value;
  const reserve = visitorTag(held, ua) ? `/reserve/${priceArm(held, ua)}` : "/reserve";
  // An arm's page opened under its own address would show a price the visitor may not be charged: back to /reserve.
  if (/^\/reserve\/(base|test)\/?$/.test(pathname)) return NextResponse.redirect(new URL(`/reserve${search}`, request.url));
  const toReserve = arm === "control" || (pathname === "/reserve" && reserve !== pathname);
  // The control arm gets /reserve under the landing URL: no redirect, no second round trip on a slow phone.
  const response = toReserve ? NextResponse.rewrite(new URL(`${reserve}${search}`, request.url), forward) : NextResponse.next(forward);
  if (audience || (toReserve && reserve !== "/reserve")) {
    // The two arms share one URL: only the visitor's own browser may keep a copy, and it asks again each time.
    response.headers.set("Cache-Control", "private, max-age=0, must-revalidate");
  }
  if (arm && audience) {
    const cookie = { maxAge: REF_MAX_AGE_SECONDS, path: "/", sameSite: "lax" as const, secure: protocol === "https:" };
    if (request.cookies.get(abCookie(audience))?.value !== arm) response.cookies.set(abCookie(audience), arm, cookie);
    if (price && priced === undefined) response.cookies.set(PRICE_COOKIE, price, cookie);
    // The landing page's ad is the visit's ad (newest wins, as StayCtas does), with the arm as utm_term.
    // A URL without an ad (a return visit, or a reload that carries only our own utm_term) keeps the stored one.
    const ad = parseUtm(searchParams);
    delete ad.utm_term;
    const stored = parseUtm(new URLSearchParams(request.cookies.get(UTM_COOKIE)?.value ?? ""));
    const utm = { ...(Object.keys(ad).length ? ad : stored), utm_term: abTerm(audience, arm, price ? nightly(price) : undefined) };
    response.cookies.set(UTM_COOKIE, new URLSearchParams(utm).toString(), cookie);
  }
  const code = parseRefCode(request.nextUrl.searchParams.get("ref"));
  if (code) {
    response.cookies.set(REF_COOKIE, code, {
      maxAge: REF_MAX_AGE_SECONDS,
      path: "/",
      sameSite: "lax",
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
    });
    await reportVisit(request, code);
  }
  const utm = parseUtm(request.nextUrl.searchParams);
  if (!arm && Object.keys(utm).length && !request.cookies.has(UTM_COOKIE)) {
    response.cookies.set(UTM_COOKIE, new URLSearchParams(utm).toString(), {
      maxAge: REF_MAX_AGE_SECONDS,
      path: "/",
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
    });
  }
  return response;
}

export async function reportVisit(request: NextRequest, code: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VISIT_TIMEOUT_MS);
  try {
    const ip =
      request.headers.get("x-nf-client-connection-ip") ??
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      null;
    await fetch(VISIT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: code.toLowerCase(),
        ip_hash: await hashIp(ip),
        user_agent: request.headers.get("user-agent"),
        referer: request.headers.get("referer"),
        country: parseCountry(request.headers.get("x-nf-geo")),
      }),
      signal: controller.signal,
    });
  } catch {
    // Abeiku down or slow: the visitor still gets the page and the cookie.
  } finally {
    clearTimeout(timer);
  }
}

async function hashIp(ip: string | null): Promise<string | null> {
  if (!ip) return null;
  const day = new Date().toISOString().slice(0, 10);
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${ip}|${day}`));
  return Array.from(new Uint8Array(buf))
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Netlify's x-nf-geo is JSON, sometimes base64-encoded. */
export function parseCountry(nfGeo: string | null): string | null {
  if (!nfGeo) return null;
  for (const text of [nfGeo, safeAtob(nfGeo)]) {
    if (!text) continue;
    try {
      const code = JSON.parse(text)?.country?.code;
      if (typeof code === "string") return code;
    } catch {
      // try the next form
    }
  }
  return null;
}

function safeAtob(s: string): string | null {
  try {
    return atob(s);
  } catch {
    return null;
  }
}

export const config = {
  // Next needs a literal here (no .map): one entry per query key.
  matcher: [
    { source: "/((?!api/|_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)", has: [{ type: "query", key: "ref" }] },
    { source: "/((?!api/|_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)", has: [{ type: "query", key: "utm_source" }] },
    { source: "/((?!api/|_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)", has: [{ type: "query", key: "utm_medium" }] },
    { source: "/((?!api/|_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)", has: [{ type: "query", key: "utm_campaign" }] },
    { source: "/((?!api/|_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)", has: [{ type: "query", key: "utm_content" }] },
    { source: "/((?!api/|_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)", has: [{ type: "query", key: "utm_term" }] },
    { source: "/((?!api/|_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)", has: [{ type: "query", key: "fbclid" }] },
    // The A/B split runs on every landing-page request, with or without a query.
    { source: "/stay/:audience" },
    // Price test: only a visitor holding the price cookie leaves the plain static /reserve.
    { source: "/reserve", has: [{ type: "cookie", key: "aracuya_price" }] },
    { source: "/reserve/:arm(base|test)" },
  ],
};
