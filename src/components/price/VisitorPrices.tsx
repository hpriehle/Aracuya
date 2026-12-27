import { cookies, headers } from "next/headers";
import { PRICE_COOKIE, priceArm, testPrice, tiersFor, type PriceArm } from "@/lib/ab/price";
import { TiersProvider } from "./tiers";

/** The visitor's price arm. With the test off nothing is read, so the page stays a static one. */
export async function visitorArm(): Promise<PriceArm> {
  if (!testPrice()) return "base";
  const [c, h] = await Promise.all([cookies(), headers()]);
  return priceArm(c.get(PRICE_COOKIE)?.value, h.get("user-agent"));
}

/** Gives the booking widget and the price lists below it the visitor's prices. */
export async function VisitorPrices({ children }: { children: React.ReactNode }) {
  return <TiersProvider value={tiersFor(await visitorArm())}>{children}</TiersProvider>;
}
