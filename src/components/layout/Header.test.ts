import { expect, it } from "vitest";
import { sellsStayOn } from "./Header";

it.each(["/", "/stay/couples", "/stay/groups", "/stay/weekend"])("%s has the open-weekends strip", (path) => {
  expect(sellsStayOn(path, false)).toBe(true);
});

it("the reserve page has it, also as the A/B control under a /stay address", () => {
  expect(sellsStayOn("/reserve", true)).toBe(true);
  expect(sellsStayOn("/stay/couples", true)).toBe(true);
});

it.each(["/about", "/nzulezu", "/contact", "/rooms", "/rooms/standard"])("%s does not", (path) => {
  expect(sellsStayOn(path, false)).toBe(false);
});
