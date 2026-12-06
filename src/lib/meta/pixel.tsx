"use client";

// Browser side of the Meta Pixel. The layout loads fbq only when
// META_PIXEL_ID is set; without it every call here is a no-op.

import { useEffect } from "react";
import { usePathname } from "next/navigation";

type Params = Record<string, string | number>;

export function trackMeta(name: string, params: Params = {}, eventId?: string) {
  (window as { fbq?: (...args: unknown[]) => void }).fbq?.(
    "track",
    name,
    params,
    eventId ? { eventID: eventId } : undefined
  );
}

/** PageView on the first load and on every client-side navigation. */
export function MetaPageView() {
  const pathname = usePathname();
  useEffect(() => trackMeta("PageView"), [pathname]);
  return null;
}

/** Fires one standard event when the page it sits on is shown. */
export function MetaEvent({ name, params, eventId }: { name: string; params?: Params; eventId?: string }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mount
  useEffect(() => trackMeta(name, params, eventId), []);
  return null;
}
