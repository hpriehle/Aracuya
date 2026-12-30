import { cookies, headers } from "next/headers";
import { PRICE_COOKIE, priceArm, testPrice, tiersFor, visitorTag, type PriceArm } from "@/lib/ab/price";
import { TiersProvider } from "./tiers";

/** The visitor's price arm, and whether they are in the test at all. With the test off nothing is read, so the page stays a static one. */
async function visitor(): Promise<{ arm: PriceArm; tag: string }> {
  if (!testPrice()) return { arm: "base", tag: "" };
  const [c, h] = await Promise.all([cookies(), headers()]);
  const held = c.get(PRICE_COOKIE)?.value;
  return { arm: priceArm(held, h.get("user-agent")), tag: visitorTag(held, h.get("user-agent")) };
}

export const visitorArm = async () => (await visitor()).arm;

/** "p700" / "p800" for a visitor in the price test (the price this page shows them), else "". */
export const visitorPriceTag = async () => (await visitor()).tag;

/** Gives the booking widget and the price lists below it the visitor's prices. */
export async function VisitorPrices({ children }: { children: React.ReactNode }) {
  return <TiersProvider value={tiersFor(await visitorArm())} tag={await visitorPriceTag()}>{children}</TiersProvider>;
}
