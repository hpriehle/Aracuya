// GET /reserve/confirmed/status?reference=ARC-XXXXXXXX — is this payment still waiting for the guest's approval?
// WaitingCheck asks every few seconds; the page itself confirms the booking once this says no.

import { NextRequest, NextResponse } from "next/server";
import { settleUnpaidPaystack } from "@/lib/booking/confirm";
import { endedUnpaid, PaystackError, verifyTransaction } from "@/lib/payments/paystack";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const reference = request.nextUrl.searchParams.get("reference") ?? "";
  if (!/^ARC-[0-9A-F]{8}$/.test(reference)) return NextResponse.json({ error: "Bad reference" }, { status: 400 });
  try {
    const tx = await verifyTransaction(reference);
    if (tx.status === "success") return NextResponse.json({ waiting: false });
    // A calendar error only delays freeing the dates; Paystack's answer stands, as on the page.
    const waiting = await settleUnpaidPaystack(tx).catch((err) => {
      console.error("[reserve/confirmed/status] hold not released", err);
      return !endedUnpaid(tx);
    });
    return NextResponse.json({ waiting });
  } catch (err) {
    console.error("[reserve/confirmed/status]", err);
    // Paystack does not know this payment: an answer too, and the page says so.
    if (err instanceof PaystackError && err.unknownReference) return NextResponse.json({ waiting: false });
    return NextResponse.json({ error: "Could not check" }, { status: 502 });
  }
}
