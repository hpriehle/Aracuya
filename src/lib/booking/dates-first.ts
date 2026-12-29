import { useSyncExternalStore } from "react";

// "Book on WhatsApp" asks for dates first. The booking card knows whether they are picked; a button elsewhere
// on the page (StayCtas) reads it here. null: nothing to ask, the button is a plain WhatsApp link.
let ask: (() => void) | null = null;
const listeners = new Set<() => void>();

/** The booking card's "open the calendar and say why", or null once a WhatsApp message would carry dates (or can't: no calendar). */
export function setAskDates(next: (() => void) | null) {
  ask = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export const useAskDates = () => useSyncExternalStore(subscribe, () => ask, () => null);
