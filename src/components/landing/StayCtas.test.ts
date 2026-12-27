// The line under the landing buttons follows the Paystack switch, like the booking form.

import { afterEach, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StayCtas } from "./StayCtas";

const html = () => renderToStaticMarkup(createElement(StayCtas, { rooms: 1, offer: "the Couples Room" }));
afterEach(() => vi.unstubAllEnvs());

it("Paystack off: Mobile Money is on WhatsApp, today's wording", () => {
  vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "");
  expect(html()).toContain("Pay by card online, or by Mobile Money on WhatsApp.");
});

it("Paystack on: Mobile Money and Ghana cards pay on the site, not on WhatsApp", () => {
  vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "on");
  expect(html()).toContain("Pay online by card, Mobile Money or Ghana card.");
  expect(html()).not.toContain("Mobile Money on WhatsApp");
});
