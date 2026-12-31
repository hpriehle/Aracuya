// GET /api/bot/availability?checkIn=&checkOut= : docs/bot-api.md

import type { NextRequest } from "next/server";
import { botAvailability } from "@/lib/bot/bookings";
import { botCall } from "@/lib/bot/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  return botCall(request, () => botAvailability(searchParams.get("checkIn"), searchParams.get("checkOut")));
}
