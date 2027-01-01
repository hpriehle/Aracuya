"use client";

import { useMemo, useRef, useState } from "react";
import { getCountries, getCountryCallingCode, type CountryCode } from "libphonenumber-js/min";
import { cn } from "@/lib/utils";
import { internationalPhone, phoneError } from "@/lib/booking/phone";

/** Regional-indicator emoji flag for an ISO 3166 country code. */
export function flagEmoji(country: string): string {
  return String.fromCodePoint(...[...country.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)));
}

export { internationalPhone };

/** What is wrong with the number in the field; "" when it is whole or has no digits yet. */
export const problemOf = (c: CountryCode, n: string) => (/\d/.test(n) ? phoneError(n, c) : "");

interface PhoneInputProps {
  /** Full number in international form, e.g. "+233 24 123 4567", what is wrong with it ("" when whole or empty), and the number as typed. */
  onChange: (value: string, problem: string, national: string) => void;
  /** Called when the guest leaves the field (not just for its country) with a wrong number in it. */
  onLeaveWrong?: (problem: string) => void;
  /** Called when the guest picks another country. */
  onCountryChange?: (country: CountryCode) => void;
  inputClassName: string;
  isDark: boolean;
  defaultCountry?: CountryCode;
  /** The number the field starts with, as the guest typed it before. */
  defaultNational?: string;
  /** Lock the country (e.g. a Ghana-only number). */
  fixedCountry?: CountryCode;
  required?: boolean;
  invalid?: boolean;
  placeholder?: string;
  autoComplete?: string;
  id?: string;
}

/**
 * A country picker (flag + dial code) beside the local number. The picker is
 * a native <select> laid invisibly over the flag, so phones get their own
 * scrolling list and it stays accessible.
 */
export function PhoneInput({
  onChange,
  onLeaveWrong,
  onCountryChange,
  inputClassName,
  isDark,
  defaultCountry = "GH",
  defaultNational = "",
  fixedCountry,
  required,
  invalid,
  placeholder,
  autoComplete = "tel-national",
  id,
}: PhoneInputProps) {
  // Ghana by default, not guessed from the browser language: Ghanaian phones set to English (US/UK) showed +1 / +44.
  const [country, setCountry] = useState<CountryCode>(fixedCountry ?? defaultCountry);
  const [national, setNational] = useState(defaultNational);

  const options = useMemo(() => {
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    return getCountries()
      .map((c) => ({ code: c, name: names.of(c) ?? c, dial: getCountryCallingCode(c) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, []);

  const dial = getCountryCallingCode(country);
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const emit = (c: CountryCode, n: string) => {
    clearTimeout(leaveTimer.current);
    onChange(internationalPhone(c, n), problemOf(c, n), n);
  };

  const prefix = (
    <span className="pointer-events-none flex items-center gap-1.5 whitespace-nowrap">
      <span className="text-base leading-none">{flagEmoji(country)}</span>
      <span>+{dial}</span>
      {!fixedCountry && <span className={cn("text-[10px]", isDark ? "text-cream/50" : "text-gray")}>▾</span>}
    </span>
  );

  return (
    <div
      className="flex gap-2"
      onBlur={(e) => {
        const problem = problemOf(country, national);
        if (!problem || !onLeaveWrong || e.currentTarget.contains(e.relatedTarget)) return;
        // A moment later: the new line moves the page, and the tap that left the field must still hit its button.
        leaveTimer.current = setTimeout(() => onLeaveWrong(problem), 200);
      }}
    >
      <div className={cn(inputClassName.replace("w-full", ""), "relative flex shrink-0 items-center")}>
        {prefix}
        {!fixedCountry && (
          <select
            aria-label="Country code"
            className="absolute inset-0 cursor-pointer [scroll-margin-top:inherit] scroll-mb-px opacity-0 [&>option]:text-black"
            value={country}
            onChange={(e) => {
              const c = e.target.value as CountryCode;
              setCountry(c);
              emit(c, national);
              onCountryChange?.(c);
            }}
          >
            {options.map((o) => (
              <option key={o.code} value={o.code}>
                {flagEmoji(o.code)} {o.name} +{o.dial}
              </option>
            ))}
          </select>
        )}
      </div>
      <input
        id={id}
        className={cn(inputClassName, "min-w-0 flex-1")}
        required={required}
        aria-invalid={invalid}
        type="tel"
        inputMode="tel"
        autoComplete={autoComplete}
        placeholder={placeholder}
        value={national}
        onChange={(e) => {
          setNational(e.target.value);
          emit(country, e.target.value);
        }}
      />
    </div>
  );
}
