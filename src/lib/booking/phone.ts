import { parsePhoneNumberFromString } from "libphonenumber-js/min";

/**
 * A whole number in international form, not one still being typed. Ghana is checked against its number
 * pattern too: by length alone, a Ghana number missing its last digit passes.
 */
export function isCompletePhone(phone: string): boolean {
  const n = parsePhoneNumberFromString(phone);
  return !!n?.isPossible() && (n.countryCallingCode !== "233" || n.isValid());
}
