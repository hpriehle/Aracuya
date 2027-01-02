"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { STAY_EVENT, dayMonth, eachNight, isDateStr, rangeFits } from "@/lib/booking/availability";
import { type SentRequest, readSentRequest, refWithPrice, sameAsk, saveSentRequest, whatsappAdRef, whatsappAskUrl } from "@/lib/booking/whatsapp";
import { setCardWhatsApp } from "@/lib/booking/dates-first";
import { replayEarlyTaps } from "@/lib/booking/early-taps";
import { keepStay, pageWroteRooms, readStay } from "@/lib/booking/stay";
import { WHATSAPP_NUMBER, rooms } from "@/data/rooms";
import { useCurrency } from "@/context/CurrencyContext";
import { usePriceTag, useTiers } from "@/components/price/tiers";
import { Calendar } from "@/components/ui/Calendar";
import { BookingHelp } from "@/components/ui/BookingHelp";
import { lazyFile } from "@/components/ui/lazy-file";
import { whatsappCardText } from "@/lib/booking/whatsapp";

interface BookingWidgetProps {
  variant?: "light" | "dark";
  /** /reserve: ?rooms=N picks the option the page opens on (pricingTiers[].rooms; anything else: the Entire House),
   *  and ?payment=cancelled says the guest just came back from Stripe without paying. Read in the browser,
   *  so the page itself can be a static one. */
  fromUrl?: boolean;
  /** Month the calendar opens on, as "YYYY-MM". Defaults to the current month. */
  initialMonth?: string;
  /** Under the Entire House price, what that is for each guest when the villa is full. */
  perPerson?: boolean;
}

// The guest form (and its phone-number library) loads once the guest shows interest in dates, not with the first screen.
const loadForm = lazyFile(() => import("@/components/ui/BookingCheckout"));

/** Same switch as BookingCheckout: with the Paystack key guests book and pay on the site, and WhatsApp is only for questions. */
const paystackOn = () => process.env.NEXT_PUBLIC_PAYSTACK === "on";

const noSubscribe = () => () => {};

const property = rooms[0];
const sleeps = property.occupancy * property.totalRooms;
// The page opens on the Entire House (Harrison, 2026-12-30). A link with ?rooms= and the ad pages that sell one room pick their own.
const defaultTier = property.pricingTiers.findIndex((t) => t.rooms === property.totalRooms);

/** What an option is, under its price: "Sleeps 4 · 2 bedrooms". */
export function sleepsLine(rooms: number): string {
  const bedrooms = rooms === property.totalRooms ? `all ${rooms} bedrooms, the villa to yourselves` : `${rooms} bedroom${rooms === 1 ? "" : "s"}`;
  return `Sleeps ${rooms * property.occupancy} · ${bedrooms}`;
}

/** After a room tap opened the calendar: how far the page moves (px) so its first two weeks of days are on screen,
 *  and not a pixel more: on a short screen the room options are then just under the header. 0: they are on screen. */
export function roomTapScroll(twoWeeksBottom: number, screenHeight: number): number {
  return Math.max(0, Math.ceil(twoWeeksBottom - screenHeight));
}

export function startingTier(initialRooms?: number): number {
  const i = property.pricingTiers.findIndex((t) => t.rooms === initialRooms);
  return i === -1 ? defaultTier : i;
}

function formatDateDisplay(dateStr: string): string {
  if (!dateStr) return "";
  const date = new Date(dateStr + "T12:00:00");
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function formatDateFull(dateStr: string): string {
  const date = new Date(dateStr + "T12:00:00");
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

const PAYMENT_CANCELLED =
  "Payment wasn't completed, so nothing was charged and your dates were released. If you have any issues, send us a message on WhatsApp.";

const urlParam = (key: string) => new URLSearchParams(window.location.search).get(key);

export function BookingWidget({ variant = "light", fromUrl = false, initialMonth, perPerson = false }: BookingWidgetProps) {
  // Read before the paint but after the render: coming from a landing page's button (a client navigation)
  // the address still holds the old page while this renders, and the card would show 1 Room for a moment.
  const [urlRooms, setUrlRooms] = useState<string | null>(null);
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once, at mount; the static page can't know the URL
    if (fromUrl) setUrlRooms(urlParam("rooms"));
  }, [fromUrl]);
  // The guest's own tap wins over the URL.
  const [pickedTier, setSelectedTier] = useState<number | null>(null);
  const selectedTier = pickedTier ?? startingTier(Number(urlRooms));
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [calendarOpen, setCalendarOpen] = useState(false);
  // The last look at availability failed: "Book on WhatsApp" then opens WhatsApp without dates, so nobody is stuck.
  const [calendarFailed, setCalendarFailed] = useState(false);
  // Taps on "Book on WhatsApp" without dates; above 0 the card says to pick them first.
  const [asked, setAsked] = useState(0);
  // Free rooms per night, reported by the calendar as it loads months.
  const [nights, setNights] = useState<Record<string, number>>({});
  const { formatPrice } = useCurrency();
  const calendarRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const askRef = useRef<HTMLParagraphElement>(null);
  const openedBefore = useRef(false);
  const openedByRoom = useRef(false);
  // An early tap is waiting for the weekend preset: the calendar opens by itself, further taps change nothing.
  const earlyWaits = useRef(false);

  const tiers = useTiers(); // same order as property.pricingTiers: only the 1 Room price can differ
  const tier = tiers[selectedTier];

  const handleAvailability = useCallback((loaded: Record<string, number>) => {
    setNights((prev) => ({ ...prev, ...loaded }));
    setCalendarFailed(false);
  }, []);
  const handleUnavailable = useCallback(() => setCalendarFailed(true), []);

  // Once dates are picked, an option is only offered if every night fits it.
  const tierFits = (rooms: number) =>
    !checkIn || !checkOut || rangeFits(nights, checkIn, checkOut, rooms);
  const isDark = variant === "dark";
  const [step, setStep] = useState<"select" | "details">("select");
  // A Mobile Money request sent to WhatsApp from this page, shown in the form's place.
  const [sent, setSent] = useState<SentRequest | null>(null);
  const priceTag = usePriceTag();
  const adRef = refWithPrice(useSyncExternalStore(noSubscribe, () => whatsappAdRef(document.cookie), () => ""), priceTag);

  const noDates = !checkIn || !checkOut;
  if (asked && !noDates) setAsked(0);
  // Before the page's JavaScript runs the button is a plain WhatsApp link.
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  const datesFirst = hydrated && noDates && (paystackOn() || !calendarFailed);
  const askDates = useCallback(() => {
    if (earlyWaits.current) return;
    setSent(null); // the calendar is in the card, not in the received state
    setCalendarOpen(true);
    setAsked((n) => n + 1);
  }, []);
  // WeekendPreset keeps a <style> after the card until it has filled in the weekend, and leaves an open calendar alone.
  const presetPending = () => !!cardRef.current?.parentElement?.querySelector(":scope > div ~ style");
  // A room tap leads on to the dates, once: closed without dates after that, the guest closed it.
  function pickRoom(i: number) {
    setSelectedTier(i);
    // `kept`: dates from another page are still being checked, and go on the card without a calendar.
    if (calendarOpen || openedBefore.current || !noDates || kept || calendarFailed || sent) return;
    if (presetPending()) return;
    openedByRoom.current = true;
    setCalendarOpen(true);
  }
  // Known before the first tap: can the calendar load at all?
  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10); // Ghana is on UTC
    fetch(`/api/availability?start=${today}&end=${today}`)
      .then((res) => res.json())
      .then((data) => !data.nights && handleUnavailable())
      .catch(handleUnavailable);
  }, [handleUnavailable]);

  // A stay chosen on another page of this tab, held back until its nights are known: free, it is on the card as if
  // chosen here (over a stay the page filled in by itself); not free, or with the form open, the card stays as it is.
  const [kept, setKept] = useState<{ checkIn: string; checkOut: string } | null>(null);
  if (kept && eachNight(kept.checkIn, kept.checkOut).every((night) => night in nights)) {
    setKept(null);
    if (step === "select" && !sent && rangeFits(nights, kept.checkIn, kept.checkOut, tier.rooms)) {
      setCheckIn(kept.checkIn);
      setCheckOut(kept.checkOut);
    }
  }
  // The kept room goes on the card one render after ?rooms=: React first draws the address's room over what the
  // pre-paint script drew (prepaint.ts), which it cannot see. In the same render the script's tab and price would stay.
  const [keptTier, setKeptTier] = useState<number | null>(null);
  useEffect(() => {
    if (keptTier === null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once per kept room, see above
    setSelectedTier(keptTier);
    setKeptTier(null);
  }, [keptTier]);
  // Dates the guest chose on this card: kept for the next page, and they end the wait for older ones.
  const [choseDates, setChoseDates] = useState(false);
  function choose(dates: { checkIn?: string; checkOut?: string }) {
    setKept(null);
    setChoseDates(true);
    keepStay(dates);
  }
  // So is the option the guest tapped, and the one on the card with the dates they chose (their total is for it).
  // The one a page opens on by itself, with no dates chosen, is not.
  useEffect(() => {
    if (pickedTier !== null || choseDates) keepStay({ rooms: tier.rooms });
  }, [pickedTier, choseDates, tier.rooms]);

  // A stay handed over by the weekends strip: by event on this page, by ?checkin=&checkout= from another.
  useEffect(() => {
    function take(checkIn: unknown, checkOut: unknown, chosen = true) {
      if (!isDateStr(checkIn) || !isDateStr(checkOut) || checkOut <= checkIn) return false;
      if (chosen) choose({ checkIn, checkOut });
      setCheckIn(checkIn);
      setCheckOut(checkOut);
      setCalendarOpen(false);
      setStep("select");
      setSent(null); // a newly asked stay is shown, not the request sent before
      cardRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      return true;
    }
    const params = new URLSearchParams(window.location.search);
    const urlIn = params.get("checkin");
    const urlOut = params.get("checkout");
    // What the guest chose on another page of this tab (stay.ts). A link's ?rooms= wins over the room, and the stays
    // taken below win over the dates; the dates wait in `kept` until their nights are known.
    const before = readStay();
    const { location } = window;
    const linked = pageWroteRooms(location.pathname, location.search) ? null : params.get("rooms");
    if (linked === null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- once, at mount; the server can't read the tab's storage
      if (before.rooms) setKeptTier(startingTier(before.rooms));
    }
    // A link's room is the one the guest now sees: it replaces the kept one. With nothing kept, a link alone is not a choice.
    else if ((before.rooms || before.checkIn) && property.pricingTiers.some((t) => t.rooms === Number(linked))) keepStay({ rooms: Number(linked) });
    if (before.checkIn && before.checkOut) {
      setKept({ checkIn: before.checkIn, checkOut: before.checkOut });
      fetch(`/api/availability?start=${before.checkIn}&end=${before.checkOut}`)
        .then((res) => res.json())
        .then((data) => data.nights && setNights((prev) => ({ ...prev, ...data.nights })))
        .catch(() => {}); // not known: the card stays empty
    }
    // The strip's button is tapped; the stay a page puts on its card by itself (WeekendPreset) comes without a tap
    // and is not the guest's choice.
    let tapped = false;
    const onTap = () => {
      tapped = true;
      setTimeout(() => (tapped = false));
    };
    window.addEventListener("click", onTap, true);
    // Back from WhatsApp in an in-app browser loads the page afresh: the guest still finds what they sent,
    // unless the address now asks for another stay. The dates the page was first opened with are not another stay.
    const stored = readSentRequest(window.location.pathname);
    if (stored && sameAsk(stored, window.location.search)) {
      take(stored.checkIn, stored.checkOut);
      setKeptTier(startingTier(stored.rooms)); // what was sent wins over ?rooms= in the address
      setSent(stored);
    } else if (take(urlIn, urlOut)) saveSentRequest(null);
    else setSent(stored);
    // Taps made before this code arrived (slow phones; early-taps.ts) count now, as the same taps would.
    const early = replayEarlyTaps((window as { __earlyTaps?: unknown }).__earlyTaps, property.pricingTiers.map((t) => t.rooms));
    Reflect.deleteProperty(window, "__earlyTaps"); // the inline script stops listening
    // WeekendPreset leaves an open calendar alone: while its weekend is on its way the tapped field keeps saying
    // "Opening…", and the calendar opens once the preset has ended (with the weekend on the card, or without one).
    const opens = early.dates || early.card;
    const parent = cardRef.current?.parentElement;
    const waits = opens && !!parent && typeof MutationObserver !== "undefined" && presetPending();
    const unmark = (marked: string) => cardRef.current?.querySelectorAll(marked).forEach((el) => el.removeAttribute("data-early"));
    unmark(waits ? "[data-tier-rooms][data-early]" : "[data-early]");
    // Set last, so the tapped room wins over a kept one; it goes on the card the way a kept room does.
    if (early.rooms) setKeptTier(startingTier(early.rooms));
    let preset: MutationObserver | undefined;
    let presetLate: ReturnType<typeof setTimeout> | undefined;
    // The card itself, tapped early, opens too (the field said "Opening…"), without the line that asks for dates.
    function openEarly() {
      earlyWaits.current = false;
      preset?.disconnect();
      clearTimeout(presetLate);
      unmark("[data-early]");
      setCalendarOpen(true);
      if (early.dates && paystackOn()) setAsked(1);
    }
    if (waits) {
      earlyWaits.current = true;
      preset = new MutationObserver(() => presetPending() || openEarly());
      preset.observe(parent, { childList: true });
      presetLate = setTimeout(openEarly, 6000); // the weekend never came: nobody is left with "Opening…"
    } else if (opens) openEarly();
    // As in pickRoom: a room tap opens the calendar unless a stay is on the card or on its way to it.
    if (!opens && early.rooms && !stored && !(before.checkIn && before.checkOut) && !(isDateStr(urlIn) && isDateStr(urlOut)) && !presetPending()) {
      openedByRoom.current = true;
      setCalendarOpen(true);
    }
    function onStay(e: Event) {
      const { checkIn, checkOut } = (e as CustomEvent).detail ?? {};
      if (!take(checkIn, checkOut, tapped)) return;
      saveSentRequest(null);
      e.preventDefault();
    }
    window.addEventListener(STAY_EVENT, onStay);
    return () => {
      preset?.disconnect();
      clearTimeout(presetLate);
      window.removeEventListener(STAY_EVENT, onStay);
      window.removeEventListener("click", onTap, true);
    };
  }, []);

  // Dates that didn't come through the calendar (above) still need their room counts.
  useEffect(() => {
    if (!checkIn || !checkOut || eachNight(checkIn, checkOut).every((night) => night in nights)) return;
    fetch(`/api/availability?start=${checkIn}&end=${checkOut}`)
      .then((res) => res.json())
      .then((data) => data.nights && setNights((prev) => ({ ...prev, ...data.nights })))
      .catch(() => {}); // the booking API still refuses a full night
  }, [checkIn, checkOut, nights]);

  // Coming back from Stripe without paying (see /api/booking/cancel).
  const [notice, setNotice] = useState("");
  // The guest form's file, once it is here.
  const [form, setForm] = useState<Awaited<ReturnType<typeof loadForm>> | null>(null);
  // Reserve was tapped before the file was here: "opening" until it lands, "failed" when it didn't.
  const [waiting, setWaiting] = useState<{ on: string; state: "opening" | "failed" } | null>(null);
  // Changing the dates or touching the calendar takes the tap back: the form must not open over it.
  const waitingOn = `${checkIn} ${checkOut} ${calendarOpen}`;
  if (waiting && waiting.on !== waitingOn) setWaiting(null);
  else if (waiting && form) {
    setWaiting(null);
    setStep("details");
  }
  if (sent && !form && calendarOpen) setSent(null); // same for the received state, as in askDates
  const opening = waiting?.state === "opening";
  // Fetched ahead, so Reserve opens at once. A failure here is silent: Reserve asks again.
  useEffect(() => {
    if (calendarOpen || checkIn || sent) loadForm().then(setForm, () => {});
  }, [calendarOpen, checkIn, checkOut, sent]);
  function reserve() {
    setNotice("");
    if (form) return setStep("details");
    setWaiting({ on: waitingOn, state: "opening" });
    loadForm().then(setForm, () => setWaiting((w) => w && { ...w, state: "failed" }));
  }
  const stayNights = checkIn && checkOut ? eachNight(checkIn, checkOut).length : 0;
  const stayTotalGhs = tier.price * stayNights;
  const canReserve = stayNights > 0 && tierFits(tier.rooms);
  // The /stay pages' other "Book on WhatsApp" does what the card's does: asks for dates, or opens the same message.
  const cardWhatsApp = datesFirst ? askDates : (sent?.url ?? getWhatsAppUrl());
  useEffect(() => {
    setCardWhatsApp(cardWhatsApp);
    return () => setCardWhatsApp(null);
  }, [cardWhatsApp]);

  // Drop ?payment=cancelled so a refresh doesn't show the notice again.
  useEffect(() => {
    if (!fromUrl || urlParam("payment") !== "cancelled") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once, at mount; the static page can't know the URL
    setNotice(PAYMENT_CANCELLED);
    const params = new URLSearchParams(window.location.search);
    params.delete("payment");
    const query = params.toString();
    window.history.replaceState(null, "", window.location.pathname + (query ? `?${query}` : ""));
  }, [fromUrl]);

  // The calendar and the guest form open below the fold on a phone: visitors tapped "Select dates"
  // again and again, or left the form after seeing only its middle. Bring each to the top.
  const showCalendar = useCallback(() => {
    const field = calendarRef.current;
    if (!field) return;
    const { top } = field.getBoundingClientRect();
    requestAnimationFrame(() => {
      // Still on its way there after an earlier tap: starting the scroll over with every tap would hold it back.
      if (field.getBoundingClientRect().top !== top) return;
      // The "Select dates" field stays in view, just under the fixed header (taller when the weekends strip shows).
      const header = document.querySelector("header");
      const place = () => {
        field.style.scrollMarginTop = `${(header?.offsetHeight ?? 0) + 8}px`;
        field.scrollIntoView({ block: "start", behavior: "smooth" });
      };
      place();
      // After a tap made before the page's code the weekends strip arrives later and the header grows over the field:
      // the field follows it, until the guest touches the page, the calendar closes, or 30 s have passed.
      if (!header || typeof ResizeObserver === "undefined") return;
      let height = header.offsetHeight;
      const follow = new ResizeObserver(() => {
        if (header.offsetHeight === height) return;
        height = header.offsetHeight;
        if (field.querySelector('[data-open-calendar][aria-expanded="true"]')) place();
        else stop();
      });
      const moves = ["touchstart", "wheel", "keydown"];
      function stop() {
        follow.disconnect();
        for (const move of moves) window.removeEventListener(move, stop, true);
      }
      follow.observe(header);
      for (const move of moves) window.addEventListener(move, stop, { capture: true, passive: true });
      setTimeout(stop, 30000);
    });
  }, []);
  useEffect(() => {
    if (!calendarOpen) return;
    openedBefore.current = true;
    // After a room tap the page moves only when the calendar opened below the screen (small phones, where the tap
    // looked dead), and no further than its second week: the options and the price stay up for comparing.
    const byRoom = openedByRoom.current;
    openedByRoom.current = false;
    if (byRoom) {
      // The 14th cell of the day grid ends its second week (Calendar.tsx: only day cells are aspect-square).
      const cell = calendarRef.current?.querySelectorAll(".aspect-square")[13];
      const top = cell ? roomTapScroll(cell.getBoundingClientRect().bottom, window.innerHeight) : 0;
      if (top) window.scrollBy({ top, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      return;
    }
    // Keyboard and screen reader users land on the line that says why, right before the calendar.
    if (asked) askRef.current?.focus({ preventScroll: true });
    showCalendar();
  }, [calendarOpen, asked, showCalendar]);
  useEffect(() => {
    if (step === "details") cardRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [step]);

  // Close calendar when clicking outside, or with Escape
  useEffect(() => {
    if (!calendarOpen) return;

    function handleClickOutside(e: MouseEvent) {
      // Taps inside the card are handled by openFromCard. The buttons under the reviews use the card themselves, and
      // closing the calendar would move them away from under the finger before the tap lands.
      if (
        calendarRef.current &&
        !calendarRef.current.contains(e.target as Node) &&
        !cardRef.current?.contains(e.target as Node) &&
        !(e.target as Element).closest?.("[data-stay-ctas]")
      ) {
        setCalendarOpen(false);
      }
    }

    function handleEscape(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setCalendarOpen(false);
      calendarRef.current?.querySelector<HTMLElement>("[data-open-calendar]")?.focus();
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [calendarOpen]);

  function getWhatsAppUrl() {
    const dates = checkIn && checkOut ? `${formatDateFull(checkIn)} to ${formatDateFull(checkOut)}` : "";
    if (paystackOn()) return whatsappAskUrl(dates) + (adRef && encodeURIComponent(`\nRef: ${adRef}`));
    const message = whatsappCardText(
      tier.label,
      formatPrice(tier.price),
      dates,
      adRef,
      stayNights > 0 ? { nights: stayNights, totalGhs: stayTotalGhs } : undefined
    );

    return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
  }

  const shell = cn(
    "w-full scroll-mt-40 rounded-lg p-6 md:p-8",
    isDark
      ? "border border-white/10 bg-white/5 backdrop-blur-xl"
      : "border border-gray-light bg-white"
  );

  // Until the file is here (or if it can't be had) the card itself stays, with the dates that were sent.
  if (sent && form) {
    return (
      <div ref={cardRef} className={shell}>
        <form.WhatsAppReceived
          isDark={isDark}
          sent={sent}
          onBack={() => {
            saveSentRequest(null);
            setSent(null);
            setStep("select");
          }}
        />
      </div>
    );
  }

  if (step === "details" && form && checkIn && checkOut) {
    return (
      <div ref={cardRef} className={shell}>
        <form.BookingCheckout
          variant={variant}
          tier={tier}
          checkIn={checkIn}
          checkOut={checkOut}
          nights={stayNights}
          whatsappUrl={getWhatsAppUrl()}
          onBack={() => setStep("select")}
          onWhatsAppSent={(request) => {
            saveSentRequest(request);
            setSent(request);
          }}
        />
      </div>
    );
  }

  // Visitors tapped the card, the "Dates" label and the price expecting a date picker: any tap
  // on the card that isn't a control opens it (or closes it when open).
  function openFromCard(e: React.MouseEvent) {
    if (earlyWaits.current || (e.target as Element).closest("button, a, input, select, label")) return;
    setCalendarOpen((open) => !open);
  }
  // Ghana visitors would rather chat than fill a form: one tap, with the room and any chosen dates.
  const whatsappStyle = cn(
    "mt-3 flex w-full items-center justify-center rounded border px-5 py-3 font-body text-small font-medium uppercase tracking-wide transition-colors",
    isDark ? "border-cream/40 text-cream hover:bg-white/10" : "border-green text-green hover:bg-green/5"
  );
  // Not a wa.me link while it asks for dates: the trackers count a tap on one as a WhatsApp opened.
  const whatsappButton = paystackOn() ? null : datesFirst ? (
    <button type="button" onClick={askDates} className={cn(whatsappStyle, "cursor-pointer")}>
      Book on WhatsApp
    </button>
  ) : (
    <a
      href={getWhatsAppUrl()}
      data-whatsapp-booking
      suppressHydrationWarning
      target="_blank"
      rel="noopener noreferrer"
      className={whatsappStyle}
    >
      Book on WhatsApp
    </a>
  );

  return (
    <div ref={cardRef} data-booking-card className={cn(shell, "cursor-pointer")} onClick={openFromCard}>
      {/* fromUrl: the cancelled-payment notice is in the HTML, hidden, for the pre-paint script of /reserve (prepaint.ts). */}
      {(notice || fromUrl) && (
        <p
          role="status"
          data-payment-notice
          hidden={!notice}
          suppressHydrationWarning
          className={cn(
            "mb-6 rounded border px-3 py-2 font-body text-xs",
            isDark ? "border-white/15 text-cream/80" : "border-gray-light text-gray"
          )}
        >
          {notice || PAYMENT_CANCELLED}
        </p>
      )}

      {/* Room selector */}
      <div>
        <span
          className={cn(
            "block font-body text-[10px] font-medium uppercase tracking-[0.2em]",
            isDark ? "text-cream/50" : "text-gray"
          )}
        >
          Rooms
        </span>

        <div className="mt-3 flex gap-4 sm:gap-6">
          {tiers.map((t, i) => {
            const fits = tierFits(t.rooms);
            return (
            <button
              key={t.rooms}
              // For the pre-paint script of /reserve (prepaint.ts), which may have set the option before React.
              data-tier-rooms={t.rooms}
              data-tier-selected={selectedTier === i || undefined}
              suppressHydrationWarning
              onClick={() => pickRoom(i)}
              disabled={!fits}
              title={fits ? undefined : "Not available for these dates"}
              className={cn(
                "border-b-2 py-2 font-body text-small font-medium transition-all duration-200",
                !fits && "cursor-not-allowed line-through opacity-40",
                selectedTier === i
                  ? isDark
                    ? "border-cream text-cream"
                    : "border-green text-black"
                  : cn(
                      "border-transparent",
                      isDark
                        ? "text-cream/60 hover:text-cream/80"
                        : "text-gray hover:text-black"
                    )
              )}
            >
              {t.label}
            </button>
            );
          })}
        </div>

        <p className="mt-3">
          <span
            data-tier-price
            suppressHydrationWarning
            className={cn(
              "font-heading text-h3 font-light",
              isDark ? "text-cream" : "text-green"
            )}
          >
            {formatPrice(tier.price)}
          </span>
          <span
            className={cn(
              "ml-1.5 font-body text-xs",
              isDark ? "text-cream/40" : "text-gray"
            )}
          >
            / night
          </span>
        </p>
        {/* Every option's line in one cell: the tallest sets the height, so nothing below moves with the option. */}
        <p className={cn("mt-1 grid font-body text-xs", isDark ? "text-cream/60" : "text-gray")}>
          {tiers.map((t, i) => (
            <span
              key={t.rooms}
              data-tier-sleeps={t.rooms} // prepaint.ts shows the one for the room in the address
              suppressHydrationWarning
              className={cn("col-start-1 row-start-1", selectedTier !== i && "invisible")}
            >
              {sleepsLine(t.rooms)}
            </span>
          ))}
        </p>
        {perPerson && (
          <p
            data-tier-price="each" // hidden with the price until the room in the address is known (prepaint.ts)
            suppressHydrationWarning
            className={cn("mt-1 font-body text-xs", isDark ? "text-cream/60" : "text-gray")}
          >
            {/* A blank line for the other rooms, so the card keeps its height. */}
            {tier.rooms === property.totalRooms ? `about ${formatPrice(Math.ceil(tier.price / sleeps))} each for ${sleeps} guests` : "\u00a0"}
          </p>
        )}
      </div>

      {/* Divider */}
      <div
        className={cn(
          "my-6 border-t",
          isDark ? "border-white/10" : "border-gray-light"
        )}
      />

      {/* Date selector */}
      <div ref={calendarRef} className="relative">
        <span
          className={cn(
            "block font-body text-[10px] font-medium uppercase tracking-[0.2em]",
            isDark ? "text-cream/50" : "text-gray"
          )}
        >
          Dates
        </span>

        <button
          type="button"
          data-open-calendar
          suppressHydrationWarning // early-taps.ts marks a tap made before React
          aria-expanded={calendarOpen}
          // Without both dates it only ever opens: on a slow phone guests tap again before they see the calendar.
          onClick={() => {
            if (earlyWaits.current) return;
            if (!noDates) return setCalendarOpen(!calendarOpen);
            if (paystackOn()) return askDates();
            setCalendarOpen(true);
            if (calendarOpen) showCalendar();
          }}
          className={cn(
            "mt-2 flex w-full items-center justify-between text-left font-body text-small transition-colors",
            noDates
              ? cn(
                  "rounded px-5 py-3.5 font-medium uppercase tracking-wide",
                  isDark ? "bg-cream text-black hover:bg-white" : "bg-green text-white hover:bg-green-light"
                )
              : cn(
                  "border-b py-2",
                  isDark
                    ? "border-cream/20 text-cream hover:border-cream/40"
                    : "border-gray-light text-black hover:border-green/40",
                  calendarOpen && (isDark ? "border-cream/50" : "border-green")
                )
          )}
        >
          <span>
            {checkIn && checkOut
              ? `${formatDateDisplay(checkIn)} — ${formatDateDisplay(checkOut)}`
              : checkIn
                ? `${formatDateDisplay(checkIn)} — Select check-out`
                : "Select dates"}
          </span>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className={cn(
              "transition-transform duration-200",
              !noDates && (isDark ? "text-cream/40" : "text-gray"),
              calendarOpen && "rotate-180"
            )}
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>

        {asked > 0 && datesFirst && (
          <p
            key={asked} // a new element per tap, so the blink plays again: a repeated tap never looks dead
            ref={askRef}
            tabIndex={-1}
            // Asks for dates, so a tap on it must never close the calendar (openFromCard would).
            onClick={(e) => {
              e.stopPropagation();
              setCalendarOpen(true);
            }}
            className={cn(
              "mt-2 animate-ask rounded px-3 py-2 text-center font-body text-small outline-none motion-reduce:animate-none",
              isDark ? "bg-amber-200/15 text-amber-100" : "bg-amber-50 text-amber-800"
            )}
          >
            {checkIn
              ? `Arriving ${dayMonth(checkIn)}. Now tap the day you leave.`
              : paystackOn()
                ? "Pick your dates first."
                : "Pick your dates first, then book on WhatsApp."}
          </p>
        )}

        {/* Calendar dropdown */}
        {calendarOpen && (
          <div className="mx-auto mt-2 max-w-md cursor-default" onClick={(e) => e.stopPropagation()}>
            <Calendar
              variant={variant}
              checkIn={checkIn}
              checkOut={checkOut}
              onSelectCheckIn={(checkIn) => (setCheckIn(checkIn), choose({ checkIn }))}
              onSelectCheckOut={(checkOut) => (setCheckOut(checkOut), choose({ checkOut }))}
              onClose={() => setCalendarOpen(false)}
              roomsNeeded={tier.rooms}
              onAvailability={handleAvailability}
              onUnavailable={handleUnavailable}
              asked={paystackOn() ? undefined : asked} // with the key only the field above asks: the month looked at stays
              initialMonth={checkIn && !checkOut ? checkIn.slice(0, 7) : initialMonth}
            />
          </div>
        )}
        {noDates && whatsappButton}
      </div>

      {/* Divider */}
      <div
        className={cn(
          "my-6 border-t",
          isDark ? "border-white/10" : "border-gray-light"
        )}
      />

      {/* CTA */}
      <div>
        {stayNights > 0 && (
          <p
            className={cn(
              "mb-4 flex justify-between font-body text-small",
              isDark ? "text-cream/60" : "text-gray"
            )}
          >
            <span>
              {stayNights} night{stayNights === 1 ? "" : "s"} × {formatPrice(tier.price)}
            </span>
            <span className={isDark ? "text-cream" : "text-black"}>
              {formatPrice(stayTotalGhs)}
            </span>
          </p>
        )}
        {!noDates && (
        <button
          type="button"
          disabled={!canReserve}
          onClick={reserve}
          aria-busy={opening || undefined}
          aria-label={opening ? "Reserve" : undefined} // the trackers name a tap by this first: every tap stays "Reserve"
          className={cn(
            "inline-flex w-full items-center justify-center rounded px-8 py-3.5 font-body text-small font-medium uppercase tracking-wide transition-all duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40",
            isDark
              ? "bg-cream text-black hover:bg-white focus-visible:outline-cream"
              : "bg-green text-white hover:bg-green-light focus-visible:outline-green"
          )}
        >
          {opening ? "Opening…" : "Reserve"}
        </button>
        )}
        {!noDates && (
          <p
            role="status"
            className={waiting?.state === "failed" ? cn("mt-3 text-center font-body text-small", isDark ? "text-amber-100" : "text-amber-800") : "sr-only"}
          >
            {opening ? "Opening…" : waiting && "The form didn't load. Check your connection and tap Reserve again."}
          </p>
        )}
        {!noDates && whatsappButton}
        <BookingHelp href={noDates ? undefined : getWhatsAppUrl()} isDark={isDark} />
      </div>
    </div>
  );
}
