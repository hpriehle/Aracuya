// POST /api/bot/hold { idempotency_key, rooms, checkIn, checkOut, name, phone, guests, email?, method } : docs/bot-api.md

import type { NextRequest } from "next/server";
import { siteOrigin } from "@/lib/booking/origin";
import { botHold } from "@/lib/bot/bookings";
import { botCall, jsonBody, limit } from "@/lib/bot/http";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return botCall(request, async () => {
    const body = await jsonBody(request);
    limit(`hold:${String(body.phone).replace(/\D/g, "").slice(0, 20)}`, 10, 10 * 60_000);
    return botHold(body, siteOrigin(request));
  });
}
