"use client";

import { useEffect } from "react";
import { clearDraft } from "@/lib/booking/draft";
import { clearStay } from "@/lib/booking/stay";

/** Forgets what the guest typed in the booking form, and the room and dates kept for the next booking card. Only for a paid and confirmed booking: in any other state they may need it again. */
export function ClearDraft() {
  useEffect(() => (clearDraft(), clearStay()), []);
  return null;
}
