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
