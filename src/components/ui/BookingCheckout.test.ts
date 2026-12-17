// Which payment method leads on load: Mobile Money for Ghana timezones, card for everyone else.

import { afterEach, describe, expect, it, vi } from "vitest";
import { inGhanaTimezone } from "./BookingCheckout";

const withTimezone = (timeZone: string) => {
  const real = Intl.DateTimeFormat;
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(() => new real("en-US", { timeZone }));
};
afterEach(() => vi.restoreAllMocks());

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
