"use client";

import { trackMeta } from "@/lib/meta/pixel";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { rooms } from "@/data/rooms";
import { useCurrency } from "@/context/CurrencyContext";
import type { PricingTier } from "@/types/room";
import { PhoneInput } from "./PhoneInput";
import { BookingHelp } from "./BookingHelp";
import { CANCELLATION_POLICY } from "@/lib/booking/policy";

interface BookingCheckoutProps {
  variant: "light" | "dark";
  tier: PricingTier;
  checkIn: string;
  checkOut: string;
  nights: number;
  whatsappUrl: string;
  onBack: () => void;
}

type Method = "card" | "ghana";

const property = rooms[0];
/**
 * Paystack (MoMo on any network, Ghana cards). "off" shows it as coming soon;
 * "test" adds a test-mode note. Set at build time.
 */
const PAYSTACK_MODE = process.env.NEXT_PUBLIC_PAYSTACK_MODE ?? "off";
const PAYSTACK_ENABLED = PAYSTACK_MODE === "test" || PAYSTACK_MODE === "live";

/** Paystack always charges in cedis, whatever currency the site is showing. */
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
  const { formatPrice, rate } = useCurrency();
  const maxGuests = property.occupancy * tier.rooms;
  const totalGhs = tier.price * nights;
  const approxUsd = Math.ceil(totalGhs / rate);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [guests, setGuests] = useState(Math.min(2, maxGuests));
  const [method, setMethod] = useState<Method>("card");
  const [website, setWebsite] = useState(""); // honeypot
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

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
    setSubmitting(true);
    trackMeta("InitiateCheckout");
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

  const methodOption = (value: Method, title: string, detail: string, disabled = false) => (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded border p-3 transition-colors",
        disabled && "cursor-not-allowed opacity-40",
        method === value && !disabled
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
        disabled={disabled}
        onChange={() => setMethod(value)}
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

  return (
    // The id is how the hub tells a reservation from the contact form: the
    // tracker reports it as form#booking-checkout, and the site goal matches it.
    <form id="booking-checkout" onSubmit={handleSubmit} noValidate={false}>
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
          <input className={input} required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block">
          <span className={label}>Email</span>
          <input className={input} required type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <div className="block">
          <label htmlFor="booking-phone" className={label}>WhatsApp number</label>
          <PhoneInput id="booking-phone" required isDark={isDark} inputClassName={input} onChange={setPhone} />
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
          {methodOption(
            "card",
            "International card",
            `Visa, Mastercard, Amex, Apple Pay · charged in USD (about $${approxUsd.toLocaleString("en-US")})`
          )}
          {methodOption(
            "ghana",
            "Mobile Money or Ghana card",
            PAYSTACK_ENABLED
              ? `MTN, Telecel or AirtelTigo MoMo, or a Ghana-issued card · charged in cedis (${formatGhs(totalGhs)})`
              : "Coming soon",
            !PAYSTACK_ENABLED
          )}
        </div>

        {method === "ghana" && PAYSTACK_MODE === "test" && (
          <span className={cn("mt-3 block font-body text-[11px]", isDark ? "text-amber-200/70" : "text-amber-700")}>
            Test mode: Paystack shows test numbers and cards, and no real money is taken.
          </span>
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
          : "Continue to secure payment"}
      </button>
      <p className={cn("mt-3 text-center font-body text-[11px]", isDark ? "text-cream/40" : "text-gray")}>
        {method === "ghana"
          ? "You'll pay on Paystack's secure page. Your dates are held for 30 minutes."
          : "You'll pay on Stripe's secure page. Your dates are held for 30 minutes."}
      </p>
      <BookingHelp href={whatsappUrl} isDark={isDark} />
    </form>
  );
}
