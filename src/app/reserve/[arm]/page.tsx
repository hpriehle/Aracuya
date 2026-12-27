import { testPrice, type PriceArm } from "@/lib/ab/price";
import { ReserveView } from "../view";

export { metadata } from "../page";

// Price test (docs/price-test.md): /reserve as a visitor holding the price cookie sees it, built once per arm.
// Never opened under its own address: src/proxy.ts serves it under /reserve (and /stay/<audience>) and sends a direct visit back.
export const dynamicParams = false;
export const generateStaticParams = () => (testPrice() ? [{ arm: "base" }, { arm: "test" }] : []);

export default async function ReserveArmPage({ params }: { params: Promise<{ arm: PriceArm }> }) {
  return <ReserveView arm={(await params).arm} inTest />;
}
