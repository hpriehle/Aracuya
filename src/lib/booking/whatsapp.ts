import { WHATSAPP_NUMBER } from "@/data/rooms";
import { UTM_COOKIE, parseUtm } from "@/lib/referral";

export interface WhatsAppBooking {
  room: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  name: string;
  email: string;
  phone: string;
  totalGhs: number;
  /** Short ad reference, e.g. "meta-siteboard-rounds" (whatsappAdRef). */
  adRef?: string;
}

/** "meta-siteboard-rounds" from the aracuya_utm cookie in document.cookie, or "" when the guest didn't come from an ad. */
export function whatsappAdRef(cookies: string): string {
  const raw = cookies.split("; ").find((c) => c.startsWith(`${UTM_COOKIE}=`))?.slice(UTM_COOKIE.length + 1);
  if (!raw) return "";
  let utm: Record<string, string>;
  try {
    utm = parseUtm(new URLSearchParams(decodeURIComponent(raw)));
  } catch {
    return ""; // malformed cookie
  }
  return [utm.utm_source, utm.utm_campaign].filter(Boolean).join("-");
}

/** The Ref line's value: the ad, then the price-test tag of the visitor (docs/price-test.md): "meta-jan.p800", "p800", "meta-jan" or "". */
export const refWithPrice = (adRef: string, priceTag: string) => [adRef, priceTag].filter(Boolean).join(".");

const day = (d: string) =>
  new Date(d + "T12:00:00").toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });

/** The prefilled message for a Mobile Money booking the manager takes by hand. */
export function whatsappBookingText(b: WhatsAppBooking): string {
  return [
    "Hello Aracuya, I'd like to book and pay by Mobile Money.",
    "",
    `Room: ${b.room}`,
    `Check-in: ${day(b.checkIn)}`,
    `Check-out: ${day(b.checkOut)}`,
    `Nights: ${b.nights}`,
    `Guests: ${b.guests}`,
    `Name: ${b.name}`,
    `Phone: ${b.phone}`,
    ...(b.email ? [`Email: ${b.email}`] : []),
    `Total: GH₵${b.totalGhs.toLocaleString("en-US")}`,
    ...(b.adRef ? [`Ref: ${b.adRef}`] : []),
  ].join("\n");
}

export const whatsappBookingUrl = (b: WhatsAppBooking) =>
  `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(whatsappBookingText(b))}`;

/** Every WhatsApp link that isn't a booking button: the "My dates:" and "Guests:" lines, filled when known, so no chat opens empty. */
export const whatsappAskUrl = (dates = "", guests = "") =>
  `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(`Hello Aracuya, I have a question.\nMy dates: ${dates}\nGuests: ${guests}`)}`;

/** "+233 24 123 4567" → "233241234567" for a wa.me link, or "" when it is not a full international number. */
export function waDigits(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return phone.trim().startsWith("+") && digits.length >= 8 && digits.length <= 15 ? digits : "";
}

/**
 * The prefilled message of the booking card's WhatsApp links. `dates`: "Jan 8, 2027 to Jan 10, 2027", or "" before both are picked;
 * `stay`: the nights and total the card shows for them.
 * It ends on open lines the guest completes before sending, so the first message already says when and how many.
 */
export function whatsappCardText(label: string, price: string, dates: string, adRef: string, stay?: { nights: number; totalGhs: number }): string {
  return (
    `Hello, I'd like to book ${label} at Aracuya${dates ? ` from ${dates}` : ""}. (${price}/night)` +
    (stay ? `\nNights: ${stay.nights}\nTotal: GH₵${stay.totalGhs.toLocaleString("en-US")}` : "") +
    `${dates ? "" : "\nMy dates: "}\nGuests: ${adRef ? `\nRef: ${adRef}` : ""}`
  );
}

/** Facebook and Instagram in-app browsers (Android and iOS), where a new window opened from script often goes nowhere. */
export const isInAppBrowser = (userAgent: string) => /FBAN|FBAV|FB_IAB|Instagram/.test(userAgent);

/**
 * Opens a WhatsApp link from a tap: a new tab in a normal browser; the same tab in an in-app browser
 * or when the new tab is blocked, so the guest is never left where nothing happened.
 * Returns true when it went the same-tab way.
 */
export function openWhatsApp(url: string, win: Pick<Window, "open" | "location" | "navigator"> = window): boolean {
  // No "noopener" feature: with it window.open returns null even when the tab opened, and a blocked one can't be told apart.
  const opened = isInAppBrowser(win.navigator.userAgent) ? null : win.open(url, "_blank");
  if (opened) opened.opener = null;
  else win.location.assign(url);
  return !opened;
}

/** A Mobile Money request sent to WhatsApp, as the received state shows it. */
export interface SentRequest {
  /** The page it was sent from: it shows again only there. */
  path: string;
  checkIn: string;
  checkOut: string;
  /** Rooms of the option that was sent: the card opens on it again. */
  rooms: number;
  /** urlStay() of the address it was sent from: that address, met again, is the old one and not a new ask. */
  urlStay: string;
  /** Date.now() when sent. */
  at: number;
  stay: string;
  total: string;
  url: string;
  /** WhatsApp opened in this tab (in-app browser or blocked new tab), so the link must too. */
  sameTab: boolean;
}

const SENT_KEY = "aracuya_wa_sent";
const SENT_TTL_MS = 30 * 60_000;

/** The stay an address asks for (?checkin=&checkout=), as one string to compare. */
export function urlStay(search: string): string {
  const params = new URLSearchParams(search);
  return `${params.get("checkin")}|${params.get("checkout")}`;
}

/** The address asks for nothing new: it is the one the request was sent from, or it names the stay that was sent. */
export function sameAsk(sent: SentRequest, search: string): boolean {
  const stay = urlStay(search);
  return stay === sent.urlStay || stay === `${sent.checkIn}|${sent.checkOut}`;
}

/** Keeps the sent request for this tab: Back from WhatsApp in an in-app browser reloads the page. null forgets it. */
export function saveSentRequest(sent: SentRequest | null, storage?: Storage) {
  try {
    if (sent) (storage ?? sessionStorage).setItem(SENT_KEY, JSON.stringify(sent));
    else (storage ?? sessionStorage).removeItem(SENT_KEY);
  } catch {} // no storage: the received state just doesn't survive a reload
}

/** The request this tab sent from this page in the last 30 minutes, or null. */
export function readSentRequest(path: string, storage?: Storage, now = Date.now()): SentRequest | null {
  try {
    const sent = JSON.parse((storage ?? sessionStorage).getItem(SENT_KEY) ?? "null");
    const age = now - sent?.at;
    return sent?.path === path && age >= 0 && age < SENT_TTL_MS && String(sent.url).startsWith("https://wa.me/") ? sent : null;
  } catch {
    return null;
  }
}
