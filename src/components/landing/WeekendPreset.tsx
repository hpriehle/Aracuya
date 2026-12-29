"use client";

import { useEffect } from "react";
import { flushSync } from "react-dom";
import { STAY_EVENT, addDays, openWeekends } from "@/lib/booking/availability";

/** Puts the next open Friday to Sunday on the page's booking card, unless the guest has already started on it. */
export function presetWeekend(free: Record<string, number>, totalRooms: number, today: string, d = document, w = window) {
  const [stay] = openWeekends(free, totalRooms, today, 1);
  const field = d.querySelector("[data-open-calendar]");
  if (!stay || field?.textContent?.trim() !== "Select dates" || d.querySelector('[aria-label="Next month"]')) return;
  const top = w.scrollY;
  const height = d.documentElement.scrollHeight;
  const readingBelow = field.getBoundingClientRect().bottom < 0;
  flushSync(() => w.dispatchEvent(new CustomEvent(STAY_EVENT, { detail: stay, cancelable: true })));
  // The card scrolls itself into view when it is handed a stay; nobody tapped here, so what the guest looks at stays put.
  w.scrollTo({ top: readingBelow ? top + d.documentElement.scrollHeight - height : top, behavior: "instant" });
}

export function WeekendPreset() {
  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10); // Ghana is on UTC
    fetch(`/api/availability?start=${addDays(today, 1)}&end=${addDays(today, 90)}`)
      .then((res) => res.json())
      .then((data) => data.nights && presetWeekend(data.nights, data.totalRooms, today))
      .catch(() => {}); // no counts: the guest picks the dates
  }, []);
  return null;
}
