// GET /api/booking/price — what this visitor pays for 1 Room a night right now, and their price-test tag.
// The pages ask it (src/components/price/tiers.tsx) because a tab can outlive the price it was loaded with (docs/price-test.md).

import { NextRequest, NextResponse } from "next/server";
import { PRICE_COOKIE, nightly, priceArm, visitorTag } from "@/lib/ab/price";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  const held = request.cookies.get(PRICE_COOKIE)?.value;
  const ua = request.headers.get("user-agent");
  return NextResponse.json({ price: nightly(priceArm(held, ua)), tag: visitorTag(held, ua) }, { headers: { "Cache-Control": "no-store" } });
}
