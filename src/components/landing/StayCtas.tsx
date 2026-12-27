"use client";

import { useEffect, useSyncExternalStore } from "react";
import Link from "next/link";
import { REF_MAX_AGE_SECONDS } from "@/lib/referral";
import { usePriceTag } from "@/components/price/tiers";
import { latestAdCookie, stayLinks } from "./links";

const never = () => () => {};

/** The page's two buttons: the booking flow for this room, and WhatsApp with the offer named. */
export function StayCtas({ rooms, offer }: { rooms: number; offer: string }) {
  const priceTag = usePriceTag(); // follows the server's answer in an open tab (docs/price-test.md)
  // The server render has no query or cookie; the browser fills them in on hydration.
  const search = useSyncExternalStore(never, () => window.location.search, () => "");
  const cookies = useSyncExternalStore(never, () => document.cookie, () => "");
  const links = stayLinks(rooms, offer, search, cookies, priceTag);
  // A visitor who lands on a second ad's page is attributed to that ad: overwrite the first-touch cookie.
  useEffect(() => {
    const ad = latestAdCookie(window.location.search);
    if (ad) document.cookie = `${ad}; max-age=${REF_MAX_AGE_SECONDS}; path=/; samesite=lax${window.location.protocol === "https:" ? "; secure" : ""}`;
  }, []);
  const button =
    "flex w-full items-center justify-center rounded px-8 py-4 font-body text-small font-medium uppercase tracking-wide transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green";

  return (
    <div className="mx-auto w-full max-w-md">
      <Link href={links.book} className={`${button} bg-green text-white hover:bg-green-light`}>
        Check dates and book
      </Link>
      <a
        href={links.whatsapp}
        target="_blank"
        rel="noopener noreferrer"
        className={`${button} mt-3 border border-green text-green hover:bg-green hover:text-white`}
      >
        Book on WhatsApp
      </a>
      <p className="mt-3 text-center font-body text-xs text-gray">
        {/* Same switch and same offer as the booking form (BookingCheckout). */}
        {process.env.NEXT_PUBLIC_PAYSTACK === "on"
          ? "Pay online by card, Mobile Money or Ghana card."
          : "Pay by card online, or by Mobile Money on WhatsApp."}
      </p>
    </div>
  );
}
