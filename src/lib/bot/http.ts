// The door of every /api/bot call: secret, rate limit, and errors as { error, code }.

import { NextRequest, NextResponse } from "next/server";
import { secretMatches } from "@/lib/booking/booked";
import { CalendarNotConfiguredError } from "@/lib/booking/calendar";
import { QuoteError } from "@/lib/booking/pricing";
import { PaystackNotConfiguredError } from "@/lib/payments/paystack";
import { StripeNotConfiguredError } from "@/lib/payments/stripe";
import { BotError } from "./bookings";

// shortcut: per-instance memory, like the site's own limit; move to a shared store if the bot runs away.
const calls = new Map<string, number[]>();

/** Throws 429 past `max` calls per `windowMs` for this bucket. */
export function limit(bucket: string, max: number, windowMs: number) {
  const now = Date.now();
  // Forget phones that went quiet, so the map stays small.
  if (calls.size > 1000) for (const [k, t] of calls) if (now - t[t.length - 1] > 10 * 60_000) calls.delete(k);
  const recent = (calls.get(bucket) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) throw new BotError(429, "rate_limited", "Too many requests. Wait a few minutes");
  calls.set(bucket, [...recent, now]);
}

export async function botCall(request: NextRequest, run: () => Promise<object>): Promise<NextResponse> {
  const answer = (status: number, body: object) =>
    NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

  const secret = process.env.BOT_API_SECRET;
  // A secret under 16 characters counts as not set (secretMatches).
  if (!secret || secret.length < 16) return answer(503, { error: "The bot calls are switched off", code: "not_configured" });
  if (!secretMatches(request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1], secret)) {
    return answer(401, { error: "Unauthorized", code: "unauthorized" });
  }

  try {
    // One caller serves every guest, so this only stops a runaway loop; holds are limited per phone.
    limit("all", 300, 60_000);
    return answer(200, await run());
  } catch (err) {
    if (err instanceof BotError) return answer(err.status, { error: err.message, code: err.code, ...err.extra });
    if (err instanceof QuoteError) return answer(400, { error: err.message, code: "invalid" });
    if (
      err instanceof CalendarNotConfiguredError ||
      err instanceof StripeNotConfiguredError ||
      err instanceof PaystackNotConfiguredError
    ) {
      console.error("[bot] not configured:", (err as Error).message);
      return answer(503, { error: "Booking is not available right now", code: "not_configured" });
    }
    console.error("[bot]", request.nextUrl.pathname, err);
    return answer(502, { error: "The calendar or the payment provider could not be reached. Try again", code: "upstream" });
  }
}

export async function jsonBody(request: NextRequest): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BotError(400, "invalid", "The body must be a JSON object");
  }
  return body;
}
