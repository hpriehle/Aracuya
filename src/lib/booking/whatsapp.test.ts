import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { isInAppBrowser, openWhatsApp, readSentRequest, sameAsk, saveSentRequest, whatsappAskUrl, whatsappBookingUrl, whatsappBookingText, whatsappCardDates, whatsappCardText } from "./whatsapp";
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

describe("openWhatsApp", () => {
  const UA = {
    chrome: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    facebookAndroid: "Mozilla/5.0 (Linux; Android 14; SM-A155F Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/489.0.0.66.81;]",
    facebookIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 [FBAN/FBIOS;FBAV/489.0.0.50.106;FBBV/1;]",
    instagram: "Mozilla/5.0 (Linux; Android 14; SM-A155F Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Instagram 359.0.0.59.89 Android",
  };
  const win = (userAgent: string, opened: { opener: unknown } | null) => ({
    navigator: { userAgent },
    open: vi.fn(() => opened),
    location: { assign: vi.fn() },
  });
  const run = (w: ReturnType<typeof win>) => openWhatsApp("https://wa.me/1?text=hi", w as unknown as Window);

  it("knows the Facebook and Instagram in-app browsers from a normal one", () => {
    expect(isInAppBrowser(UA.facebookAndroid)).toBe(true);
    expect(isInAppBrowser(UA.facebookIos)).toBe(true);
    expect(isInAppBrowser(UA.instagram)).toBe(true);
    expect(isInAppBrowser(UA.chrome)).toBe(false);
  });

  it("opens a new tab in a normal browser and stays on the page", () => {
    const tab = { opener: {} };
    const w = win(UA.chrome, tab);
    expect(run(w)).toBe(false);
    expect(w.open).toHaveBeenCalledWith("https://wa.me/1?text=hi", "_blank");
    expect(tab.opener).toBeNull();
    expect(w.location.assign).not.toHaveBeenCalled();
  });

  it("goes to WhatsApp in the same tab when the new tab is blocked (window.open returns null)", () => {
    const w = win(UA.chrome, null);
    expect(run(w)).toBe(true);
    expect(w.location.assign).toHaveBeenCalledWith("https://wa.me/1?text=hi");
  });

  it.each([UA.facebookAndroid, UA.facebookIos, UA.instagram])("goes in the same tab in an in-app browser, without trying a new window", (ua) => {
    const w = win(ua, { opener: {} });
    run(w);
    expect(w.open).not.toHaveBeenCalled();
    expect(w.location.assign).toHaveBeenCalledWith("https://wa.me/1?text=hi");
  });
});

describe("the sent request, kept for a reload", () => {
  const storage = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) } as unknown as Storage;
  };
  const sent = { path: "/reserve", checkIn: "2027-01-08", checkOut: "2027-01-10", rooms: 3, urlStay: "2027-02-05|2027-02-07", at: Date.now(), stay: "1 Room · Fri, Jan 8 – Sun, Jan 10", total: "GH₵1,400", url: "https://wa.me/233597957528?text=hi", sameTab: true };

  it("comes back on the page it was sent from, and only there", () => {
    const s = storage();
    saveSentRequest(sent, s);
    expect(readSentRequest("/reserve", s)).toEqual(sent);
    expect(readSentRequest("/christmas", s)).toBeNull();
  });

  it("is gone after the guest goes back to the calendar", () => {
    const s = storage();
    saveSentRequest(sent, s);
    saveSentRequest(null, s);
    expect(readSentRequest("/reserve", s)).toBeNull();
  });

  it("is null without storage, for a broken value, or a link that isn't WhatsApp", () => {
    expect(readSentRequest("/reserve", undefined)).toBeNull(); // node: no sessionStorage
    const s = storage();
    s.setItem("aracuya_wa_sent", "{oops");
    expect(readSentRequest("/reserve", s)).toBeNull();
    saveSentRequest({ ...sent, url: "https://evil.example/" }, s);
    expect(readSentRequest("/reserve", s)).toBeNull();
  });

  it("is forgotten after 30 minutes", () => {
    const s = storage();
    saveSentRequest(sent, s);
    expect(readSentRequest("/reserve", s, sent.at + 29 * 60_000)).toEqual(sent);
    expect(readSentRequest("/reserve", s, sent.at + 30 * 60_000)).toBeNull();
  });

  it("survives a storage that throws: nothing kept, nothing broken", () => {
    const boom = () => {
      throw new Error("SecurityError");
    };
    const s = { getItem: boom, setItem: boom, removeItem: boom } as unknown as Storage;
    expect(() => saveSentRequest(sent, s)).not.toThrow();
    expect(() => saveSentRequest(null, s)).not.toThrow();
    expect(readSentRequest("/reserve", s)).toBeNull();
  });

  it("wins over the dates the page was opened with, and over none, but not over a newly asked stay", () => {
    // Opened with ?checkin=2027-02-05&checkout=2027-02-07, changed to Jan 8-10, sent, then Back or reload.
    expect(sameAsk(sent, "?checkin=2027-02-05&checkout=2027-02-07&utm_term=ab-x-b")).toBe(true);
    expect(sameAsk(sent, "?checkin=2027-01-08&checkout=2027-01-10")).toBe(true);
    expect(sameAsk({ ...sent, urlStay: "null|null" }, "")).toBe(true);
    // The weekends strip on another page, tapped afterwards.
    expect(sameAsk(sent, "?checkin=2027-02-19&checkout=2027-02-21")).toBe(false);
  });
});

describe("whatsappAskUrl", () => {
  const text = (url: string) => decodeURIComponent(url.split("?text=")[1]);

  it("opens the booking number with open dates and guests lines", () => {
    expect(whatsappAskUrl().startsWith("https://wa.me/233597957528?text=")).toBe(true);
    expect(text(whatsappAskUrl())).toBe("Hello Aracuya, I have a question.\nMy dates: \nGuests: ");
  });

  it("carries the dates and guests when they are known", () => {
    expect(text(whatsappAskUrl("Fri, January 8, 2027 to Sun, January 10, 2027", "3"))).toBe(
      "Hello Aracuya, I have a question.\nMy dates: Fri, January 8, 2027 to Sun, January 10, 2027\nGuests: 3"
    );
  });

  it("no wa.me link in src is built without a prefilled message", () => {
    // A link to a number (digits or a ${...}) that does not go on with ?text=. Use whatsappAskUrl() instead.
    const bare = /wa\.me\/(?:\d+|\$\{[^}]*\})(?!\d|\?text=)/;
    const hits = readdirSync("src", { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile() && !/\.test\.tsx?$/.test(f.name))
      .map((f) => `${f.parentPath}/${f.name}`)
      .filter((p) => bare.test(readFileSync(p, "latin1")));
    expect(hits).toEqual([]);
  });
});
