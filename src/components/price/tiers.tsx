"use client";

import { createContext, useContext } from "react";
import { rooms } from "@/data/rooms";
import type { PricingTier } from "@/types/room";

const Tiers = createContext<PricingTier[]>(rooms[0].pricingTiers);

/** The visitor's prices (docs/price-test.md): today's, unless a page put them in the price test's other arm. */
export const useTiers = () => useContext(Tiers);
// A component, not Tiers.Provider itself: a server component can only render a client *function*.
export function TiersProvider({ value, children }: { value: PricingTier[]; children: React.ReactNode }) {
  return <Tiers.Provider value={value}>{children}</Tiers.Provider>;
}
