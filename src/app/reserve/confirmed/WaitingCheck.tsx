"use client";

import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 5000;
export const MAX_CHECKS = 36; // three minutes

/**
 * Asks until the payment is settled (true), or the limit or `signal` ends it (false).
 * A failed ask counts as still waiting: router.refresh() on a dropped connection would leave the page.
 */
export async function untilSettled(reference: string, signal: AbortSignal): Promise<boolean> {
  for (let i = 0; i < MAX_CHECKS; i++) {
    await new Promise((resolve) => setTimeout(resolve, EVERY_MS));
    if (signal.aborted) return false;
    try {
      const res = await fetch(`/reserve/confirmed/status?reference=${reference}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (res.ok && (await res.json()).waiting === false) return true;
    } catch {}
  }
  return false;
}

/** On the "Waiting for your approval" state: turns the page into the settled one without a reload by the guest. */
export function WaitingCheck({ reference }: { reference: string }) {
  const router = useRouter();
  const [stopped, setStopped] = useState(false);

  useEffect(() => {
    const leaving = new AbortController();
    untilSettled(reference, leaving.signal).then((settled) => {
      if (leaving.signal.aborted) return;
      // One transition: the button shows only if the refreshed page is still waiting.
      startTransition(() => {
        if (settled) router.refresh();
        setStopped(true);
      });
    });
    return () => leaving.abort();
  }, [reference, router]);

  return stopped ? (
    <button
      type="button"
      onClick={() => window.location.reload()}
      className="mt-6 inline-flex w-full cursor-pointer items-center justify-center rounded border border-cream/40 px-8 py-3.5 font-body text-small font-medium uppercase tracking-wide text-cream transition-all duration-300 hover:border-cream"
    >
      Check again
    </button>
  ) : (
    <p className="mt-3 font-body text-small text-cream/70">This page checks by itself every few seconds.</p>
  );
}
