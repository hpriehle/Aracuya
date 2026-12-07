// POST /api/paystack/webhook
// Paystack dashboard → Settings → API Keys & Webhooks → Webhook URL
//   https://<site>/api/paystack/webhook
// Signed with PAYSTACK_SECRET_KEY (x-paystack-signature). Only charge.success
// matters; the transaction is re-fetched from Paystack before confirming.

import { NextRequest, NextResponse } from "next/server";
import { finalizePaystackTransaction } from "@/lib/booking/confirm";
import { isValidWebhookSignature, verifyTransaction } from "@/lib/payments/paystack";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (!isValidWebhookSignature(raw, request.headers.get("x-paystack-signature"))) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  let event: { event?: string; data?: { reference?: string } };
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const reference = event.data?.reference;
  if (event.event === "charge.success" && reference) {
    try {
      await finalizePaystackTransaction(await verifyTransaction(reference));
    } catch (err) {
      // 500 makes Paystack retry; finalizing is idempotent.
      console.error("[paystack/webhook]", reference, err);
      return NextResponse.json({ error: "Handler failed" }, { status: 500 });
    }
  }
  return NextResponse.json({ received: true });
}
