import { describe, expect, it } from "vitest";
import { whatsappBookingUrl, whatsappBookingText, whatsappCardDates, whatsappCardText } from "./whatsapp";
import { internationalPhone } from "@/components/ui/PhoneInput";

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
    expect(url.startsWith("https://wa.me/233597957528?text=")).toBe(true);
    expect(decodeURIComponent(url.split("?text=")[1])).toBe(
      [
        "Hello Aracuya, I'd like to book and pay by Mobile Money.",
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

describe("phone in the WhatsApp text (and on card bookings)", () => {
  it("drops the leading 0 a Ghanaian types before their number", () => {
    const phone = internationalPhone("GH", "0551234567");
    expect(phone).toBe("+233 55 123 4567");
    expect(internationalPhone("GH", "551234567")).toBe(phone);
    expect(whatsappBookingText({
      room: "1 Room", checkIn: "2027-01-08", checkOut: "2027-01-09", nights: 1, guests: 1,
      name: "Kofi", email: "k@example.com", phone, totalGhs: 700,
    })).toContain("Phone: +233 55 123 4567");
  });

  it("keeps a 0 that belongs to the number, and passes through what it can't parse", () => {
    expect(internationalPhone("IT", "06 1234 5678")).toBe("+39 06 1234 5678");
    expect(internationalPhone("US", "2015550123")).toBe("+1 201 555 0123");
    expect(internationalPhone("GH", "12")).toBe("+233 12");
    expect(internationalPhone("GH", "")).toBe("");
  });
});

describe("whatsappCardText", () => {
  it("without dates: asks for them and the guests on open lines", () => {
    expect(whatsappCardText("1 Room", "GH₵700", "", "")).toBe("Hello, I'd like to book 1 Room at Aracuya. (GH₵700/night)\nMy dates: \nGuests: ");
    expect(whatsappCardText("Entire House", "GH₵2,000", "", "meta-xmas")).toBe(
      "Hello, I'd like to book Entire House at Aracuya. (GH₵2,000/night)\nMy dates: \nGuests: \nRef: meta-xmas"
    );
  });
  it("with dates: carries them and asks only for the guests", () => {
    const dates = "Jan 8, 2027 to Jan 10, 2027";
    expect(whatsappCardText("2 Rooms", "GH₵1,350", dates, "")).toBe(`Hello, I'd like to book 2 Rooms at Aracuya from ${dates}. (GH₵1,350/night)\nGuests: `);
    expect(whatsappCardText("2 Rooms", "GH₵1,350", dates, "meta-xmas")).toBe(
      `Hello, I'd like to book 2 Rooms at Aracuya from ${dates}. (GH₵1,350/night)\nGuests: \nRef: meta-xmas`
    );
  });
  it("whatsappCardDates reads the dates back out of the message", () => {
    const dates = "Jan 8, 2027 to Jan 10, 2027";
    expect(whatsappCardDates(whatsappCardText("2 Rooms", "$112.50", dates, "meta-xmas"))).toBe(dates);
    expect(whatsappCardDates(whatsappCardText("2 Rooms", "$112.50", "", "meta-xmas"))).toBe("");
  });
});
