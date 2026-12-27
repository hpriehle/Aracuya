// Server-side booking quotes. Never trust a price sent by the browser:
// the total is always recomputed here from src/data/rooms.ts.

import type { PricingTier } from "@/types/room";
import { tiersFor, type PriceArm } from "@/lib/ab/price";
import { addDays, eachNight, isDateStr } from "./availability";

export const MAX_NIGHTS = 30;
/** How far ahead guests can book. */
export const MAX_DAYS_AHEAD = 548;

export interface Quote {
  tier: PricingTier;
  checkIn: string;
  checkOut: string;
  nights: number;
  nightlyGhs: number;
  totalGhs: number;
}

export class QuoteError extends Error {}

/** Today's date in Ghana (Africa/Accra is UTC+0). */
export function todayInGhana(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * `arm`: the visitor's price arm, read by the caller from their cookie (priceArm), never from the request body.
 * `pastDays`: how far back check-in may be. Only the hand-entered /booked flow passes it.
 */
export function quote(roomsWanted: unknown, checkIn: unknown, checkOut: unknown, arm: PriceArm = "base", pastDays = 0): Quote {
  const tier = tiersFor(arm).find((t) => t.rooms === roomsWanted);
  if (!tier) throw new QuoteError("Choose 1 room, 2 rooms or the entire house");
  if (!isDateStr(checkIn) || !isDateStr(checkOut)) {
    throw new QuoteError("Choose check-in and check-out dates");
  }
  const today = todayInGhana();
  if (checkIn < addDays(today, -pastDays)) {
    throw new QuoteError(pastDays ? `Check-in can't be more than ${pastDays} days ago` : "Check-in can't be in the past");
  }
  if (checkIn > addDays(today, MAX_DAYS_AHEAD)) {
    throw new QuoteError("That date is too far ahead to book online");
  }
  if (checkOut <= checkIn) throw new QuoteError("Check-out must be after check-in");

  const nights = eachNight(checkIn, checkOut).length;
  if (nights > MAX_NIGHTS) {
    throw new QuoteError(`Online bookings are limited to ${MAX_NIGHTS} nights`);
  }

  return {
    tier,
    checkIn,
    checkOut,
    nights,
    nightlyGhs: tier.price,
    totalGhs: tier.price * nights,
  };
}

/**
 * An open tab can show another price than the server charges now (drawn in another tab, or the price test switched
 * on, off or repriced since it loaded: docs/price-test.md). `shown` = the total on the guest's screen (body.shownGhs).
 * Null when it is the one they would be charged, else the 409 answer that stops the request and names the new price.
 * A tab loaded before this check existed sends none: it shows today's price.
 */
export function shownPriceError(shown: unknown, q: Quote) {
  const onScreen = shown === undefined ? tiersFor("base").find((t) => t.rooms === q.tier.rooms)!.price * q.nights : shown;
  if (onScreen === q.totalGhs) return null;
  const ghs = (n: number) => `GH₵${n.toLocaleString("en-US")}`;
  return {
    // Read by a tab from before this check; the form of now shows its own notice from the numbers.
    error: `The price of this stay is now ${ghs(q.totalGhs)} (${ghs(q.nightlyGhs)} a night). Please reload the page to book at that price.`,
    priceChanged: true,
    nightlyGhs: q.nightlyGhs,
    totalGhs: q.totalGhs,
  };
}

/**
 * GHS per 1 USD, from the same source the site's currency toggle uses.
 * Cached for an hour. Throws rather than guessing: we charge real money with it.
 */
export async function getGhsPerUsd(): Promise<number> {
  const res = await fetch("https://open.er-api.com/v6/latest/USD", {
    next: { revalidate: 3600 },
  });
  if (!res.ok) throw new Error(`Exchange rate fetch failed: ${res.status}`);
  const data = (await res.json()) as { rates?: Record<string, number> };
  const rate = data.rates?.GHS;
  // Sanity bounds: reject obviously broken data instead of mischarging.
  if (!rate || rate < 5 || rate > 50) throw new Error(`Implausible GHS rate: ${rate}`);
  return rate;
}

/** USD cents for a GHS amount, rounded up to the next cent. */
export function ghsToUsdCents(ghs: number, ghsPerUsd: number): number {
  return Math.ceil((ghs / ghsPerUsd) * 100);
}
