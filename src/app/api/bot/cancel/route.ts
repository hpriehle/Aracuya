// POST /api/bot/cancel { bookingId } : docs/bot-api.md

import type { NextRequest } from "next/server";
import { botCancel } from "@/lib/bot/bookings";
import { botCall, jsonBody } from "@/lib/bot/http";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return botCall(request, async () => botCancel((await jsonBody(request)).bookingId));
}
