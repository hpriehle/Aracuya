// What a guest typed in the booking form, kept for this tab only (sessionStorage), so it is still there
// after "Change dates or rooms", a reload, or the way back from the payment page.

import { getCountries, type CountryCode } from "libphonenumber-js/min";

const KEY = "aracuya_form_draft";

export interface Draft {
  /** Only when the guest picked one: the form's first country says nothing about the guest. */
  country?: CountryCode;
  /** The number as typed, without the country code. */
  national?: string;
  name?: string;
  email?: string;
  guests?: number;
  /** Only when the guest tapped one. */
  method?: "card" | "momo";
}

const text = (v: unknown) => (typeof v === "string" ? v : undefined);

/** Anything missing or not understood is left out. */
export function readDraft(): Draft {
  try {
    const d = JSON.parse(sessionStorage.getItem(KEY) ?? "{}");
    return {
      country: getCountries().find((c) => c === d.country),
      national: text(d.national),
      name: text(d.name),
      email: text(d.email),
      guests: Number.isInteger(d.guests) && d.guests > 0 ? d.guests : undefined,
      method: d.method === "card" || d.method === "momo" ? d.method : undefined,
    };
  } catch {
    return {};
  }
}

export function writeDraft(draft: Draft) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(draft));
  } catch {} // no storage: the form is empty next time, as it always was
}

export function clearDraft() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}
