import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { StayCtas } from "./StayCtas";

const html = () => renderToStaticMarkup(createElement(StayCtas, { offer: "couples" }));

afterEach(() => vi.unstubAllEnvs());

it("without the Paystack key the payment line is today's: Mobile Money on WhatsApp", () => {
  vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "");
  expect(html()).toContain("Pay by card online, or by Mobile Money on WhatsApp.");
  expect(html()).toContain("Book on WhatsApp");
});

it("with the Paystack key the payment line says Mobile Money is paid online too", () => {
  vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "on");
  const page = html();
  expect(page).toContain("Pay online by card or Mobile Money.");
  expect(page).toContain("Check dates and book");
  expect(page).not.toContain("WhatsApp");
});
