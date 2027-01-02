import { AsYouType, getCountries, getCountryCallingCode, parsePhoneNumberFromString, validatePhoneNumberLength, type CountryCode } from "libphonenumber-js/min";
import metadata from "libphonenumber-js/min/metadata";

const GHANA = "Ghana numbers have 10, like 024 123 4567.";

/**
 * A Ghana number as typed: with or without 233, and the digits after that without the first 0.
 * Null when it belongs to another country. `country` is the one picked in the form; without it only "+233…" is Ghanaian.
 */
function ghana(typed: string, country?: CountryCode): { code: boolean; national: string } | null {
  let s = typed.replace(/[^\d+]/g, "");
  if (country) s = s.replace(/^00233/, "+233");
  const plus = s.startsWith("+233");
  if (!plus) {
    if (country !== "GH" || /^\+[1-9]/.test(s)) return null;
    // "0044…" is a number abroad; "0024…" is a Ghana number with a 0 too many.
    if (s.startsWith("00")) {
      const abroad = parsePhoneNumberFromString(s, country);
      if (abroad && abroad.countryCallingCode !== "233" && abroad.isValid()) return null;
    }
  }
  const digits = s.replace(/\D/g, "");
  // Nine digits are a whole number without its 0, also when they start with 233 (023 is a Ghana prefix).
  const code = plus || (digits.startsWith("233") && digits.length !== 9);
  return { code, national: code ? digits.slice(3) : digits };
}

/** Ghana is judged by its digits alone: the library doesn't know every new prefix. */
const ghanaComplete = (national: string) => /^0?[1-9]\d{8}$/.test(national);

/** "0551234567" in Ghana → "+233 55 123 4567": drops the national trunk 0 where the country uses one. */
export function internationalPhone(country: CountryCode, national: string): string {
  if (!national.replace(/\D/g, "")) return "";
  const gh = ghana(national, country);
  const number = !gh
    ? parsePhoneNumberFromString(national, country)
    : ghanaComplete(gh.national)
      ? parsePhoneNumberFromString(`+233${gh.national.replace(/^0/, "")}`)
      : undefined;
  return number?.formatInternational() ?? `+${getCountryCallingCode(country)} ${national.trim()}`;
}

/**
 * The country a number names with its own code: "+44…", "0044…" before a whole number, "233…" before a whole Ghana number.
 * Undefined when it names none. `picked` stays when it shares the code (+1 is the US, Canada and more).
 */
export function typedCountry(typed: string, picked: CountryCode): CountryCode | undefined {
  const s = typed.replace(/[^\d+]/g, "");
  if (/^233[1-9]\d{8}$/.test(s)) return "GH";
  let code: string | undefined;
  if (s.startsWith("+")) {
    const asTyped = new AsYouType();
    asTyped.input(s);
    code = asTyped.getCallingCode();
  } else if (s.startsWith("00")) {
    // "0024…" is a Ghana number with a 0 too many: only a whole number abroad counts.
    const abroad = parsePhoneNumberFromString(`+${s.slice(2)}`);
    if (abroad?.isValid()) code = abroad.countryCallingCode;
  }
  if (!code) return;
  return getCountryCallingCode(picked) === code ? picked : (metadata.country_calling_codes[code]?.[0] as CountryCode | undefined);
}

/** What is wrong with a number, in words for the guest; "" when it is whole. Without `country` it must be in international form. */
export function phoneError(typed: string, country?: CountryCode): string {
  const gh = ghana(typed, country);
  if (gh) {
    const { code, national } = gh;
    if (ghanaComplete(national)) return "";
    const zero = national.startsWith("0");
    const count = national.length + (zero ? 0 : 1); // always counted with the 0, as in the example
    if (count === 10) return "Ghana numbers start with one 0 and have 10 digits, like 024 123 4567.";
    const lead = code ? (zero ? "After 233, this" : "With 0 instead of 233, this") : zero ? "This" : "With a 0 at the start, this";
    return `${lead} number has ${count} digit${count === 1 ? "" : "s"}. ${GHANA}`;
  }

  const n = parsePhoneNumberFromString(typed, country);
  // In the form, judged as the server will see it.
  if (country ? isCompletePhone(internationalPhone(country, typed)) : n?.isPossible()) return "";
  // A number typed with its own "+44" is judged by that code, not by the country picked.
  const dial = typed.trim().startsWith("+") ? n?.countryCallingCode : country && getCountryCallingCode(country);
  if (!dial) return "Please enter a valid phone number, with the right country code";
  const sharing = getCountries().filter((c) => getCountryCallingCode(c) === dial);
  const named = country && sharing.includes(country) ? country : sharing.length === 1 ? sharing[0] : undefined;
  const where = named ? new Intl.DisplayNames(["en"], { type: "region" }).of(named) : `+${dial}`;
  const wrong = validatePhoneNumberLength(typed, country) === "TOO_LONG" ? "has too many digits" : "isn't complete";
  return `This number ${wrong} for ${where}. Please check the number and the country code.`;
}

/** A whole number in international form, not one still being typed. */
export const isCompletePhone = (phone: string): boolean => !phoneError(phone);
