"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { rooms } from "@/data/rooms";
import { useCurrency } from "@/context/CurrencyContext";
import type { PricingTier } from "@/types/room";
import { PhoneInput } from "./PhoneInput";
import { BookingHelp } from "./BookingHelp";
import { CANCELLATION_POLICY } from "@/lib/booking/policy";
import { refWithPrice, whatsappAdRef, whatsappBookingUrl } from "@/lib/booking/whatsapp";
import { usePriceRecheck, usePriceStale, usePriceTag } from "@/components/price/tiers";
import { trackMeta } from "@/lib/meta/pixel";

interface BookingCheckoutProps {
  variant: "light" | "dark";
  tier: PricingTier;
  checkIn: string;
  checkOut: string;
  nights: number;
  whatsappUrl: string;
  onBack: () => void;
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

export function BookingCheckout({
  variant,
  tier,
  checkIn,
  checkOut,
  nights,
  whatsappUrl,
  onBack,
}: BookingCheckoutProps) {
  const isDark = variant === "dark";
  const { formatPrice, rate, currency } = useCurrency();
  const priceTag = usePriceTag();
  const maxGuests = property.occupancy * tier.rooms;
  const totalGhs = tier.price * nights;
  // The price can change under an open form (docs/price-test.md, "A tab left open"): nothing is sent until the guest has confirmed the new one.
  const recheck = usePriceRecheck();
  const priceStale = usePriceStale();
  const [agreed, setAgreed] = useState(tier.price);
  const priceChanged = agreed !== tier.price;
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

  /** onWhatsApp: send the request to the team on WhatsApp instead of paying on the site. */
  async function handleSubmit(e: React.FormEvent, onWhatsApp = method === "momo" && MOMO_VIA_WHATSAPP) {
    e.preventDefault();
    if (priceChanged) return;
    setError("");
    // Checked here, not by the browser: Android webviews block the submit without showing why.
    const emailOptional = onWhatsApp;
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = "Please enter your name.";
    if (email.trim() ? !EMAIL_RE.test(email.trim()) : !emailOptional)
      errs.email = email.trim()
        ? "This email address isn't complete. It should look like name@gmail.com."
        : "Please enter your email. Your booking confirmation goes there.";
    if (!phone) errs.phone = "Please enter your WhatsApp number.";
    setFieldErrors(errs);
    const firstBad = Object.keys(errs)[0];
    if (firstBad) {
      const el = document.getElementById(`booking-${firstBad}`);
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      el?.focus({ preventScroll: true });
      return;
    }
    if (onWhatsApp) {
      if (website) return;
      // WhatsApp opens in this very tap, before the server can refuse: a price cookie that changed since the price was asked stops it here.
      if (priceStale()) {
        recheck().then(() => setError("We checked the price again. Please tap the button once more."));
        return;
      }
      const lead = { rooms: tier.rooms, checkIn, checkOut, name, email, phone };
      // The browser pixel and the server (CAPI) send the same event_id, so Meta counts the Lead once.
      const eventId = `LEAD-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
      // Sent before WhatsApp opens, with keepalive: it reaches the server (Meta and the owner email) even as the page is left.
      fetch("/api/booking/lead", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...lead, guests, eventId, shownGhs: totalGhs }),
        keepalive: true,
      })
        .then((res) => res.status === 409 && recheck()) // refused at this price: the notice asks to confirm the new one
        .catch(() => {});
      // Opened before any await, so browsers treat it as the guest's own tap.
      window.open(
        whatsappBookingUrl({ ...lead, room: tier.label, nights, guests, totalGhs, adRef: refWithPrice(whatsappAdRef(document.cookie), priceTag) }),
        "_blank",
        "noopener,noreferrer"
      );
      trackMeta("Lead", { value: totalGhs, currency: "GHS" }, eventId);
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
          shownGhs: totalGhs,
        }),
      });
      const data = await res.json().catch(() => ({}));
      // Refused at the price shown, nothing held or charged: the notice below asks to confirm the new one.
      if (data.priceChanged && (await recheck())) {
        setSubmitting(false);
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

      {priceChanged && (
        <div role="alert" data-price-changed className="mt-4 rounded border border-amber-400/50 bg-amber-500/10 px-3 py-3 font-body text-xs">
          <p className={isDark ? "text-cream" : "text-black"}>
            The price has changed: {tier.label} is now {formatGhs(tier.price)} a night, not {formatGhs(agreed)}. Your total is{" "}
            <strong>{formatGhs(totalGhs)}</strong> for {nights} night{nights === 1 ? "" : "s"}.
          </p>
          <button type="button" onClick={() => (setAgreed(tier.price), setError(""))} className={cn("mt-2 font-medium underline", isDark ? "text-cream" : "text-green")}>
            OK, continue at {formatGhs(totalGhs)}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-4 rounded border border-red-400/40 bg-red-500/10 px-3 py-2 font-body text-xs text-red-300">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting || priceChanged}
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
          : method === "momo"
          ? "You'll pay on Paystack's secure page. Your dates are held for 30 minutes."
          : "You'll pay on Stripe's secure page. Your dates are held for 30 minutes."}
      </p>
      {method === "momo" && PAYSTACK_ON && (
        <p className={cn("mt-3 text-center font-body text-[11px]", isDark ? "text-cream/40" : "text-gray")}>
          Can&apos;t pay online?{" "}
          <button type="button" onClick={(e) => handleSubmit(e, true)} className="underline">
            Request your booking on WhatsApp
          </button>
        </p>
      )}
      <BookingHelp href={whatsappUrl} isDark={isDark} />
    </form>
  );
}
