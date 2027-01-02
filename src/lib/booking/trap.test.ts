// A phone's autofill fills the hidden trap like any field. That guest must get through; a script must not.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { rooms } from "@/data/rooms";
import { trapTyped } from "./trap";

vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ formatPrice: String, rate: 11.6, currency: "GHS" }) }));
vi.mock("@/components/price/tiers", () => ({ usePriceTag: () => "" }));
const { BookingCheckout } = await import("@/components/ui/BookingCheckout");
const { ContactForm } = await import("@/components/sections/contact/ContactForm");

afterEach(() => vi.unstubAllGlobals());

const field = { value: "https://my-site.example" } as HTMLInputElement;

it("a value set from outside the field (autofill) does not count, one typed inside it does", () => {
  vi.stubGlobal("document", { activeElement: { value: "the phone field" } });
  expect(trapTyped(field)).toBe("");
  vi.stubGlobal("document", { activeElement: field });
  expect(trapTyped(field)).toBe("https://my-site.example");
});

it("the traps of both forms carry nothing an autofill knows", () => {
  const checkout = renderToStaticMarkup(
    createElement(BookingCheckout, { variant: "light", tier: rooms[0].pricingTiers[0], checkIn: "2027-06-01", checkOut: "2027-06-03", nights: 2, whatsappUrl: "https://wa.me/1", onBack() {}, onWhatsAppSent() {} })
  );
  for (const html of [checkout, renderToStaticMarkup(createElement(ContactForm))]) {
    const trap = html.match(/<input [^>]*tabindex="-1"[^>]*>/i)?.[0] ?? "";
    expect(trap).toContain('autoComplete="off"');
    expect(trap).toContain('data-lpignore="true"');
    expect(trap).not.toMatch(/website|url|company|organi[sz]ation|mail|name="[^"]*(name|phone|tel|address)/i);
    expect(html).not.toMatch(/for="_company"|>Company</);
  }
});
