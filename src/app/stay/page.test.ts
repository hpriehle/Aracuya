import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import StayPage from "./[audience]/page";

vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ formatPrice: (n: number) => `GH₵${n}` }) }));

it.each([["couples", 1], ["groups", 3], ["weekend", 1]])("/stay/%s has the booking card, pre-set to %i room(s)", async (audience, rooms) => {
  const html = renderToStaticMarkup(await StayPage({ params: Promise.resolve({ audience }) }));
  expect(html).toContain(`q.set('rooms','${rooms}')`);
  // The script that sets the room must come before the card, and nothing sends the guest to /reserve.
  expect(html.indexOf("q.set('rooms'")).toBeLessThan(html.indexOf("data-open-calendar=\"true\""));
  expect(html).toContain('href="#book"');
  expect(html).not.toContain('href="/reserve');
});
