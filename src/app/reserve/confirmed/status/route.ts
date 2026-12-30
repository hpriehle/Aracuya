// GET /reserve/confirmed/status?reference=ARC-XXXXXXXX — is this payment still waiting for the guest's approval?
// WaitingCheck asks every few seconds; the page itself confirms the booking once this says no.

import { NextRequest, NextResponse } from "next/server";
import { settleUnpaidPaystack } from "@/lib/booking/confirm";
import { verifyTransaction } from "@/lib/payments/paystack";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const reference = request.nextUrl.searchParams.get("reference") ?? "";
  if (!/^ARC-[0-9A-F]{8}$/.test(reference)) return NextResponse.json({ error: "Bad reference" }, { status: 400 });
  try {
    const tx = await verifyTransaction(reference);
    return NextResponse.json({ waiting: tx.status !== "success" && (await settleUnpaidPaystack(tx)) });
  } catch (err) {
    console.error("[reserve/confirmed/status]", err);
    return NextResponse.json({ error: "Could not check" }, { status: 502 });
  }
}
