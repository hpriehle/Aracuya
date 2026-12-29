// Netlify scheduled function: removes expired unpaid holds (card or Mobile Money)
// from the booking calendar even when nobody visits the site. See docs/hold-sweep.md.
import { sweepExpiredHolds } from "../../src/lib/booking/calendar";

export default async function holdSweep(): Promise<void> {
  try {
    await sweepExpiredHolds(Date.now(), true);
    console.log("[holds] scheduled sweep done");
  } catch (err) {
    // Never throw: the next run retries, and availability already ignores expired holds.
    console.error("[holds] scheduled sweep failed", err);
  }
}

export const config = { schedule: "*/5 * * * *" };
