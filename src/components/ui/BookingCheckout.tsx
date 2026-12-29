"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { WHATSAPP_DISPLAY, rooms } from "@/data/rooms";
import { useCurrency } from "@/context/CurrencyContext";
import type { PricingTier } from "@/types/room";
import { PhoneInput } from "./PhoneInput";
import { BookingHelp } from "./BookingHelp";
import { CANCELLATION_POLICY } from "@/lib/booking/policy";
import { type SentRequest, openWhatsApp, refWithPrice, urlStay, whatsappAdRef, whatsappBookingUrl } from "@/lib/booking/whatsapp";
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
 * The one switch for the Mobile Money option, set at build time.
 * Unset or "off": the guest continues on WhatsApp and the manager books by hand
 * (until Paystack is live). "sandbox"/"live": MTN MoMo charged on the site.
 */
const MOMO_MODE = process.env.NEXT_PUBLIC_MOMO_MODE ?? "off";
const MOMO_ENABLED = MOMO_MODE === "sandbox" || MOMO_MODE === "live";
const MOMO_VIA_WHATSAPP = !MOMO_ENABLED;
const POLL_MS = 4000;
/** Same rule as /api/booking. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const POLL_LIMIT_MS = 6 * 60_000;

interface MomoWait {
  bookingId: string;
  eventId: string;
  number: string;
}

/** Desk rule (12-17): the timezone, not the +233 phone default, decides the first payment method on load. */
export const inGhanaTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone === "Africa/Accra";

/** MoMo always charges in cedis, whatever currency the site is showing. */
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

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [guests, setGuests] = useState(Math.min(2, maxGuests));
  // Ghana visitors (by timezone) get Mobile Money first and selected; everyone else the card.
  // Rendered only after the guest taps Reserve, so reading the browser here can't break hydration.
  const [ghana, setGhana] = useState(inGhanaTimezone);
  const [method, setMethod] = useState<Method>(ghana ? "momo" : "card");
  const [methodTapped, setMethodTapped] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [momoNumber, setMomoNumber] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [momoWait, setMomoWait] = useState<MomoWait | null>(null);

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

  // While waiting for MoMo approval, ask the server every few seconds.
  useEffect(() => {
    if (!momoWait) return;
    let stopped = false;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout>;

    async function poll() {
      try {
        const res = await fetch(
          `/api/booking/status?b=${momoWait!.bookingId}&e=${momoWait!.eventId}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (stopped) return;
        if (data.status === "confirmed") {
          window.location.assign(`/reserve/confirmed?b=${momoWait!.bookingId}&e=${momoWait!.eventId}`);
          return;
        }
        if (data.status === "failed") {
          setMomoWait(null);
          setSubmitting(false);
          setError(data.message ?? "The MoMo payment didn't go through. Nothing was charged.");
          return;
        }
      } catch {
        // Network blip: keep polling.
      }
      if (Date.now() - started > POLL_LIMIT_MS) {
        setMomoWait(null);
        setSubmitting(false);
        setError("We didn't hear back from MTN in time. If you approved the payment, message us on WhatsApp and we'll confirm it.");
        return;
      }
      timer = setTimeout(poll, POLL_MS);
    }

    timer = setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [momoWait]);

  const label = cn(
    "block font-body text-[10px] font-medium uppercase tracking-[0.2em]",
    isDark ? "text-cream/50" : "text-gray"
  );
  const input = cn(
    "mt-1.5 w-full rounded border bg-transparent px-3 py-2.5 font-body text-small outline-none transition-colors",
    isDark
      ? "border-white/15 text-cream placeholder:text-cream/30 focus:border-cream/50"
      : "border-gray-light text-black placeholder:text-gray/50 focus:border-green"
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    // Checked here, not by the browser: Android webviews block the submit without showing why.
    const emailOptional = method === "momo" && MOMO_VIA_WHATSAPP;
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = "Please enter your name.";
    if (email.trim() ? !EMAIL_RE.test(email.trim()) : !emailOptional)
      errs.email = email.trim()
        ? "This email address isn't complete. It should look like name@gmail.com."
        : "Please enter your email. Your booking confirmation goes there.";
    if (!phone) errs.phone = "Please enter your WhatsApp number.";
    if (method === "momo" && MOMO_ENABLED && !momoNumber) errs.momo = "Please enter the MTN MoMo number to charge.";
    setFieldErrors(errs);
    const firstBad = Object.keys(errs)[0];
    if (firstBad) {
      const el = document.getElementById(`booking-${firstBad}`);
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      el?.focus({ preventScroll: true });
      return;
    }
    if (method === "momo" && MOMO_VIA_WHATSAPP) {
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
          momoNumber: method === "momo" ? momoNumber : undefined,
          website,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.momo) {
        setMomoWait({ ...data.momo, number: momoNumber });
        return;
      }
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

  if (momoWait) {
    return (
      <div
        role="status"
        aria-live="polite"
        // The form is taller than this screen; bring the instructions into view.
        ref={(el) => el?.scrollIntoView({ block: "center", behavior: "smooth" })}
        className={cn("font-body", isDark ? "text-cream" : "text-black")}
      >
        <span className={label}>MTN Mobile Money</span>
        <h3 className="mt-3 font-heading text-h3 font-light">Approve on your phone</h3>
        <p className={cn("mt-3 text-small", isDark ? "text-cream/70" : "text-gray")}>
          We&apos;ve sent a payment request for <strong>{formatGhs(totalGhs)}</strong> to{" "}
          <strong>{momoWait.number}</strong>. Enter your MoMo PIN on your phone to confirm.
        </p>
        <p className={cn("mt-3 text-xs", isDark ? "text-cream/50" : "text-gray")}>
          No prompt? Dial <strong>*170#</strong>, choose <strong>My Wallet</strong>, then{" "}
          <strong>My Approvals</strong>.
        </p>
        <div className="mt-6 flex items-center gap-3 text-xs">
          <span
            className={cn(
              "h-4 w-4 animate-spin rounded-full border-2 border-t-transparent",
              isDark ? "border-cream/60" : "border-green"
            )}
          />
          <span className={isDark ? "text-cream/60" : "text-gray"}>Waiting for approval… keep this page open.</span>
        </div>
      </div>
    );
  }

  return (
    // The id is how the hub tells a reservation from the contact form: the
    // tracker reports it as form#booking-checkout, and the site goal matches it.
    <form id="booking-checkout" onSubmit={handleSubmit} noValidate>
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
      </div>

      <div className={cn("my-6 border-t", isDark ? "border-white/10" : "border-gray-light")} />

      {/* Guest details */}
      <div className="space-y-4">
        <label className="block">
          <span className={label}>Full name</span>
          <input id="booking-name" className={input} required aria-invalid={!!fieldErrors.name} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          {fieldError("name")}
        </label>
        <label className="block">
          <span className={label}>Email{method === "momo" && MOMO_VIA_WHATSAPP ? " (optional)" : ""}</span>
          <input id="booking-email" className={input} required={!(method === "momo" && MOMO_VIA_WHATSAPP)} aria-invalid={!!fieldErrors.email} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          {fieldError("email")}
        </label>
        <div className="block">
          <label htmlFor="booking-phone" className={label}>WhatsApp number</label>
          <PhoneInput
            id="booking-phone"
            required
            isDark={isDark}
            inputClassName={input}
            onChange={setPhone}
            onCountryChange={(c) => {
              setGhana(c === "GH");
              if (!methodTapped) setMethod(c === "GH" ? "momo" : "card");
            }}
          />
          {fieldError("phone")}
          <span className={cn("mt-1.5 block font-body text-[11px]", isDark ? "text-cream/40" : "text-gray")}>
            We&apos;ll send your booking details and arrival instructions here and by email.
          </span>
        </div>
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
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
          className="absolute -left-[9999px] h-0 w-0 opacity-0"
          aria-hidden="true"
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
            MOMO_ENABLED ? "MTN Mobile Money" : "Mobile Money",
            MOMO_ENABLED
              ? `Pay ${formatGhs(totalGhs)} from your MTN wallet · approve with your PIN`
              : `MTN, Telecel or AirtelTigo MoMo · book on WhatsApp · charged in cedis (${formatGhs(totalGhs)})`
          )}
          {ghana && cardOption}
        </div>

        {method === "momo" && MOMO_ENABLED && (
          <div className="mt-4 block">
            <label htmlFor="booking-momo" className={label}>MTN MoMo number to charge</label>
            <PhoneInput
              id="booking-momo"
              required
              fixedCountry="GH"
              isDark={isDark}
              inputClassName={input}
              autoComplete="off"
              placeholder="24 123 4567"
              onChange={setMomoNumber}
            />
            {fieldError("momo")}
            {MOMO_MODE === "sandbox" && (
              <span className={cn("mt-1.5 block font-body text-[11px]", isDark ? "text-amber-200/70" : "text-amber-700")}>
                Sandbox: any number succeeds. 46733123450 fails, 46733123451 is declined.
              </span>
            )}
          </div>
        )}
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
          : method === "momo"
            ? MOMO_VIA_WHATSAPP
              ? "Continue on WhatsApp"
              : "Send MoMo payment request"
            : "Continue to secure payment"}
      </button>
      <p className={cn("mt-3 text-center font-body text-[11px]", isDark ? "text-cream/40" : "text-gray")}>
        {method === "momo" && MOMO_VIA_WHATSAPP
          ? "Our team gets your details and replies on WhatsApp to confirm your dates and send MoMo payment details."
          : method === "momo"
          ? "MTN will ask you to approve the payment on your phone. Your dates are held for 10 minutes."
          : "You'll pay on Stripe's secure page. Your dates are held for 30 minutes."}
      </p>
      <BookingHelp href={whatsappUrl} isDark={isDark} />
    </form>
  );
}
