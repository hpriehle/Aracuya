// POST /api/booked: Abeiku's Booked button marks a paid booking. Contract: docs/booked-endpoint.md

import { NextRequest, NextResponse } from "next/server";
import { markBooked, secretMatches } from "@/lib/booking/booked";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const bearer = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!secretMatches(bearer, process.env.BOOKED_API_SECRET)) {
    return NextResponse.json({ error: "Unauthorized", code: "unauthorized" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "The body must be a JSON object", code: "invalid" }, { status: 400 });
  }
  const { status, body: json } = await markBooked(body as Record<string, unknown>);
  return NextResponse.json(json, { status, headers: { "Cache-Control": "no-store" } });
}
