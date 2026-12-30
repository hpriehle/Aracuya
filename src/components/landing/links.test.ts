import { describe, expect, it } from "vitest";
import { latestAdCookie, presetRoomsScript, stayLink, stayRefScript, stayWhatsapp } from "./links";

describe("stayLink", () => {
  it("names the offer and the ad in the WhatsApp message", () => {
    const l = stayLink(
      "the Entire House",
      "?utm_source=meta&utm_campaign=siteboard-rounds&utm_content=groups-families",
      "x=1; aracuya_utm=utm_source%3Dmeta%26utm_campaign%3Dsiteboard-rounds"
    );
    expect(decodeURIComponent(l.split("text=")[1])).toBe(
      "Hello Aracuya, I'd like to book the Entire House.\nMy dates: \nGuests: \nRef: 101"
    );
  });

  it("the ad on the landing URL beats the ad the cookie remembers", () => {
    const search = "?utm_source=meta&utm_campaign=siteboard-loop&utm_content=groups&x=1";
    expect(latestAdCookie(search)).toBe(
      "aracuya_utm=" + encodeURIComponent("utm_source=meta&utm_campaign=siteboard-loop&utm_content=groups")
    );
    expect(latestAdCookie("?x=1")).toBe("");
    // the A/B arm alone is not an ad: the stored one stays, and with an ad it rides along
    expect(latestAdCookie("?utm_term=ab-groups-page")).toBe("");
    expect(latestAdCookie("?utm_source=meta&utm_term=ab-groups-page")).toBe("aracuya_utm=" + encodeURIComponent("utm_source=meta&utm_term=ab-groups-page"));
    const l = stayLink("the Entire House", search, "aracuya_utm=utm_source%3Dmeta%26utm_campaign%3Dsiteboard-rounds");
    expect(decodeURIComponent(l)).toContain("Ref: 102");
  });

  it("a visitor in the price test: the Ref line ends in their price, with or without an ad", () => {
    const ref = (l: string) => decodeURIComponent(l.split("text=")[1]).split("\n").at(-1);
    expect(ref(stayLink("1 Room", "?utm_source=meta&utm_campaign=siteboard-rounds", "", "p800"))).toBe("Ref: 101800");
    expect(ref(stayLink("1 Room", "", "", "p700"))).toBe("Ref: 000700");
  });

  it("works with no ad behind the visit", () => {
    const l = stayLink("1 Room", "", "");
    expect(decodeURIComponent(l.split("text=")[1])).toBe("Hello Aracuya, I'd like to book 1 Room.\nMy dates: \nGuests: ");
  });
});

describe("stayWhatsapp", () => {
  const text = (url: string) => decodeURIComponent(url.split("text=")[1]);
  it("names the dates picked on the page's booking card in the My dates line", () => {
    expect(text(stayWhatsapp("the Christmas stay", "", "Dec 24, 2026 to Dec 27, 2026"))).toBe(
      "Hello Aracuya, I'd like to book the Christmas stay.\nMy dates: Dec 24, 2026 to Dec 27, 2026\nGuests: "
    );
    expect(text(stayWhatsapp("the Christmas stay", "101", "Dec 24, 2026 to Dec 27, 2026"))).toBe(
      "Hello Aracuya, I'd like to book the Christmas stay.\nMy dates: Dec 24, 2026 to Dec 27, 2026\nGuests: \nRef: 101"
    );
    expect(text(stayWhatsapp("the Christmas stay", ""))).toBe("Hello Aracuya, I'd like to book the Christmas stay.\nMy dates: \nGuests: ");
  });
});

describe("stayRefScript (the WhatsApp buttons before the page's JavaScript)", () => {
  /** The prerendered buttons (no query, no cookie), after the script ran twice. */
  function run(search: string, cookie: string, priceTag = "") {
    const links = [0, 1].map(() => {
      let href = stayLink("the couples stay", "", "", priceTag);
      return { getAttribute: () => href, setAttribute: (_: string, v: string) => void (href = v) };
    });
    const document = { cookie, querySelectorAll: (sel: string) => (sel === "[data-whatsapp-stay]" ? links : []) };
    for (let i = 0; i < 2; i++) new Function("document", "location", stayRefScript(priceTag))(document, { search });
    return links.map((l) => l.getAttribute());
  }
  const utm = (v: string) => `aracuya_ref=abc; aracuya_utm=${encodeURIComponent(v)}`;

  it("gives the same link as stayLink does after hydration, with one Ref line or none", () => {
    for (const [search, cookie] of [
      ["?utm_source=meta&utm_content=x&ref=meta-test", ""],
      ["?utm_source=meta&utm_campaign=Couples+Jan", utm("utm_source=google&utm_campaign=old")], // the newest ad wins
      ["?utm_term=ab-couples-page", utm("utm_source=meta&utm_campaign=siteboard-rounds")], // our own arm tag is not an ad
      ["", utm("utm_source=meta&utm_campaign=jan&fbclid=x")],
      ["?fbclid=x", utm("utm_source=meta")], // an ad with no source: no line, as stayLink
      ["?utm_source=%01", utm("utm_source=meta")],
      ["", ""],
      ["?ref=partner", "aracuya_ref=abc"],
      ["", "aracuya_utm=%E0%A4%A"], // malformed cookie
      ["", "aracuya_utm="],
    ]) {
      for (const tag of ["", "p700", "p800"]) {
        const want = stayLink("the couples stay", search, cookie, tag);
        expect(run(search, cookie, tag), `${search} | ${cookie} | ${tag}`).toEqual([want, want]);
      }
    }
    expect(decodeURIComponent(run("?utm_source=meta&utm_campaign=test", "")[0].split("text=")[1])).toBe(
      "Hello Aracuya, I'd like to book the couples stay.\nMy dates: \nGuests: \nRef: 199"
    );
    expect(decodeURIComponent(run("", "")[0])).not.toContain("Ref:");
  });
});

describe("presetRoomsScript (the room the page's booking card opens on)", () => {
  function run(rooms: number, search: string) {
    let url = "";
    const history = { state: null, replaceState: (_s: unknown, _t: string, u: string) => void (url = u) };
    new Function("location", "history", presetRoomsScript(rooms))({ search, pathname: "/stay/groups", hash: "" }, history);
    return url;
  }
  it("adds the room and keeps the ad and the A/B arm; a room already in the address wins", () => {
    expect(run(3, "?utm_source=meta&utm_term=ab-groups-page")).toBe("/stay/groups?utm_source=meta&utm_term=ab-groups-page&rooms=3");
    expect(run(1, "")).toBe("/stay/groups?rooms=1");
    expect(run(3, "?rooms=2")).toBe("");
  });
});
