"use client";

import { createContext, useContext } from "react";
import { rooms } from "@/data/rooms";
import type { PricingTier } from "@/types/room";

const Prices = createContext<{ tiers: PricingTier[]; tag: string }>({ tiers: rooms[0].pricingTiers, tag: "" });

/** The visitor's prices (docs/price-test.md): today's, unless a page put them in the price test's other arm. */
export const useTiers = () => useContext(Prices).tiers;
/** "p700" / "p800" for a visitor in the price test, else "": goes into the Ref line of their WhatsApp messages. */
export const usePriceTag = () => useContext(Prices).tag;

// A component, not Prices.Provider itself: a server component can only render a client *function*.
export function TiersProvider({ value, tag, children }: { value: PricingTier[]; tag: string; children: React.ReactNode }) {
  return <Prices.Provider value={{ tiers: value, tag }}>{children}</Prices.Provider>;
}
