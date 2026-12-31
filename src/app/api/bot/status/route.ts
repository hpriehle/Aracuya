// GET /api/bot/status?bookingId= : docs/bot-api.md

import type { NextRequest } from "next/server";
import { botStatus } from "@/lib/bot/bookings";
import { botCall } from "@/lib/bot/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return botCall(request, () => botStatus(request.nextUrl.searchParams.get("bookingId")));
}
