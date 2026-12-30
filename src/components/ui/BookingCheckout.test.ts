// Which payment method leads on load: Mobile Money for Ghana timezones, card for everyone else.

import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WhatsAppReceived, inGhanaTimezone, sendWhatsAppRequest } from "./BookingCheckout";
import { rooms } from "@/data/rooms";
import { whatsappBookingText, whatsappBookingUrl } from "@/lib/booking/whatsapp";

const withTimezone = (timeZone: string) => {
  const real = Intl.DateTimeFormat;
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(() => new real("en-US", { timeZone }));
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("inGhanaTimezone", () => {
  it("is true in Africa/Accra, so Mobile Money is first and selected", () => {
    withTimezone("Africa/Accra");
    expect(inGhanaTimezone()).toBe(true);
  });
  it("is false in a US timezone, so International card is first and selected", () => {
    withTimezone("America/New_York");
    expect(inGhanaTimezone()).toBe(false);
  });
});

const booking = {
  room: "1 Room",
  checkIn: "2027-01-08",
  checkOut: "2027-01-10",
  nights: 2,
  guests: 2,
  name: "Ama Mensah",
  email: "",
  phone: "+233 24 123 4567",
  totalGhs: 1400,
  adRef: "101",
};

describe("sendWhatsAppRequest", () => {
  it("sends the lead and the Meta Lead once, with one event id, before leaving for WhatsApp in the same tab", () => {
    const calls: string[] = [];
    const fetchMock = vi.fn((..._args: unknown[]) => (calls.push("lead"), Promise.resolve(new Response("{}"))));
    const fbq = vi.fn((..._args: unknown[]) => calls.push("pixel"));
    const open = vi.fn(() => null); // new tab blocked
    const assign = vi.fn(() => calls.push("leave"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { fbq, open, location: { assign }, navigator: { userAgent: "Chrome" } });

    const url = whatsappBookingUrl(booking);
    expect(sendWhatsAppRequest({ rooms: 1, name: "Ama Mensah", guests: 2 }, 1400, url)).toBe(true);

    expect(calls).toEqual(["lead", "pixel", "leave"]);
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/api/booking/lead");
    expect(init.keepalive).toBe(true);
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ rooms: 1, name: "Ama Mensah", guests: 2 });
    expect(body.eventId).toMatch(/^LEAD-/);
    expect(fbq).toHaveBeenCalledWith("track", "Lead", { value: 1400, currency: "GHS" }, { eventID: body.eventId });
    expect(assign).toHaveBeenCalledWith(url);
  });
});

describe("the form and the Paystack key", () => {
  const form = async (paystack: string) => {
    vi.resetModules(); // the switch is read when the module loads
    vi.stubEnv("NEXT_PUBLIC_PAYSTACK", paystack);
    withTimezone("Africa/Accra"); // Mobile Money selected
    const { BookingCheckout } = await import("./BookingCheckout");
    const { CurrencyProvider } = await import("@/context/CurrencyContext");
    const props = { variant: "light", tier: rooms[0].pricingTiers[0], checkIn: "2027-01-08", checkOut: "2027-01-10", nights: 2, whatsappUrl: "https://wa.me/1", onBack() {}, onWhatsAppSent() {} } as const;
    return renderToStaticMarkup(createElement(CurrencyProvider, null, createElement(BookingCheckout, props)));
  };
  afterEach(() => vi.unstubAllEnvs());

  it("key set: Mobile Money is paid on the site, with no way to book on WhatsApp", async () => {
    const html = await form("on");
    expect(html).toContain("Continue to secure payment");
    expect(html).not.toMatch(/Can&#x27;t pay online|Request your booking|book on WhatsApp|Continue on WhatsApp/);
    expect(html).toContain("send us a message on WhatsApp");
  });
  it("no key: Mobile Money continues on WhatsApp", async () => {
    const html = await form("");
    expect(html).toContain("book on WhatsApp");
    expect(html).toContain("Continue on WhatsApp");
  });
});

describe("WhatsAppReceived", () => {
  const sent = { path: "/reserve", checkIn: "2027-01-08", checkOut: "2027-01-10", rooms: 1, urlStay: "null|null", at: 0, stay: "1 Room · Fri, Jan 8 – Sun, Jan 10", total: "GH₵1,400", url: whatsappBookingUrl(booking), sameTab: false };
  const render = (sameTab: boolean) =>
    renderToStaticMarkup(createElement(WhatsAppReceived, { isDark: false, sent: { ...sent, sameTab }, onBack: () => {} }));
  const html = render(false);

  it("says what was received and that nothing is paid or held", () => {
    expect(html).toContain("We received your request");
    expect(html).toContain("1 Room · Fri, Jan 8 – Sun, Jan 10");
    expect(html).toContain("GH₵1,400");
    expect(html).toContain("Nothing is paid or held yet.");
    expect(html).toContain("+233 59 795 7528");
    expect(html).toContain("Change dates or rooms");
  });

  it("has a real link to WhatsApp with the full message, the Ref line once, and no form to send again", () => {
    const href = html.match(/<a href="([^"]+)"/)![1].replace(/&amp;/g, "&").replace(/&#x27;/g, "'");
    expect(href.startsWith("https://wa.me/233597957528?text=")).toBe(true);
    const text = decodeURIComponent(href.split("?text=")[1]);
    expect(text).toBe(whatsappBookingText(booking));
    expect(text.match(/^Ref: 101$/gm)).toHaveLength(1);
    expect(html).toContain(">Open WhatsApp</a>");
    expect(html).not.toMatch(/<form|type="submit"/);
  });

  it("opens the link in a new tab in a normal browser, in the same tab where WhatsApp took the tab", () => {
    expect(html).toMatch(/<a href="[^"]+" target="_blank"/);
    expect(render(true)).not.toContain("target=");
  });
});
