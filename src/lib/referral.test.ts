// ?ref=CODE on any page → aracuya_ref cookie for 30 days.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy, config } from "@/proxy";
import { REF_COOKIE, UTM_COOKIE, parseRefCode, parseUtm, utmSourceLabel } from "@/lib/referral";
import { whatsappAdRef, whatsappBookingText } from "@/lib/booking/whatsapp";

beforeEach(() => vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}"))));

async function visit(url: string) {
  return (await proxy(new NextRequest(url))).cookies.get(REF_COOKIE);
}

describe("parseRefCode", () => {
  it("keeps valid codes as given", () => {
    expect(parseRefCode("Kofi-Tours-1")).toBe("Kofi-Tours-1");
    expect(parseRefCode("a".repeat(40))).toBe("a".repeat(40));
  });
  it("rejects bad codes", () => {
    for (const bad of ["", "a".repeat(41), "kofi tours", "kofi_tours", "<script>", "é", null, undefined]) {
      expect(parseRefCode(bad)).toBeNull();
    }
  });
});

describe("proxy", () => {
  it("sets a 30-day first-party cookie from ?ref", async () => {
    const c = await visit("https://aracuya.com/nzulezu?ref=Carmens-Travels");
    expect(c?.value).toBe("Carmens-Travels");
    expect(c?.maxAge).toBe(30 * 24 * 60 * 60);
    expect(c?.path).toBe("/");
    expect(c?.sameSite).toBe("lax");
    expect(c?.httpOnly).toBe(true);
    expect(c?.secure).toBe(true);
  });

  it("a later ?ref overwrites the cookie", async () => {
    const req = new NextRequest("https://aracuya.com/?ref=NEW-1", { headers: { cookie: `${REF_COOKIE}=OLD` } });
    expect((await proxy(req)).cookies.get(REF_COOKIE)?.value).toBe("NEW-1");
  });

  it("ignores invalid codes and leaves an existing cookie alone", async () => {
    expect(await visit("https://aracuya.com/?ref=not%20valid")).toBeUndefined();
    expect(await visit(`https://aracuya.com/?ref=${"x".repeat(41)}`)).toBeUndefined();
  });

  it("only runs on page requests that carry ?ref", () => {
    expect(config.matcher[0].has).toEqual([{ type: "query", key: "ref" }]);
    const re = new RegExp(`^${config.matcher[0].source}$`);
    expect(re.test("/")).toBe(true);
    expect(re.test("/rooms/villa")).toBe(true);
    expect(re.test("/api/booking")).toBe(false);
    expect(re.test("/_next/static/x.js")).toBe(false);
    expect(re.test("/icon.png")).toBe(false);
  });
});

describe("ad clicks (utm_*, fbclid)", () => {
  const utmCookie = async (url: string, cookie?: string) =>
    (await proxy(new NextRequest(url, cookie ? { headers: { cookie } } : {}))).cookies.get(UTM_COOKIE);

  it("keeps the click in a 30-day cookie the checkout can read", async () => {
    const c = await utmCookie(
      "https://aracuya.com/reserve?utm_source=meta&utm_campaign=siteboard-rounds&utm_content=test-ad&fbclid=TEST&x=1"
    );
    expect(parseUtm(new URLSearchParams(c!.value))).toEqual({
      utm_source: "meta",
      utm_campaign: "siteboard-rounds",
      utm_content: "test-ad",
      fbclid: "TEST",
    });
    expect(c?.maxAge).toBe(30 * 24 * 60 * 60);
    expect(c?.httpOnly).toBeFalsy();
  });

  it("is first touch: a later click doesn't overwrite it", async () => {
    expect(await utmCookie("https://aracuya.com/?utm_source=google", "aracuya_utm=utm_source%3Dmeta")).toBeUndefined();
  });

  it("still sets the ref cookie alongside", async () => {
    const res = await proxy(new NextRequest("https://aracuya.com/?ref=Kofi&utm_source=meta"));
    expect(res.cookies.get(REF_COOKIE)?.value).toBe("Kofi");
    expect(res.cookies.get(UTM_COOKIE)?.value).toBe("utm_source=meta");
  });

  it("strips control characters and long values", () => {
    expect(parseUtm(new URLSearchParams(`utm_source=me%0Ata&utm_content=${"x".repeat(150)}&other=1`))).toEqual({
      utm_source: "meta",
      utm_content: "x".repeat(100),
    });
  });

  it("runs the proxy for every ad key", () => {
    const keys = config.matcher.flatMap((m) => (m.has?.[0].type === "query" ? m.has[0].key : [])); // /stay/:audience (A/B split) and /reserve (price cookie) have no query key
    expect(keys).toEqual(["ref", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid"]);
  });

  it("labels the source for the owner email and calendar", () => {
    expect(utmSourceLabel({ utm_source: "meta", utm_campaign: "siteboard-rounds", utm_content: "test-ad" })).toBe(
      "meta / siteboard-rounds / test-ad"
    );
    expect(utmSourceLabel({ metaFbp: "x" })).toBe("");
  });
});

describe("WhatsApp Ref line", () => {
  const b = { room: "1 room", checkIn: "2027-06-01", checkOut: "2027-06-03", nights: 2, guests: 2, name: "Ama", email: "a@b.co", phone: "+233", totalGhs: 1400 };

  it("ends the message with a short Ref from the cookie", () => {
    const ref = whatsappAdRef("_fbp=fb.1; aracuya_utm=utm_source%3Dmeta%26utm_campaign%3Dsiteboard-rounds%26utm_content%3Dad-1");
    expect(ref).toBe("meta-siteboard-rounds");
    expect(whatsappBookingText({ ...b, adRef: ref }).split("\n").at(-1)).toBe("Ref: meta-siteboard-rounds");
  });

  it("has no Ref line without an ad click", () => {
    expect(whatsappAdRef("_fbp=fb.1")).toBe("");
    expect(whatsappAdRef("aracuya_utm=%E0%A4%A")).toBe("");
    expect(whatsappBookingText({ ...b, adRef: "" })).not.toContain("Ref:");
  });
});
