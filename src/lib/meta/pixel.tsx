"use client";

// Browser side of the Meta Pixel. The layout loads fbq only when
// META_PIXEL_ID is set; without it every call here is a no-op.

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { UTM_COOKIE, parseUtm } from "@/lib/referral";

type Params = Record<string, string | number>;

export function trackMeta(name: string, params: Params = {}, eventId?: string) {
  (window as { fbq?: (...args: unknown[]) => void }).fbq?.(
    "track",
    name,
    params,
    eventId ? { eventID: eventId } : undefined
  );
}

/** PageView on every client-side navigation. The layout's inline tag tracks the first load. */
export function MetaPageView() {
  const pathname = usePathname();
  const tracked = useRef(pathname);
  useEffect(() => {
    if (tracked.current === pathname) return;
    tracked.current = pathname;
    trackMeta("PageView");
  }, [pathname]);
  return null;
}

/**
 * Contact on every tap of a WhatsApp link (wa.me) anywhere on the site, with the ad's utm_* params,
 * and the same event_id sent server-side (/api/meta/contact) so Meta counts the pair once.
 */
export function MetaWhatsAppContact() {
  useEffect(() => {
    function onClick(e: MouseEvent) {
      const link = (e.target as Element | null)?.closest?.('a[href*="wa.me/"]');
      if (!link) return;
      const eventId = `CONTACT-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
      const raw = document.cookie.split("; ").find((c) => c.startsWith(`${UTM_COOKIE}=`))?.slice(UTM_COOKIE.length + 1);
      let utm: Params = {};
      try {
        utm = raw ? parseUtm(new URLSearchParams(decodeURIComponent(raw))) : {};
      } catch {} // malformed cookie: send without UTMs
      // The cookie's price is the landing's and may be stale (docs/price-test.md): the server twin of this event carries today's.
      if (utm.utm_term) utm.utm_term = String(utm.utm_term).replace(/^(ab-.*)\.p\d+$/, "$1");
      trackMeta("Contact", utm, eventId);
      fetch("/api/meta/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId, path: window.location.pathname }),
        keepalive: true,
      }).catch(() => {});
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  return null;
}

/** Fires one standard event when the page it sits on is shown. */
export function MetaEvent({ name, params, eventId }: { name: string; params?: Params; eventId?: string }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mount
  useEffect(() => trackMeta(name, params, eventId), []);
  return null;
}
