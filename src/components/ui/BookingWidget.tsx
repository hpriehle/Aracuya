"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { eachNight, rangeFits } from "@/lib/booking/availability";
import { BookingCheckout } from "@/components/ui/BookingCheckout";
import { WHATSAPP_NUMBER, rooms } from "@/data/rooms";
import { useCurrency } from "@/context/CurrencyContext";
import { Calendar } from "@/components/ui/Calendar";
import { BookingHelp } from "@/components/ui/BookingHelp";

interface BookingWidgetProps {
  variant?: "light" | "dark";
  /** The guest just came back from Stripe without paying. */
  paymentCancelled?: boolean;
  /** Month the calendar opens on, as "YYYY-MM". Defaults to the current month. */
  initialMonth?: string;
}

const property = rooms[0];
// The page opens on the cheapest option, the one the "from GH₵700" headline is about.
const cheapestTier = property.pricingTiers.reduce((best, t, i, all) => (t.price < all[best].price ? i : best), 0);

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

export function BookingWidget({ variant = "light", paymentCancelled = false, initialMonth }: BookingWidgetProps) {
  const [selectedTier, setSelectedTier] = useState(cheapestTier);
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [calendarOpen, setCalendarOpen] = useState(false);
  // Free rooms per night, reported by the calendar as it loads months.
  const [nights, setNights] = useState<Record<string, number>>({});
  const { formatPrice } = useCurrency();
  const calendarRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const calendarBoxRef = useRef<HTMLDivElement>(null);

  const tier = property.pricingTiers[selectedTier];

  const handleAvailability = useCallback((loaded: Record<string, number>) => {
    setNights((prev) => ({ ...prev, ...loaded }));
  }, []);

  // Once dates are picked, an option is only offered if every night fits it.
  const tierFits = (rooms: number) =>
    !checkIn || !checkOut || rangeFits(nights, checkIn, checkOut, rooms);
  const isDark = variant === "dark";

  const [step, setStep] = useState<"select" | "details">("select");
  // Coming back from Stripe without paying (see /api/booking/cancel).
  const [notice, setNotice] = useState(
    paymentCancelled
      ? "Payment wasn't completed, so nothing was charged and your dates were released. If you have any issues, send us a message on WhatsApp."
      : ""
  );
  const stayNights = checkIn && checkOut ? eachNight(checkIn, checkOut).length : 0;
  const canReserve = stayNights > 0 && tierFits(tier.rooms);

  // Drop ?payment=cancelled so a refresh doesn't show the notice again.
  useEffect(() => {
    if (!paymentCancelled) return;
    const params = new URLSearchParams(window.location.search);
    params.delete("payment");
    const query = params.toString();
    window.history.replaceState(null, "", window.location.pathname + (query ? `?${query}` : ""));
  }, [paymentCancelled]);

  // The calendar and the guest form open below the fold on a phone: visitors tapped "Select dates"
  // again and again, or left the form after seeing only its middle. Bring each to the top.
  useEffect(() => {
    if (calendarOpen) calendarBoxRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [calendarOpen]);
  useEffect(() => {
    if (step === "details") cardRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [step]);

  // Close calendar when clicking outside
  useEffect(() => {
    if (!calendarOpen) return;

    function handleClickOutside(e: MouseEvent) {
      // Taps inside the card are handled by openFromCard.
      if (
        calendarRef.current &&
        !calendarRef.current.contains(e.target as Node) &&
        !cardRef.current?.contains(e.target as Node)
      ) {
        setCalendarOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [calendarOpen]);

  function getWhatsAppUrl() {
    let message = `Hello, I'd like to book ${tier.label} at Aracuya`;

    if (checkIn && checkOut) {
      message += ` from ${formatDateFull(checkIn)} to ${formatDateFull(checkOut)}`;
    }

    message += `. (${formatPrice(tier.price)}/night)`;

    return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
  }

  const shell = cn(
    "w-full scroll-mt-40 rounded-lg p-6 md:p-8",
    isDark
      ? "border border-white/10 bg-white/5 backdrop-blur-xl"
      : "border border-gray-light bg-white"
  );

  if (step === "details" && checkIn && checkOut) {
    return (
      <div ref={cardRef} className={shell}>
        <BookingCheckout
          variant={variant}
          tier={tier}
          checkIn={checkIn}
          checkOut={checkOut}
          nights={stayNights}
          whatsappUrl={getWhatsAppUrl()}
          onBack={() => setStep("select")}
        />
      </div>
    );
  }

  // Visitors tapped the card, the "Dates" label and the price expecting a date picker: any tap
  // on the card that isn't a control opens it (or closes it when open).
  function openFromCard(e: React.MouseEvent) {
    if ((e.target as Element).closest("button, a, input, select, label")) return;
    setCalendarOpen((open) => !open);
  }
  const noDates = !checkIn || !checkOut;

  return (
    <div ref={cardRef} className={cn(shell, "cursor-pointer")} onClick={openFromCard}>
      {notice && (
        <p
          role="status"
          className={cn(
            "mb-6 rounded border px-3 py-2 font-body text-xs",
            isDark ? "border-white/15 text-cream/80" : "border-gray-light text-gray"
          )}
        >
          {notice}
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
          {property.pricingTiers.map((t, i) => {
            const fits = tierFits(t.rooms);
            return (
            <button
              key={t.rooms}
              onClick={() => setSelectedTier(i)}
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
          onClick={() => setCalendarOpen(!calendarOpen)}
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

        {/* Calendar dropdown */}
        {calendarOpen && (
          <div ref={calendarBoxRef} className="mt-2 scroll-mt-40 cursor-default" onClick={(e) => e.stopPropagation()}>
            <Calendar
              variant={variant}
              checkIn={checkIn}
              checkOut={checkOut}
              onSelectCheckIn={setCheckIn}
              onSelectCheckOut={setCheckOut}
              onClose={() => setCalendarOpen(false)}
              roomsNeeded={tier.rooms}
              onAvailability={handleAvailability}
              initialMonth={initialMonth}
            />
          </div>
        )}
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
              {formatPrice(tier.price * stayNights)}
            </span>
          </p>
        )}
        {!noDates && (
        <button
          type="button"
          disabled={!canReserve}
          onClick={() => {
            setNotice("");
            setStep("details");
          }}
          className={cn(
            "inline-flex w-full items-center justify-center rounded px-8 py-3.5 font-body text-small font-medium uppercase tracking-wide transition-all duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40",
            isDark
              ? "bg-cream text-black hover:bg-white focus-visible:outline-cream"
              : "bg-green text-white hover:bg-green-light focus-visible:outline-green"
          )}
        >
          Reserve
        </button>
        )}
        <BookingHelp href={getWhatsAppUrl()} isDark={isDark} />
      </div>
    </div>
  );
}
