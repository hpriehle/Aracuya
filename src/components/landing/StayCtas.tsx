"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import { useAskDates } from "@/lib/booking/dates-first";
import { REF_MAX_AGE_SECONDS } from "@/lib/referral";
import { latestAdCookie, stayLink } from "./links";

const never = () => () => {};

/** The two buttons under the reviews: up to the page's booking card (#book), and WhatsApp with what the card shows, once it has dates. */
export function StayCtas({ offer, priceTag = "" }: { offer: string; priceTag?: string }) {
  // The server render has no query or cookie; the browser fills them in on hydration.
  const search = useSyncExternalStore(never, () => window.location.search, () => "");
  const cookies = useSyncExternalStore(never, () => document.cookie, () => "");
  // A visitor who lands on a second ad's page is attributed to that ad: overwrite the first-touch cookie.
  // A layout effect, so the booking card reads the new cookie for its own "Ref:" line.
  useLayoutEffect(() => {
    const ad = latestAdCookie(window.location.search);
    if (ad) document.cookie = `${ad}; max-age=${REF_MAX_AGE_SECONDS}; path=/; samesite=lax${window.location.protocol === "https:" ? "; secure" : ""}`;
  }, []);
  const askDates = useAskDates();
  const button =
    "flex w-full items-center justify-center rounded px-8 py-4 font-body text-small font-medium uppercase tracking-wide transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green";

  const whatsappStyle = `${button} mt-3 border border-green text-green hover:bg-green hover:text-white`;

  return (
    <div data-stay-ctas className="mx-auto w-full max-w-md">
      <a href="#book" className={`${button} bg-green text-white hover:bg-green-light`}>
        Check dates and book
      </a>
      {askDates ? (
      <button type="button" onClick={askDates} className={`${whatsappStyle} cursor-pointer`}>
        Book on WhatsApp
      </button>
      ) : (
      <a
        href={stayLink(offer, search, cookies, priceTag)}
        // The card's own link carries the room and dates picked there.
        onClick={(e) => {
          const card = document.querySelector<HTMLAnchorElement>("[data-whatsapp-booking]");
          if (card) e.currentTarget.href = card.href;
        }}
        data-whatsapp-stay
        target="_blank"
        rel="noopener noreferrer"
        className={whatsappStyle}
      >
        Book on WhatsApp
      </a>
      )}
      <p className="mt-3 text-center font-body text-xs text-gray">
        {/* Same switch as BookingCheckout: with the Paystack key, Mobile Money is paid on the site too. */}
        {process.env.NEXT_PUBLIC_PAYSTACK === "on"
          ? "Pay online by card or Mobile Money."
          : "Pay by card online, or by Mobile Money on WhatsApp."}
      </p>
    </div>
  );
}
