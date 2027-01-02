"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { WHATSAPP_DISPLAY, WHATSAPP_NUMBER, rooms } from "@/data/rooms";
import { useCurrency } from "@/context/CurrencyContext";
import type { PricingTier } from "@/types/room";
import { PhoneInput, internationalPhone, problemOf } from "./PhoneInput";
import { BookingHelp } from "./BookingHelp";
import { readDraft, writeDraft } from "@/lib/booking/draft";
import { isCompletePhone } from "@/lib/booking/phone";
import { CANCELLATION_POLICY } from "@/lib/booking/policy";
import { TRAP_PROPS, trapTyped } from "@/lib/booking/trap";
import { type SentRequest, openWhatsApp, refWithPrice, urlStay, whatsappAdRef, whatsappBookingUrl, whatsappCardText } from "@/lib/booking/whatsapp";
import { usePriceTag } from "@/components/price/tiers";
import { trackMeta } from "@/lib/meta/pixel";

interface BookingCheckoutProps {
  variant: "light" | "dark";
  tier: PricingTier;
  checkIn: string;
  checkOut: string;
  nights: number;
  whatsappUrl: string;
  onBack: () => void;
  /** A Mobile Money request went to WhatsApp: the widget shows the received state in the form's place. */
  onWhatsAppSent: (sent: SentRequest) => void;
}

type Method = "card" | "momo";

const property = rooms[0];
/**
 * The one switch for the Mobile Money option. next.config.ts sets it at build time
 * from PAYSTACK_SECRET_KEY. No key: the guest continues on WhatsApp and the manager
 * books by hand. Key set: Mobile Money or a Ghana card is paid on Paystack's page.
 */
const PAYSTACK_ON = process.env.NEXT_PUBLIC_PAYSTACK === "on";
const MOMO_VIA_WHATSAPP = !PAYSTACK_ON;
/** Same rule as /api/booking. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Desk rule (12-17): the timezone, not the +233 phone default, decides the first payment method on load. */
export const inGhanaTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone === "Africa/Accra";

/** Mobile Money and Ghana cards always charge in cedis, whatever currency the site is showing. */
function formatGhs(amount: number): string {
  return `GH₵${amount.toLocaleString("en-US")}`;
}

function formatDate(dateStr: string): string {
  return new Date(dateStr + "T12:00:00").toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** "Jan 15, 2027", as the booking card writes a date in its WhatsApp message. */
const fullDate = (dateStr: string) =>
  new Date(dateStr + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** A tap on the form in its first 400 ms was the second of a double tap on Reserve: it does nothing here. */
export function dropEarlyTap(openedAt: number, e: Pick<React.SyntheticEvent, "preventDefault" | "stopPropagation">) {
  if (Date.now() - openedAt >= 400) return;
  e.preventDefault();
  e.stopPropagation();
}

/**
 * A Mobile Money request by WhatsApp: tells the server (owner email, Meta CAPI) and the browser pixel once,
 * with one event_id so Meta counts the Lead once, then opens WhatsApp. Returns true when WhatsApp took this tab.
 */
export function sendWhatsAppRequest(lead: Record<string, unknown>, totalGhs: number, url: string): boolean {
  const eventId = `LEAD-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
  // Sent before WhatsApp opens, with keepalive: it reaches the server (Meta and the owner email) even as the page is left.
  fetch("/api/booking/lead", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...lead, eventId }),
    keepalive: true,
  }).catch(() => {});
  trackMeta("Lead", { value: totalGhs, currency: "GHS" }, eventId);
  // Opened before any await, so browsers treat it as the guest's own tap.
  return openWhatsApp(url);
}

/**
 * Keeps the fixed header's height on the form as --header, for the fields' scroll margin. While the form is open the
 * header hides its weekends strip on a phone (Header.tsx reads data-booking-form), so the form gets that room.
 */
export function trackHeader(form: HTMLFormElement | null) {
  const header = document.querySelector("header");
  if (!form || !header) return;
  const observer = new ResizeObserver(() => form.style.setProperty("--header", `${header.offsetHeight}px`));
  observer.observe(header); // also reports the height it has now
  const card = form.parentElement;
  const withStrip = header.offsetHeight;
  document.documentElement.setAttribute("data-booking-form", "");
  // The strip went: the card (scrolled to by the widget right after this) stops under what is left of the header.
  // shortcut: sets the widget's card margin from here, move it into BookingWidget when that file is next changed.
  const lifted = !!card && header.offsetHeight < withStrip;
  if (lifted) card.style.scrollMarginTop = `${header.offsetHeight + 12}px`;
  return () => {
    observer.disconnect();
    document.documentElement.removeAttribute("data-booking-form");
    if (!lifted) return;
    card.style.scrollMarginTop = "";
    // The strip is back over the card's top: the card moves out from under it, once the page is drawn again.
    requestAnimationFrame(() => {
      if (card.getBoundingClientRect().top < header.offsetHeight) card.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  };
}

/** True while a failed submit focuses its field: that jump goes to the middle of the screen by itself. */
let jumping = false;

/**
 * Brings a field the guest goes to out from under the header. The browser alone doesn't: a tap on a field that is
 * partly in view scrolls nothing, and older Chrome (145) ignores the scroll margin of a field already on screen.
 */
export function showField(e: React.SyntheticEvent) {
  const field = e.target as HTMLElement;
  // A list opens on mousedown: it moves before that, never while it is open. Anything else moves once the tap is over.
  if (jumping || !field.matches(e.type === "mousedown" ? "select" : "input, select")) return;
  if (e.type === "focus" && field.matches(":active")) return; // pressed: its mousedown or click does it
  const header = document.querySelector("header")?.offsetHeight ?? 0;
  // Its label (22px above it) is cut by the header: to the top, where every browser keeps the margin.
  field.scrollIntoView({ block: field.getBoundingClientRect().top < header + 22 ? "start" : "nearest" });
}

/** Stay and number → event id. A try that failed is sent again with the same id: the inbox keeps one entry per id. */
const startIds = new Map<string, string>();

/**
 * The guest's number reaches the team before any payment, once per number and stay in a visit
 * (sessionStorage: also after a reload or the way back from the payment page). Never waits, never shows an error.
 */
export function saveNumber(started: { rooms: number; checkIn: string; checkOut: string; phone: string; name: string; website: string }) {
  if (started.website || !isCompletePhone(started.phone)) return;
  const key = `aracuya_number_${started.rooms}_${started.checkIn}_${started.checkOut}_${started.phone}`;
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
  } catch {} // no storage: sent again with the same id
  const eventId = startIds.get(key) ?? `START-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
  startIds.set(key, eventId);
  fetch("/api/booking/lead", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...started, eventId }),
    keepalive: true,
  })
    .then((res) => {
      if (!res.ok) throw new Error(String(res.status));
    })
    .catch(() => {
      try {
        sessionStorage.removeItem(key); // not saved: the next blur or the pay button tries again
      } catch {}
    });
}

/** Shown in the form's place once a Mobile Money request is sent: what was asked for, and a plain link to WhatsApp. */
export function WhatsAppReceived({ isDark, sent, onBack }: { isDark: boolean; sent: SentRequest; onBack: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  // Once, when it first shows: the form was taller than this, bring the message into view.
  // Braces: scrollIntoView can return a Promise, and React would call a returned value as the cleanup.
  useEffect(() => {
    box.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, []);
  return (
    <div role="status" ref={box} className={cn("font-body", isDark ? "text-cream" : "text-black")}>
      <button
        type="button"
        onClick={onBack}
        className={cn(
          "mb-4 block text-xs uppercase tracking-wide transition-colors",
          isDark ? "text-cream/50 hover:text-cream" : "text-gray hover:text-black"
        )}
      >
        ← Change dates or rooms
      </button>
      <span
        className={cn(
          "block text-[10px] font-medium uppercase tracking-[0.2em]",
          isDark ? "text-cream/50" : "text-gray"
        )}
      >
        Mobile Money
      </span>
      <h3 className="mt-3 font-heading text-h3 font-light">We received your request</h3>
      <p className="mt-3 text-small font-medium">{sent.stay}</p>
      <p className={cn("mt-1 text-small", isDark ? "text-cream/60" : "text-gray")}>
        Total <span className={isDark ? "text-cream" : "text-black"}>{sent.total}</span>
      </p>
      <p className={cn("mt-4 text-small", isDark ? "text-cream/70" : "text-gray")}>
        Nothing is paid or held yet. Send us your request on WhatsApp and our team replies there to confirm your
        dates and send MoMo payment details.
      </p>
      <a
        href={sent.url}
        // Same tab where a new window goes nowhere (in-app browser, blocked new tab); a new tab elsewhere.
        target={sent.sameTab ? undefined : "_blank"}
        rel="noopener noreferrer"
        data-whatsapp-booking // the /stay pages' other "Book on WhatsApp" button sends this link's message, dates included
        className={cn(
          "mt-6 inline-flex w-full items-center justify-center rounded px-8 py-3.5 text-small font-medium uppercase tracking-wide transition-all duration-300",
          isDark ? "bg-cream text-black hover:bg-white" : "bg-green text-white hover:bg-green-light"
        )}
      >
        Open WhatsApp
      </a>
      <p className={cn("mt-3 text-center text-xs", isDark ? "text-cream/50" : "text-gray")}>
        WhatsApp didn&apos;t open? Write to us on WhatsApp at{" "}
        <strong className={cn("whitespace-nowrap", isDark ? "text-cream/80" : "text-black")}>{WHATSAPP_DISPLAY}</strong>.
      </p>
    </div>
  );
}

export function BookingCheckout({
  variant,
  tier,
  checkIn,
  checkOut,
  nights,
  whatsappUrl,
  onBack,
  onWhatsAppSent,
}: BookingCheckoutProps) {
  const isDark = variant === "dark";
  const { formatPrice, rate, currency } = useCurrency();
  const priceTag = usePriceTag();
  const maxGuests = property.occupancy * tier.rooms;
  const totalGhs = tier.price * nights;
  const approxUsd = Math.ceil(totalGhs / rate);

  // What the guest typed before in this tab. Rendered only after the guest taps Reserve,
  // so reading the browser here (and the timezone below) can't break hydration.
  const [draft] = useState(readDraft);
  const [openedAt] = useState(Date.now);
  const [name, setName] = useState(draft.name ?? "");
  const [email, setEmail] = useState(draft.email ?? "");
  const [country, setCountry] = useState(draft.country); // undefined until the guest picks one
  const [national, setNational] = useState(draft.national ?? "");
  const [phone, setPhone] = useState(() => internationalPhone(country ?? "GH", national));
  const [phoneProblem, setPhoneProblem] = useState(() => problemOf(country ?? "GH", national));
  const [guests, setGuests] = useState(Math.min(draft.guests ?? 2, maxGuests));
  // Ghana visitors (by timezone) get Mobile Money first and selected; everyone else the card.
  const [ghana, setGhana] = useState(() => (country ? country === "GH" : inGhanaTimezone()));
  const [method, setMethod] = useState<Method>(draft.method ?? (ghana ? "momo" : "card"));
  const [methodTapped, setMethodTapped] = useState(!!draft.method);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [website, setWebsite] = useState(""); // honeypot
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // InitiateCheckout when the guest form opens, once per stay selection. The browser pixel and the
  // server (CAPI) send the same event_id, so Meta counts it once; the submit sends no second one.
  useEffect(() => {
    const key = `aracuya_ic_${tier.rooms}_${checkIn}_${checkOut}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {} // no storage: fire anyway
    const eventId = `IC-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
    trackMeta(
      "InitiateCheckout",
      currency === "USD" ? { value: approxUsd, currency } : { value: totalGhs, currency: "GHS" },
      eventId
    );
    fetch("/api/booking/lead", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rooms: tier.rooms, checkIn, checkOut, currency, eventId }),
      keepalive: true,
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per form open
  }, []);

  useEffect(() => {
    writeDraft({ country, national, name, email, guests, method: methodTapped ? method : undefined });
  }, [country, national, name, email, guests, method, methodTapped]);

  const saveTypedNumber = () => saveNumber({ rooms: tier.rooms, checkIn, checkOut, phone, name, website });
  // Two seconds without typing, for a guest who stops at the number and never leaves the field.
  useEffect(() => {
    const timer = setTimeout(saveTypedNumber, 2000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the stay can't change while the form is open
  }, [phone, name, website]);

  const label = cn(
    "block font-body text-[10px] font-medium uppercase tracking-[0.2em]",
    isDark ? "text-cream/50" : "text-gray"
  );
  const input = cn(
    // A focused field stops below the fixed header with its label (22px) in view.
    "scroll-mt-[calc(var(--header,0px)+24px)]",
    "mt-1.5 w-full rounded border bg-transparent px-3 py-2.5 font-body text-small outline-none transition-colors",
    isDark
      ? "border-white/15 text-cream placeholder:text-cream/30 focus:border-cream/50"
      : "border-gray-light text-black placeholder:text-gray/50 focus:border-green"
  );

  /** A red line goes as soon as the guest edits that field; the submit checks every field again. */
  const clearError = (key: string) => setFieldErrors((errs) => (errs[key] ? { ...errs, [key]: "" } : errs));

  async function handleSubmit(e: React.FormEvent) {
    // Send the request to the team on WhatsApp instead of paying on the site.
    const onWhatsApp = method === "momo" && MOMO_VIA_WHATSAPP;
    e.preventDefault();
    setError("");
    saveTypedNumber();
    // Checked here, not by the browser: Android webviews block the submit without showing why.
    const errs: Record<string, string> = {};
    if (!phone) errs.phone = "Please enter your WhatsApp number.";
    else if (phoneProblem) errs.phone = phoneProblem;
    if (!name.trim()) errs.name = "Please enter your name.";
    if (email.trim() && !EMAIL_RE.test(email.trim()))
      errs.email = "This email address isn't complete. It should look like name@gmail.com.";
    setFieldErrors(errs);
    const firstBad = Object.keys(errs)[0];
    if (firstBad) {
      const el = document.getElementById(`booking-${firstBad}`);
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      jumping = true;
      el?.focus({ preventScroll: true });
      jumping = false;
      return;
    }
    if (onWhatsApp) {
      if (website) return;
      const lead = { rooms: tier.rooms, checkIn, checkOut, name, email, phone };
      const url = whatsappBookingUrl({ ...lead, room: tier.label, nights, guests, totalGhs, adRef: refWithPrice(whatsappAdRef(document.cookie), priceTag) });
      const sameTab = sendWhatsAppRequest({ ...lead, guests }, totalGhs, url);
      onWhatsAppSent({
        path: window.location.pathname,
        checkIn,
        checkOut,
        rooms: tier.rooms,
        urlStay: urlStay(window.location.search),
        at: Date.now(),
        stay: `${tier.label} · ${formatDate(checkIn)} – ${formatDate(checkOut)}`,
        total: formatGhs(totalGhs),
        url,
        sameTab,
      });
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rooms: tier.rooms,
          checkIn,
          checkOut,
          name,
          email,
          phone,
          guests,
          method,
          website,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        setError(data.error ?? "Something went wrong. Please try again.");
        setSubmitting(false);
        return;
      }
      window.location.assign(data.url);
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setSubmitting(false);
    }
  }

  const methodOption = (value: Method, title: string, detail: string) => (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded border p-3 transition-colors",
        method === value
          ? isDark
            ? "border-cream/60 bg-white/5"
            : "border-green bg-green/5"
          : isDark
            ? "border-white/15"
            : "border-gray-light"
      )}
    >
      <input
        type="radio"
        name="method"
        value={value}
        checked={method === value}
        onChange={() => {
          setMethod(value);
          setMethodTapped(true);
        }}
        className={cn("mt-1", isDark ? "accent-cream" : "accent-green")}
      />
      <span>
        <span className={cn("block font-body text-small font-medium", isDark ? "text-cream" : "text-black")}>
          {title}
        </span>
        <span className={cn("block font-body text-xs", isDark ? "text-cream/50" : "text-gray")}>
          {detail}
        </span>
      </span>
    </label>
  );

  const cardOption = methodOption(
    "card",
    "International card",
    `Visa, Mastercard, Amex, Apple Pay · charged in USD (about $${approxUsd.toLocaleString("en-US")})`
  );

  const fieldError = (key: string) =>
    fieldErrors[key] && (
      <span role="alert" className={cn("mt-1.5 block font-body text-xs", isDark ? "text-red-300" : "text-red-600")}>
        {fieldErrors[key]}
      </span>
    );

  return (
    // The id is how the hub tells a reservation from the contact form: the
    // tracker reports it as form#booking-checkout, and the site goal matches it.
    <form
      ref={trackHeader}
      id="booking-checkout"
      onSubmit={handleSubmit}
      noValidate
      onMouseDownCapture={(e) => dropEarlyTap(openedAt, e)}
      onClickCapture={(e) => dropEarlyTap(openedAt, e)}
    >
      {/* Summary */}
      <button
        type="button"
        onClick={onBack}
        className={cn(
          "font-body text-xs uppercase tracking-wide transition-colors",
          isDark ? "text-cream/50 hover:text-cream" : "text-gray hover:text-black"
        )}
      >
        ← Change dates or rooms
      </button>

      <div className={cn("mt-4 font-body text-small", isDark ? "text-cream" : "text-black")}>
        <p className="font-medium">
          {tier.label} · {formatDate(checkIn)} – {formatDate(checkOut)}
        </p>
        <p className={cn("mt-1", isDark ? "text-cream/60" : "text-gray")}>
          {nights} night{nights === 1 ? "" : "s"} × {formatPrice(tier.price)} ={" "}
          <span className={isDark ? "text-cream" : "text-black"}>{formatPrice(totalGhs)}</span>
        </p>
        <p className={cn("mt-1 text-xs", isDark ? "text-cream/50" : "text-gray")}>
          Rather book by chat?{" "}
          <a
            href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(
              whatsappCardText(
                tier.label,
                formatPrice(tier.price),
                `${fullDate(checkIn)} to ${fullDate(checkOut)}`,
                // No document in the server's HTML; the form only ever opens in the browser.
                refWithPrice(whatsappAdRef(globalThis.document?.cookie ?? ""), priceTag),
                { nights, totalGhs }
              )
            )}`}
            target="_blank"
            rel="noopener noreferrer"
            className={cn("inline-block py-2 underline underline-offset-2", isDark ? "text-cream/80 hover:text-cream" : "text-green")}
          >
            Message us on WhatsApp
          </a>
        </p>
      </div>

      <div className={cn("my-6 border-t", isDark ? "border-white/10" : "border-gray-light")} />

      {/* Guest details */}
      <div className="space-y-4" onFocus={showField} onMouseDown={showField} onClick={showField}>
        {/* Moving between the country and the number is not leaving the field */}
        <div className="block" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) saveTypedNumber(); }}>
          <label htmlFor="booking-phone" className={label}>WhatsApp number</label>
          <PhoneInput
            id="booking-phone"
            required
            countryLine
            defaultCountry={country}
            defaultNational={national}
            isDark={isDark}
            inputClassName={input}
            invalid={!!fieldErrors.phone}
            onLeaveWrong={(problem) => setFieldErrors((errs) => ({ ...errs, phone: problem }))}
            onChange={(v, problem, typed) => { setPhone(v); setPhoneProblem(problem); setNational(typed); clearError("phone"); }}
            onCountryChange={(c) => {
              setCountry(c);
              setGhana(c === "GH");
              if (!methodTapped) setMethod(c === "GH" ? "momo" : "card");
            }}
          >
            {fieldError("phone")}
          </PhoneInput>
          <span className={cn("block font-body text-[11px]", isDark ? "text-cream/40" : "text-gray")}>
            We&apos;ll message you here about your booking, and if a payment doesn&apos;t go through.{email.trim() && " We'll email you too."}
          </span>
        </div>
        <label className="block">
          <span className={label}>Full name</span>
          <input id="booking-name" className={input} required aria-invalid={!!fieldErrors.name} autoComplete="name" value={name} onChange={(e) => { setName(e.target.value); clearError("name"); }} />
          {fieldError("name")}
        </label>
        <label className="block">
          <span className={label}>Email (optional)</span>
          <input id="booking-email" className={input} aria-invalid={!!fieldErrors.email} type="email" autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value); clearError("email"); }} />
          {fieldError("email")}
        </label>
        <div>
          <label className="block w-24">
            <span className={label}>Guests</span>
            <select
              className={cn(input, isDark && "[&>option]:text-black")}
              value={guests}
              onChange={(e) => setGuests(Number(e.target.value))}
            >
              {Array.from({ length: maxGuests }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Honeypot: hidden from people, tempting to bots */}
        <input
          {...TRAP_PROPS}
          value={website}
          onChange={(e) => setWebsite(trapTyped(e.target))}
          className="absolute -left-[9999px] h-0 w-0 opacity-0"
        />
      </div>

      <div className={cn("my-6 border-t", isDark ? "border-white/10" : "border-gray-light")} />

      {/* Payment method */}
      <fieldset>
        <legend className={label}>How will you pay?</legend>
        <div className="mt-3 space-y-2">
          {!ghana && cardOption}
          {methodOption(
            "momo",
            PAYSTACK_ON ? "Mobile Money or Ghana card" : "Mobile Money",
            PAYSTACK_ON
              ? `MTN, Telecel or AirtelTigo MoMo, or a Ghana card · charged in cedis (${formatGhs(totalGhs)})`
              : `MTN, Telecel or AirtelTigo MoMo · book on WhatsApp · charged in cedis (${formatGhs(totalGhs)})`
          )}
          {ghana && cardOption}
        </div>

      </fieldset>

      <p className={cn("mt-6 font-body text-xs leading-relaxed", isDark ? "text-cream/60" : "text-gray")}>
        <span className={cn("font-medium", isDark ? "text-cream/80" : "text-black")}>Cancellation policy: </span>
        {CANCELLATION_POLICY}
      </p>

      {error && (
        <p role="alert" className="mt-4 rounded border border-red-400/40 bg-red-500/10 px-3 py-2 font-body text-xs text-red-300">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className={cn(
          "mt-6 inline-flex w-full items-center justify-center rounded px-8 py-3.5 font-body text-small font-medium uppercase tracking-wide transition-all duration-300 disabled:cursor-wait disabled:opacity-60",
          isDark ? "bg-cream text-black hover:bg-white" : "bg-green text-white hover:bg-green-light"
        )}
      >
        {submitting
          ? "Holding your dates…"
          : method === "momo" && MOMO_VIA_WHATSAPP
            ? "Continue on WhatsApp"
            : "Continue to secure payment"}
      </button>
      <p className={cn("mt-3 text-center font-body text-[11px]", isDark ? "text-cream/40" : "text-gray")}>
        {method === "momo" && MOMO_VIA_WHATSAPP
          ? "Our team gets your details and replies on WhatsApp to confirm your dates and send MoMo payment details."
          : "Your dates are held for 30 minutes."}
      </p>
      <BookingHelp href={whatsappUrl} isDark={isDark} />
    </form>
  );
}
