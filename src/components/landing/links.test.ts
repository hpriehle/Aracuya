import { describe, expect, it } from "vitest";
import { latestAdCookie, stayLinks } from "./links";

describe("stayLinks", () => {
  it("carries the room and the ad's UTMs into /reserve, and the Ref line into WhatsApp", () => {
    const l = stayLinks(
      3,
      "the Entire House",
      "?utm_source=meta&utm_campaign=jan&utm_content=groups-families",
      "x=1; aracuya_utm=utm_source%3Dmeta%26utm_campaign%3Djan"
    );
    expect(l.book).toBe("/reserve?rooms=3&utm_source=meta&utm_campaign=jan&utm_content=groups-families");
    expect(decodeURIComponent(l.whatsapp.split("text=")[1])).toBe(
      "Hello Aracuya, I'd like to book the Entire House.\nRef: meta-jan"
    );
  });

  it("the ad on the landing URL beats the ad the cookie remembers", () => {
    const search = "?utm_source=meta&utm_campaign=feb&utm_content=groups&x=1";
    expect(latestAdCookie(search)).toBe(
      "aracuya_utm=" + encodeURIComponent("utm_source=meta&utm_campaign=feb&utm_content=groups")
    );
    expect(latestAdCookie("?x=1")).toBe("");
    // the A/B arm alone is not an ad: the stored one stays, and with an ad it rides along
    expect(latestAdCookie("?utm_term=ab-groups-page")).toBe("");
    expect(latestAdCookie("?utm_source=meta&utm_term=ab-groups-page")).toBe("aracuya_utm=" + encodeURIComponent("utm_source=meta&utm_term=ab-groups-page"));
    const l = stayLinks(3, "the Entire House", search, "aracuya_utm=utm_source%3Dmeta%26utm_campaign%3Djan");
    expect(decodeURIComponent(l.whatsapp)).toContain("Ref: meta-feb");
  });

  it("a visitor in the price test: the Ref line ends in their price, with or without an ad", () => {
    const text = (l: { whatsapp: string }) => decodeURIComponent(l.whatsapp.split("text=")[1]);
    expect(text(stayLinks(1, "1 Room for two", "?utm_source=meta&utm_campaign=jan", "", "p800"))).toBe("Hello Aracuya, I'd like to book 1 Room for two.\nRef: meta-jan.p800");
    expect(text(stayLinks(1, "1 Room for two", "", "", "p700"))).toBe("Hello Aracuya, I'd like to book 1 Room for two.\nRef: p700");
  });

  it("works with no ad behind the visit", () => {
    const l = stayLinks(1, "1 Room", "", "");
    expect(l.book).toBe("/reserve?rooms=1");
    expect(decodeURIComponent(l.whatsapp)).not.toContain("Ref:");
  });
});
