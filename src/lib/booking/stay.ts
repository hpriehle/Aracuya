// The room and dates a guest chose on a booking card, kept for this tab only (sessionStorage), so the card of the
// next page they open shows them too. Only the guest's own choice is kept, never what a page filled in by itself.

import { rooms } from "@/data/rooms";
import { isDateStr } from "@/lib/booking/availability";

const KEY = "aracuya_stay";

export interface Stay {
  /** pricingTiers[].rooms of the option the guest tapped. */
  rooms?: number;
  /** Both or neither. */
  checkIn?: string;
  checkOut?: string;
}

function stored(): Record<string, unknown> {
  const s = JSON.parse(sessionStorage.getItem(KEY) ?? "{}");
  return s && typeof s === "object" ? s : {};
}

/** Anything missing, not understood or over (arrival before `today`, Ghana's date) is left out. The nights still have to be checked. */
export function readStay(today = new Date().toISOString().slice(0, 10)): Stay {
  try {
    const { rooms: n, checkIn, checkOut } = stored();
    const stay: Stay = {};
    if (rooms[0].pricingTiers.some((t) => t.rooms === n)) stay.rooms = n as number;
    if (isDateStr(checkIn) && isDateStr(checkOut) && checkIn >= today && checkOut > checkIn) Object.assign(stay, { checkIn, checkOut });
    return stay;
  } catch {
    return {};
  }
}

/** Adds to what is kept. An arrival without a leaving day (checkOut "") is kept as it is: readStay then gives no dates. */
export function keepStay(part: Stay) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...stored(), ...part }));
  } catch {} // no storage: the next page opens empty, as it always did
}

export function clearStay() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}

/**
 * Is ?rooms= in the address the page's own? A /stay page writes its room there by itself (presetRoomsScript), and that
 * is not a link the guest followed: it was not in the address the page was loaded with (`loaded`). A reload loads the
 * address with it, so what each page wrote is remembered for the tab.
 */
export function pageWroteRooms(path: string, search: string, loaded?: string): boolean {
  const rooms = new URLSearchParams(search).get("rooms");
  if (!path.startsWith("/stay/") || rooms === null) return false;
  let wrote = false;
  try {
    loaded ??= performance.getEntriesByType("navigation")[0]?.name;
    const first = new URL(loaded ?? "");
    wrote = first.pathname === path && !first.searchParams.has("rooms");
  } catch {} // not known: the address wins, as before
  try {
    if (wrote) sessionStorage.setItem(`${KEY}_wrote:${path}`, rooms);
    return wrote || sessionStorage.getItem(`${KEY}_wrote:${path}`) === rooms;
  } catch {
    return wrote;
  }
}
