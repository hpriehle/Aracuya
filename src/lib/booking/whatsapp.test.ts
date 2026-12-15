import { describe, expect, it } from "vitest";
import { whatsappBookingUrl } from "./whatsapp";

describe("whatsappBookingUrl", () => {
  it("opens the booking number with every detail the manager needs, total in cedis", () => {
    const url = whatsappBookingUrl({
      room: "2 Rooms",
      checkIn: "2027-01-08",
      checkOut: "2027-01-10",
      nights: 2,
      guests: 3,
      name: "Ama Mensah",
      email: "ama@example.com",
      phone: "+233 24 123 4567",
      totalGhs: 2700,
    });
    expect(url.startsWith("https://wa.me/233551542355?text=")).toBe(true);
    expect(decodeURIComponent(url.split("?text=")[1])).toBe(
      [
        "Hello Aracuya, I'd like to book and pay by Mobile Money / Ghana card.",
        "",
        "Room: 2 Rooms",
        "Check-in: Fri, Jan 8, 2027",
        "Check-out: Sun, Jan 10, 2027",
        "Nights: 2",
        "Guests: 3",
        "Name: Ama Mensah",
        "Phone: +233 24 123 4567",
        "Email: ama@example.com",
        "Total: GH₵2,700",
      ].join("\n")
    );
  });
});
