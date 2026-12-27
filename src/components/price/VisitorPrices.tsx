import { cookies, headers } from "next/headers";
import { PRICE_COOKIE, nightly, priceArm, testPrice, tiersFor, type PriceArm } from "@/lib/ab/price";
import { TiersProvider } from "./tiers";

/** The visitor's price arm, and whether they are in the test at all. With the test off nothing is read, so the page stays a static one. */
async function visitor(): Promise<{ arm: PriceArm; inTest: boolean }> {
  if (!testPrice()) return { arm: "base", inTest: false };
  const [c, h] = await Promise.all([cookies(), headers()]);
  const held = c.get(PRICE_COOKIE)?.value;
  const arm = priceArm(held, h.get("user-agent"));
  return { arm, inTest: arm === "test" || held === "base" };
}

export const visitorArm = async () => (await visitor()).arm;

/** "p700" / "p800" for a visitor in the price test (the price this page shows them), else "". */
export async function visitorPriceTag(): Promise<string> {
  const { arm, inTest } = await visitor();
  return inTest ? `p${nightly(arm)}` : "";
}

/** Gives the booking widget and the price lists below it the visitor's prices. */
export async function VisitorPrices({ children }: { children: React.ReactNode }) {
  return <TiersProvider value={tiersFor(await visitorArm())} tag={await visitorPriceTag()}>{children}</TiersProvider>;
}
