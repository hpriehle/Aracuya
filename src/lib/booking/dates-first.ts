import { useSyncExternalStore } from "react";

// "Book on WhatsApp" asks for dates first. The booking card knows whether they are picked; a button elsewhere
// on the page (StayCtas) reads here what the card's own button does: a function asks for the dates, a string is
// its WhatsApp link. null: no card yet.
type CardWhatsApp = (() => void) | string | null;
let current: CardWhatsApp = null;
const listeners = new Set<() => void>();

/** The booking card's "open the calendar and say why", or its WhatsApp link once a message would carry dates (or can't: no calendar). */
export function setCardWhatsApp(next: CardWhatsApp) {
  current = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export const useCardWhatsApp = () => useSyncExternalStore(subscribe, () => current, () => null);
