import { describe, expect, it } from "vitest";
import { stayLinks } from "./links";

describe("stayLinks", () => {
  it("carries the room and the ad's UTMs into /reserve, and the Ref line into WhatsApp", () => {
    const l = stayLinks(
      3,
      "the Entire House",
      "?utm_source=meta&utm_content=groups-families",
      "x=1; aracuya_utm=utm_source%3Dmeta%26utm_campaign%3Djan"
    );
    expect(l.book).toBe("/reserve?rooms=3&utm_source=meta&utm_content=groups-families");
    expect(decodeURIComponent(l.whatsapp.split("text=")[1])).toBe(
      "Hello Aracuya, I'd like to book the Entire House.\nRef: meta-jan"
    );
  });

  it("works with no ad behind the visit", () => {
    const l = stayLinks(1, "1 Room", "", "");
    expect(l.book).toBe("/reserve?rooms=1");
    expect(decodeURIComponent(l.whatsapp)).not.toContain("Ref:");
  });
});
