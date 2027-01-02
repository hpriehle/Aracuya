import { describe, expect, it } from "vitest";
import { internationalPhone, isCompletePhone, phoneError, typedCountry } from "./phone";

const LIKE = "Ghana numbers have 10, like 024 123 4567.";

describe("a Ghana number", () => {
  it.each([
    "0244123456", "244123456", "233244123456", "+233244123456", "2330244123456", "00233244123456", "+2330244123456",
    "024 412 3456", "024-412-3456", "+233 (0)24 412 3456", "233 24 412 3456", "00233 24-412-3456",
  ])("passes however it is written (%s)", (typed) => {
    expect(phoneError(typed, "GH")).toBe("");
    expect(internationalPhone("GH", typed)).toBe("+233 24 412 3456");
  });

  it.each(["0604123456", "604123456", "233604123456", "2330604123456"])("passes with a prefix the library doesn't know (%s)", (typed) => {
    expect(phoneError(typed, "GH")).toBe("");
    expect(internationalPhone("GH", typed)).toBe("+233 604123456");
    expect(isCompletePhone("+233 604123456")).toBe(true);
  });

  it("without its 0 can start with 233", () => {
    expect(phoneError("233123456", "GH")).toBe("");
    expect(internationalPhone("GH", "233123456")).toBe(internationalPhone("GH", "0233123456"));
  });

  it.each([
    ["02441234567", `This number has 11 digits. ${LIKE}`],
    ["024 412 345", `This number has 9 digits. ${LIKE}`],
    ["0", `This number has 1 digit. ${LIKE}`],
    ["2441234567", `With a 0 at the start, this number has 11 digits. ${LIKE}`],
    ["24412345", `With a 0 at the start, this number has 9 digits. ${LIKE}`],
    ["2332441234567", `With 0 instead of 233, this number has 11 digits. ${LIKE}`],
    ["+23324412345", `With 0 instead of 233, this number has 9 digits. ${LIKE}`],
    ["0023324412345", `With 0 instead of 233, this number has 9 digits. ${LIKE}`],
    ["23302441234567", `After 233, this number has 11 digits. ${LIKE}`],
    ["00244123456", `This number has 11 digits. ${LIKE}`],
    ["00271234567", `This number has 11 digits. ${LIKE}`], // not South Africa
    ["0024412345", "Ghana numbers start with one 0 and have 10 digits, like 024 123 4567."],
  ])("of the wrong length is explained, true for what was typed (%s)", (typed, line) => {
    expect(phoneError(typed, "GH")).toBe(line);
    expect(isCompletePhone(internationalPhone("GH", typed))).toBe(false); // so it is never saved
  });
});

describe("a number of another country", () => {
  it.each([
    ["US", "201 555 0123"], ["GB", "020 7946 0018"], ["IT", "06 1234 5678"], ["GH", "+44 20 7946 0018"], ["GH", "0044 20 7946 0018"], ["US", "+233 24 412 3456"],
  ] as const)("passes (%s %s)", (country, typed) => {
    expect(phoneError(typed, country)).toBe("");
    expect(isCompletePhone(internationalPhone(country, typed))).toBe(true);
  });

  it.each([
    ["US", "201 555", "This number isn't complete for United States. Please check the number and the country code."],
    ["CA", "2", "This number isn't complete for Canada. Please check the number and the country code."],
    ["US", "201 555 01234", "This number has too many digits for United States. Please check the number and the country code."],
    ["GH", "+999 12345678", "Please enter a valid phone number, with the right country code"],
    ["GH", "+44 2079", "This number isn't complete for +44. Please check the number and the country code."],
    [undefined, "+1 201555", "This number isn't complete for +1. Please check the number and the country code."],
    [undefined, "+234 80", "This number isn't complete for Nigeria. Please check the number and the country code."],
  ] as const)("of the wrong length is explained (%s %s)", (country, typed, line) => {
    expect(phoneError(typed, country)).toBe(line);
  });
});

it.each(["", "0244123456", "00233244123456", "+999 123", "call me"])("without a country the code must be there (%s)", (phone) => {
  expect(phoneError(phone)).toBe("Please enter a valid phone number, with the right country code");
});

describe("the country a number names itself", () => {
  it.each([
    ["GH", "+44 7911 123456", "GB"], ["GH", "+44", "GB"], ["GH", "0044 7911 123456", "GB"], ["GH", "+1 415 555 2671", "US"], ["GH", "+234 80", "NG"],
    ["AM", "+233 24 123 4567", "GH"], ["AM", "00233 24 123 4567", "GH"], ["AM", "233 24 123 4567", "GH"], ["GH", "+7 9", "RU"],
    ["CA", "+1 416 555 0123", "CA"], // Canada was picked and shares +1: it stays
  ] as const)("%s, %s typed: %s", (picked, typed, country) => {
    expect(typedCountry(typed, picked)).toBe(country);
    if (typed.length > 8) expect(isCompletePhone(internationalPhone(country, typed))).toBe(true);
  });

  it.each([
    ["GH", "024 123 4567"], ["GH", "24 123 4567"], ["GH", "0024 123 4567"], ["GH", "+"], ["GH", "+4"], ["GH", "0044 79"], ["GH", ""],
    ["US", "233 241 2345"], // a US number that starts with 233
    ["GB", "020 7946 0018"],
  ] as const)("%s, %s typed: none, the country stays", (picked, typed) => {
    expect(typedCountry(typed, picked)).toBeUndefined();
  });
});
