import { WHATSAPP_NUMBER } from "@/data/rooms";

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
}

const day = (d: string) =>
  new Date(d + "T12:00:00").toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });

/** The prefilled message for a MoMo / Ghana card booking the manager takes by hand. */
export function whatsappBookingText(b: WhatsAppBooking): string {
  return [
    "Hello Aracuya, I'd like to book and pay by Mobile Money / Ghana card.",
    "",
    `Room: ${b.room}`,
    `Check-in: ${day(b.checkIn)}`,
    `Check-out: ${day(b.checkOut)}`,
    `Nights: ${b.nights}`,
    `Guests: ${b.guests}`,
    `Name: ${b.name}`,
    `Phone: ${b.phone}`,
    `Email: ${b.email}`,
    `Total: GH₵${b.totalGhs.toLocaleString("en-US")}`,
  ].join("\n");
}

export const whatsappBookingUrl = (b: WhatsAppBooking) =>
  `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(whatsappBookingText(b))}`;
