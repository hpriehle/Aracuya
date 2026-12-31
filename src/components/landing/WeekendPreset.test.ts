import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { WeekendPreset, presetWeekend } from "./WeekendPreset";

// Tuesday 29 Dec 2026; the first weekend has a booked Saturday, the second is open.
const free = { "2027-01-01": 3, "2027-01-02": 0, "2027-01-08": 3, "2027-01-09": 3 };

function run(field: string | null, calendarOpen = false, nights: Record<string, number> = free, fieldBottom = 600) {
  const page = { scrollHeight: 3000 };
  const w = { scrollY: 120, dispatchEvent: vi.fn<(e: CustomEvent) => void>(() => void (page.scrollHeight += 166)), scrollTo: vi.fn() };
  const d = {
    documentElement: page,
    querySelector: (sel: string) => (sel === "[data-open-calendar]" ? field !== null && { textContent: field, getBoundingClientRect: () => ({ bottom: fieldBottom }) } : calendarOpen ? {} : null) || null,
  };
  presetWeekend(nights, 3, "2026-12-29", d as unknown as Document, w as unknown as Window & typeof globalThis);
  return w;
}

it("gives the card the next Friday to Sunday that is free, and leaves the scroll where it was", () => {
  const w = run("Select dates");
  expect(w.dispatchEvent.mock.calls[0][0].detail).toEqual({ checkIn: "2027-01-08", checkOut: "2027-01-10" });
  expect(w.scrollTo).toHaveBeenCalledWith({ top: 120, behavior: "instant" });
  // the card grew above a guest reading further down: the text stays under their eyes
  expect(run("Select dates", false, free, -90).scrollTo).toHaveBeenCalledWith({ top: 286, behavior: "instant" });
});

it("leaves the card alone once the guest has started, or when no weekend is free", () => {
  expect(run("Jan 4 — Jan 6").dispatchEvent).not.toHaveBeenCalled();
  expect(run("Select dates", true).dispatchEvent).not.toHaveBeenCalled();
  expect(run(null).dispatchEvent).not.toHaveBeenCalled(); // the guest form or a sent request is showing
  expect(run("Select dates", false, {}).dispatchEvent).not.toHaveBeenCalled();
});

it("holds the room of the filled-in dates from the first paint, before the calendar has answered", () => {
  expect(renderToStaticMarkup(createElement(WeekendPreset))).toMatch(/^<style>#book .*padding-top:88px/);
});
