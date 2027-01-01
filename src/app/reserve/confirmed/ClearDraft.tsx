"use client";

import { useEffect } from "react";
import { clearDraft } from "@/lib/booking/draft";

/** Forgets what the guest typed in the booking form. Only for a paid and confirmed booking: in any other state they may need it again. */
export function ClearDraft() {
  useEffect(clearDraft, []);
  return null;
}
