// Which payment method leads on load: Mobile Money for Ghana timezones, card for everyone else.

import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WhatsAppReceived, inGhanaTimezone, sendWhatsAppRequest } from "./BookingCheckout";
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
  adRef: "meta-siteboard-rounds",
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
    sendWhatsAppRequest({ rooms: 1, name: "Ama Mensah", guests: 2 }, 1400, url);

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

describe("WhatsAppReceived", () => {
  const html = renderToStaticMarkup(
    createElement(WhatsAppReceived, {
      isDark: false,
      stay: "1 Room · Fri, Jan 8 – Sun, Jan 10",
      total: "GH₵1,400",
      url: whatsappBookingUrl(booking),
    })
  );

  it("says what was received and that nothing is paid or held", () => {
    expect(html).toContain("We received your request");
    expect(html).toContain("1 Room · Fri, Jan 8 – Sun, Jan 10");
    expect(html).toContain("GH₵1,400");
    expect(html).toContain("Nothing is paid or held yet.");
    expect(html).toContain("+233 59 795 7528");
  });

  it("has a real link to WhatsApp with the full message, the Ref line once, and no form to send again", () => {
    const href = html.match(/<a href="([^"]+)"/)![1].replace(/&amp;/g, "&").replace(/&#x27;/g, "'");
    expect(href.startsWith("https://wa.me/233597957528?text=")).toBe(true);
    const text = decodeURIComponent(href.split("?text=")[1]);
    expect(text).toBe(whatsappBookingText(booking));
    expect(text.match(/^Ref: meta-siteboard-rounds$/gm)).toHaveLength(1);
    expect(html).toContain(">Open WhatsApp</a>");
    expect(html).not.toMatch(/<form|<button/);
  });
});
