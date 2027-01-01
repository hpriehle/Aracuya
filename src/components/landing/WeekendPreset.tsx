"use client";

import { useEffect, useState } from "react";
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

/** While the dates load, the card without them is as tall as with them, so filling them in moves nothing: the field has the
    height of the filled-in one, and the nights line and the Reserve button (88px) have their room. */
const holdSpace =
  `#book [data-open-calendar]:not(.border-b){padding-block:8px 9px}` +
  `#book div:has(>[data-open-calendar])~div:last-child:not(:has(>button)){padding-top:88px}`;

export function WeekendPreset() {
  const [waiting, setWaiting] = useState(true);
  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10); // Ghana is on UTC
    fetch(`/api/availability?start=${addDays(today, 1)}&end=${addDays(today, 90)}`)
      .then((res) => res.json())
      .then((data) => data.nights && presetWeekend(data.nights, data.totalRooms, today))
      .catch(() => {}) // no counts: the guest picks the dates
      .finally(() => setWaiting(false));
  }, []);
  return waiting ? <style dangerouslySetInnerHTML={{ __html: holdSpace }} /> : null;
}
