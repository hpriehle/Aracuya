"use client";

import { useSyncExternalStore } from "react";
import { whatsappCardDates } from "@/lib/booking/whatsapp";
import { stayWhatsapp } from "./links";

// The booking card keeps the picked dates in its own state; its WhatsApp link (data-whatsapp-booking) is where they show.
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["href"] });
  return () => observer.disconnect();
}
function cardDates() {
  const href = document.querySelector("[data-whatsapp-booking]")?.getAttribute("href");
  return href ? whatsappCardDates(new URL(href).searchParams.get("text") ?? "") : "";
}

/** A "Book on WhatsApp" link away from the page's booking card that names the dates picked on that card. */
export function CardDatesWhatsapp({ offer, className }: { offer: string; className: string }) {
  const dates = useSyncExternalStore(subscribe, cardDates, () => "");
  return (
    <a href={stayWhatsapp(offer, "", dates)} target="_blank" rel="noopener noreferrer" className={className}>
      Book on WhatsApp
    </a>
  );
}
