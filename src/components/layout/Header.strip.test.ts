// The open-weekends strip, once the calendar has answered.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

// The weekends come from a fetch in an effect, which never runs here: the first empty list starts filled instead.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const useState = (initial: unknown) =>
    Array.isArray(initial) && !initial.length ? [[{ checkIn: "2027-01-15", checkOut: "2027-01-17" }], () => {}] : react.useState(initial);
  return { ...react, useState };
});
vi.mock("next/navigation", () => ({ usePathname: () => "/stay/weekend", useRouter: () => ({ push() {} }), useSelectedLayoutSegments: () => ["stay", "weekend"] }));
vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ currency: "GHS", setCurrency() {} }) }));
const { Header } = await import("./Header");

it("the strip is hidden on a phone while the guest form is open, and only then", () => {
  const strip = renderToStaticMarkup(createElement(Header)).match(/<div class="([^"]*)"><span>Weekends at Nzulezu/)![1];
  expect(strip.split(" ")).toContain("max-md:in-data-booking-form:hidden");
  expect(strip.split(" ").filter((c) => c.endsWith("hidden"))).toHaveLength(1);
});
