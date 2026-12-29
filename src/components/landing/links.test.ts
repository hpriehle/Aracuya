import { describe, expect, it } from "vitest";
import { latestAdCookie, stayLinks, stayRefScript, stayWhatsapp } from "./links";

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
      "Hello Aracuya, I'd like to book the Entire House.\nMy dates: \nGuests: \nRef: meta-jan"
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

  it("works with no ad behind the visit", () => {
    const l = stayLinks(1, "1 Room", "", "");
    expect(l.book).toBe("/reserve?rooms=1");
    expect(decodeURIComponent(l.whatsapp.split("text=")[1])).toBe("Hello Aracuya, I'd like to book 1 Room.\nMy dates: \nGuests: ");
  });
});

describe("stayWhatsapp", () => {
  const text = (url: string) => decodeURIComponent(url.split("text=")[1]);
  it("names the dates picked on the page's booking card in the My dates line", () => {
    expect(text(stayWhatsapp("the Christmas stay", "", "Dec 24, 2026 to Dec 27, 2026"))).toBe(
      "Hello Aracuya, I'd like to book the Christmas stay.\nMy dates: Dec 24, 2026 to Dec 27, 2026\nGuests: "
    );
    expect(text(stayWhatsapp("the Christmas stay", "meta-xmas", "Dec 24, 2026 to Dec 27, 2026"))).toBe(
      "Hello Aracuya, I'd like to book the Christmas stay.\nMy dates: Dec 24, 2026 to Dec 27, 2026\nGuests: \nRef: meta-xmas"
    );
    expect(text(stayWhatsapp("the Christmas stay", ""))).toBe("Hello Aracuya, I'd like to book the Christmas stay.\nMy dates: \nGuests: ");
  });
});

describe("stayRefScript (the WhatsApp buttons before the page's JavaScript)", () => {
  /** The prerendered buttons (no query, no cookie), after the script ran once per pair of buttons. */
  function run(search: string, cookie: string) {
    const links = [0, 1].map(() => {
      let href = stayLinks(1, "the couples stay", "", "").whatsapp;
      return { getAttribute: () => href, setAttribute: (_: string, v: string) => void (href = v) };
    });
    const document = { cookie, querySelectorAll: (sel: string) => (sel === "[data-whatsapp-stay]" ? links : []) };
    for (let i = 0; i < 2; i++) new Function("document", "location", stayRefScript)(document, { search });
    return links.map((l) => l.getAttribute());
  }
  const utm = (v: string) => `aracuya_ref=abc; aracuya_utm=${encodeURIComponent(v)}`;

  it("gives the same link as stayLinks does after hydration, with one Ref line or none", () => {
    for (const [search, cookie] of [
      ["?utm_source=meta&utm_content=x&ref=meta-test", ""],
      ["?utm_source=meta&utm_campaign=Couples+Jan", utm("utm_source=google&utm_campaign=old")], // the newest ad wins
      ["?utm_term=ab-couples-page", utm("utm_source=meta&utm_campaign=jan")], // our own arm tag is not an ad
      ["", utm("utm_source=meta&utm_campaign=jan&fbclid=x")],
      ["?fbclid=x", utm("utm_source=meta")], // an ad with no source: no line, as stayLinks
      ["?utm_source=%01", utm("utm_source=meta")],
      ["", ""],
      ["?ref=partner", "aracuya_ref=abc"],
      ["", "aracuya_utm=%E0%A4%A"], // malformed cookie
      ["", "aracuya_utm="],
    ]) {
      const want = stayLinks(1, "the couples stay", search, cookie).whatsapp;
      expect(run(search, cookie), `${search} | ${cookie}`).toEqual([want, want]);
    }
    expect(decodeURIComponent(run("?utm_source=meta&utm_campaign=test", "")[0].split("text=")[1])).toBe(
      "Hello Aracuya, I'd like to book the couples stay.\nMy dates: \nGuests: \nRef: meta-test"
    );
    expect(decodeURIComponent(run("", "")[0])).not.toContain("Ref:");
  });
});
