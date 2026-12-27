"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useCurrency } from "@/context/CurrencyContext";
import { rooms } from "@/data/rooms";
import type { PricingTier } from "@/types/room";

const Prices = createContext<{ tiers: PricingTier[]; tag: string; recheck: () => Promise<boolean>; stale: () => boolean }>({
  tiers: rooms[0].pricingTiers,
  tag: "",
  recheck: async () => false,
  stale: () => false,
});

const priceCookie = () => /(?:^|; )aracuya_price=([^;]*)/.exec(document.cookie)?.[1] ?? "";

/** The visitor's prices (docs/price-test.md): today's, unless a page put them in the price test's other arm. */
export const useTiers = () => useContext(Prices).tiers;
/** "p700" / "p800" for a visitor in the price test, else "": goes into the Ref line of their WhatsApp messages. */
export const usePriceTag = () => useContext(Prices).tag;
/** Ask the server for the visitor's price again (after it refused a request at the price shown); false when it gave no answer. */
export const usePriceRecheck = () => useContext(Prices).recheck;
/** True when the visitor's price cookie is not the one the shown price was asked with (drawn in another window a moment ago): ask again before sending anything. */
export const usePriceStale = () => useContext(Prices).stale;

/**
 * The price a night of an option (default: the cheapest) as this visitor pays it now, for the page's text outside the booking card.
 * `switched`: follows the header's USD / GHS switch.
 */
export function TierPrice({ rooms, switched }: { rooms?: number; switched?: boolean }) {
  const tiers = useTiers();
  const { formatPrice } = useCurrency();
  const ghs = rooms ? tiers.find((t) => t.rooms === rooms)!.price : Math.min(...tiers.map((t) => t.price));
  return switched ? formatPrice(ghs) : `GH₵${ghs.toLocaleString("en-US")}`;
}

// A component, not Prices.Provider itself: a server component can only render a client *function*.
export function TiersProvider({ value, tag, children }: { value: PricingTier[]; tag: string; children: React.ReactNode }) {
  // A tab can outlive the price it was loaded with (the visitor was drawn in another tab, or the test was switched on, off
  // or repriced): the server says what this visitor pays now, when the page opens, on every return to the tab and each minute.
  const [live, setLive] = useState<{ price: number; tag: string } | null>(null);
  const askedWith = useRef<string | null>(null); // the price cookie the shown price belongs to
  const stale = useCallback(() => askedWith.current !== null && askedWith.current !== priceCookie(), []);
  const recheck = useCallback(() => {
    const cookie = priceCookie();
    return (
      fetch("/api/booking/price")
        .then((res) => res.json())
        .then((d) => {
          if (typeof d?.price !== "number" || typeof d.tag !== "string") return false;
          setLive((was) => (was?.price === d.price && was?.tag === d.tag ? was : { price: d.price, tag: d.tag }));
          askedWith.current = cookie;
          return true;
        })
        .catch(() => false) // no answer: the booking routes still refuse another total than the one shown
    );
  }, []);
  useEffect(() => {
    const ask = () => void (document.visibilityState === "visible" && recheck());
    askedWith.current ??= priceCookie();
    ask();
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("pageshow", ask);
    window.addEventListener("focus", ask); // a second window side by side: no visibilitychange
    const timer = setInterval(ask, 60_000);
    return () => {
      document.removeEventListener("visibilitychange", ask);
      window.removeEventListener("pageshow", ask);
      window.removeEventListener("focus", ask);
      clearInterval(timer);
    };
  }, [recheck]);
  const shown = useMemo(
    () => ({
      // Only the 1 Room price can differ.
      tiers: live && value.some((t) => t.rooms === 1 && t.price !== live.price) ? value.map((t) => (t.rooms === 1 ? { ...t, price: live.price } : t)) : value,
      tag: live ? live.tag : tag,
      recheck,
      stale,
    }),
    [live, value, tag, recheck, stale]
  );
  return <Prices.Provider value={shown}>{children}</Prices.Provider>;
}
