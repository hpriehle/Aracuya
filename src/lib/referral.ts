// Partner ref links: aracuya.com/any-page?ref=CODE remembers CODE for 30 days
// in a first-party cookie, so a booking made later can be credited to the
// partner. Edge-safe (used by src/proxy.ts): no Node imports here.

export const REF_COOKIE = "aracuya_ref";
export const REF_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** A valid code as given (case kept), or null. Codes: letters, digits, "-", up to 40. */
export function parseRefCode(raw: string | null | undefined): string | null {
  const code = raw?.trim();
  return code && /^[A-Za-z0-9-]{1,40}$/.test(code) ? code : null;
}

// Ad clicks: utm_* and fbclid on any page are kept first-touch for 30 days in
// a cookie the checkout can read (the WhatsApp message carries a short Ref line).
export const UTM_COOKIE = "aracuya_utm";
export const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid"] as const;

/** The known keys from a query string or the cookie, cleaned: no control characters, 100 chars at most. */
export function parseUtm(params: URLSearchParams): Record<string, string> {
  const utm: Record<string, string> = {};
  for (const key of UTM_KEYS) {
    const value = params.get(key)?.replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 100);
    if (value) utm[key] = value;
  }
  return utm;
}

/** "meta / siteboard-rounds / test-ad" for the owner email and calendar, or "" without UTMs. */
export const utmSourceLabel = (u: Record<string, string | undefined>) =>
  [u.utm_source, u.utm_campaign, u.utm_content].filter(Boolean).join(" / ");
