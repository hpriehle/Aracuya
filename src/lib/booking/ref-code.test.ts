import { describe, expect, it } from "vitest";
import { REF_MEANINGS, decodeRef, encodeRef, encodeRefScript } from "./ref-code";

// ad, price tag, code, what the code reads back as
const both = [
  ["meta-siteboard-rounds", "", "101", "meta-siteboard-rounds"],
  ["meta-siteboard-loop", "", "102", "meta-siteboard-loop"],
  ["ig", "", "200", "ig"],
  ["google", "", "300", "google"],
  ["tiktok-siteboard-loop", "", "402", "tiktok-siteboard-loop"],
  ["chatgpt.com", "", "500", "chatgpt.com"],
  ["meta-siteboard-rounds", "p800", "101800", "meta-siteboard-rounds.p800"],
  ["meta-siteboard-rounds", "p1200", "1011200", "meta-siteboard-rounds.p1200"],
  ["", "p700", "000700", "p700"],
  ["", "", "", ""],
  // not in the table: that there was an ad is kept, its name is not
  ["facebook", "", "900", "other"],
  ["meta-Couples Jan", "", "199", "meta-other"],
  ["bing-jan", "p800", "999800", "other-other.p800"],
  ["constructor-toString", "", "999", "other-other"],
  ["Meta-Siteboard-Rounds", "", "101", "meta-siteboard-rounds"],
];

describe("the Ref code", () => {
  it.each(both)("%s %s → %s → %s, the same before the page's JavaScript", (ad, price, code, back) => {
    expect(encodeRef(ad, price)).toBe(code);
    expect(decodeRef(code)).toBe(back);
    if (ad) expect(new Function(`return ${encodeRefScript(price)}`)()(ad)).toBe(code);
  });

  it("leaves old texts and codes that are not in the table as they are", () => {
    for (const ref of ["meta-siteboard-rounds", "meta-jan.p800", "p700", "ig", "2027", "10", "10180", "150", "701"]) expect(decodeRef(ref)).toBe(ref);
  });

  it("has a meaning for every code", () => {
    expect(REF_MEANINGS).toMatchObject({ "000": "No ad", 101: "Meta ad, Siteboard rounds", 200: "Instagram", 999: "Other source, Other campaign" });
  });
});
