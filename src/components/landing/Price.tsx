"use client";

import { useCurrency } from "@/context/CurrencyContext";

/** A GH₵ amount that follows the header's USD / GHS switch, as the booking widget's prices do. */
export function Price({ ghs }: { ghs: number }) {
  return useCurrency().formatPrice(ghs);
}
