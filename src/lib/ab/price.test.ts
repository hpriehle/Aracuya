// Price test (docs/price-test.md): the setting, the draw in the proxy, and the amount the real booking
// routes charge per arm. Only the outside world is replaced (Stripe, the calendar, the owner alert, Meta).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { isReservePage, nightly, priceArm, priceTag, splitPriceRef, termNow, termScript, testPrice, tiersFor } from "./price";
import { abTagScript } from "./split";

const createSession = vi.fn<(args: { metadata: Record<string, string>; line_items: { price_data: { unit_amount: number } }[] }) => Promise<object>>(
  async () => ({ id: "cs_test_1", url: "https://checkout.stripe.com/x" })
);
const createHold = vi.fn<(details: { totalGhs: number }) => Promise<string>>(async () => "evt_1");
const sendLeadEmail = vi.fn<(lead: { totalGhs: number }) => Promise<void>>(async () => {});
vi.mock("@/lib/booking/calendar", async (orig) => ({
  ...(await orig<typeof import("@/lib/booking/calendar")>()),
  getFreeRooms: vi.fn(async () => ({})),
  createHold,
  attachPaymentRef: vi.fn(async () => {}),
  releaseHold: vi.fn(async () => {}),
}));
vi.mock("@/lib/booking/availability", async (orig) => ({
  ...(await orig<typeof import("@/lib/booking/availability")>()),
  rangeFits: () => true,
}));
vi.mock("@/lib/booking/ghl-booking", () => ({ ghlBookingStarted: vi.fn(async () => {}) }));
vi.mock("@/lib/booking/pricing", async (orig) => ({
  ...(await orig<typeof import("@/lib/booking/pricing")>()),
  getGhsPerUsd: vi.fn(async () => 10),
}));
vi.mock("@/lib/payments/stripe", async (orig) => ({
  ...(await orig<typeof import("@/lib/payments/stripe")>()),
  getStripe: () => ({ checkout: { sessions: { create: createSession } } }),
  isStripeTestMode: () => false,
}));
vi.mock("@/lib/booking/email", () => ({ sendLeadEmail }));
vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));

const { proxy } = await import("@/proxy");
const booking = await import("@/app/api/booking/route");
const lead = await import("@/app/api/booking/lead/route");

const FB = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 [FB_IAB/FB4A;]";
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const land = (path: string, cookie = "", ua = FB) =>
  proxy(new NextRequest(`https://aracuya.com${path}`, { headers: { "user-agent": ua, ...(cookie ? { cookie } : {}) } }));
let ip = 0;
const post = (url: string, cookie: string, body: object, ua = FB) =>
  new NextRequest(`https://aracuya.com${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, "user-agent": ua, "x-nf-client-connection-ip": `10.2.0.${++ip}` },
    body: JSON.stringify(body),
  });
/** A 2-night card booking: [GH₵ total on the hold, USD cents Stripe is asked for] at 10 GH₵ per USD. */
async function charged(cookie: string, rooms = 1, extra: object = {}, ua = FB) {
  const res = await booking.POST(
    post("/api/booking", cookie, {
      rooms, checkIn: day(60), checkOut: day(62), name: "Test Guest", email: "guest@example.com", phone: "+233 24 123 4567", guests: 2, method: "card", ...extra,
    }, ua)
  );
  expect(res.status).toBe(200);
  const session = createSession.mock.calls.at(-1)![0];
  expect(session.metadata.totalGhs).toBe(String(createHold.mock.calls.at(-1)![0].totalGhs));
  return [createHold.mock.calls.at(-1)![0].totalGhs, session.line_items[0].price_data.unit_amount];
}

beforeEach(() => vi.stubEnv("PRICE_TEST_GHS", "800"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the setting", () => {
  it("is off unless PRICE_TEST_GHS is a sane price", () => {
    delete process.env.PRICE_TEST_GHS; // unset (afterEach puts it back)
    expect(testPrice()).toBeNull();
    for (const v of ["", " ", "abc", "0", "-800", "800.5", "8e2", "349", "700", "1350", "99999"]) expect(testPrice(v)).toBeNull();
    expect(testPrice("800")).toBe(800);
    expect(testPrice("650")).toBe(650);
  });

  it("only 1 Room differs between the arms", () => {
    expect(tiersFor("base").map((t) => t.price)).toEqual([2000, 1350, 700]);
    expect(tiersFor("test").map((t) => t.price)).toEqual([2000, 1350, 800]);
    expect(nightly("test")).toBe(800);
  });

  it("a cookie that is not the test arm, a crawler, or the test off: today's price", () => {
    expect(priceArm("test", FB)).toBe("test");
    for (const c of [undefined, "base", "TEST", "650", "test "]) expect(priceArm(c, FB)).toBe("base");
    expect(priceArm("test", "facebookexternalhit/1.1")).toBe("base");
    expect(priceArm("test", "WhatsApp/2.23.20.0 A")).toBe("base"); // the link preview of a shared page
    expect(priceArm("test", FB, null)).toBe("base");
  });
});

describe("the price on a booking's utm_term", () => {
  const ua = "Mozilla/5.0";
  it("is the price charged now, not the one stored at the landing", () => {
    expect(termNow("ab-couples-control.p800", "test", ua, 800)).toBe("ab-couples-control.p800");
    expect(termNow("ab-couples-control.p800", "test", ua, 850)).toBe("ab-couples-control.p850"); // the test price changed
    expect(termNow("ab-couples-control.p800", "base", ua, 850)).toBe("ab-couples-control.p700");
    expect(termNow("ab-couples-control", "test", ua, 850)).toBe("ab-couples-control.p850"); // landed while the test was off
  });
  it("is gone with the test off, for a crawler, and without a price cookie", () => {
    expect(termNow("ab-couples-control.p800", "test", ua, null)).toBe("ab-couples-control");
    expect(termNow("ab-couples-control.p700", "base", ua, null)).toBe("ab-couples-control");
    expect(termNow("ab-couples-control.p800", "test", "Googlebot", 800)).toBe("ab-couples-control");
    expect(termNow("ab-couples-control.p800", undefined, ua, 800)).toBe("ab-couples-control");
  });
  it("leaves an ad's own utm_term alone", () => {
    expect(termNow("villa.p800", "test", ua, 850)).toBe("villa.p800");
  });
});

describe("termScript: an old address on any page, before the tracker reads it", () => {
  function run(test: number | null, search: string, cookie: string) {
    let replaced = "unchanged";
    new Function("location", "document", "history", termScript(test))(
      { pathname: "/reserve", search, hash: "" },
      { cookie },
      { state: null, replaceState: (_s: unknown, _t: string, u: string) => (replaced = u) }
    );
    return replaced;
  }
  const old = "?rooms=1&utm_term=ab-couples-page.p800";

  it("carries the price of now, or none", () => {
    expect(run(850, old, "aracuya_price=test")).toBe("/reserve?rooms=1&utm_term=ab-couples-page.p850");
    expect(run(850, old, "x=1; aracuya_price=base")).toBe("/reserve?rooms=1&utm_term=ab-couples-page.p700");
    expect(run(850, old, "")).toBe("/reserve?rooms=1&utm_term=ab-couples-page"); // no price cookie
    expect(run(null, old, "aracuya_price=test")).toBe("/reserve?rooms=1&utm_term=ab-couples-page"); // test off
    expect(run(850, "?utm_term=ab-couples-control", "aracuya_price=test")).toBe("/reserve?utm_term=ab-couples-control.p850");
  });
  it("leaves a right term, an ad's own term and an address without one as they are", () => {
    expect(run(800, old, "aracuya_price=test")).toBe("unchanged");
    expect(run(850, "?utm_term=villa.p800", "aracuya_price=test")).toBe("unchanged");
    expect(run(850, "?rooms=1", "aracuya_price=test")).toBe("unchanged");
  });
});

describe("the price in a WhatsApp message's Ref line", () => {
  it("is read back as the ad and the price, whatever the setting is now", () => {
    expect(splitPriceRef("meta-jan.p800")).toEqual({ ad: "meta-jan", ghs: 800 });
    expect(splitPriceRef("p700")).toEqual({ ad: "", ghs: 700 });
    vi.stubEnv("PRICE_TEST_GHS", "");
    expect(splitPriceRef("meta-jan.p800")).toEqual({ ad: "meta-jan", ghs: 800 });
  });

  it("anything else is an ordinary Ref", () => {
    for (const ref of ["meta-jan", "", "meta-jan.p1", "meta-jan.p9999", "meta-jan.p1350", "meta-p800", "meta.p800x"]) expect(splitPriceRef(ref)).toEqual({ ad: ref, ghs: null });
  });
});

describe("off by default", () => {
  beforeEach(() => vi.stubEnv("PRICE_TEST_GHS", ""));

  it("no price cookie, the LP3 term as it was, and today's amount also with a test cookie", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    const res = await land("/stay/couples");
    expect(res.cookies.get("aracuya_price")).toBeUndefined();
    expect(res.cookies.get("aracuya_utm")?.value).toBe("utm_term=ab-couples-control");
    expect(res.headers.get("x-middleware-override-headers")).toBeNull();
    expect(priceTag("test")).toBeNull();
    expect(await charged("aracuya_price=test")).toEqual([1400, 14000]);
  });
});

describe("the draw on /stay/<audience>", () => {
  it("about half and half, on its own coin", async () => {
    let test = 0;
    const both = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const res = await land("/stay/couples");
      const arm = res.cookies.get("aracuya_price")!.value;
      if (arm === "test") test++;
      both.add(`${res.cookies.get("aracuya_ab_couples")!.value}/${arm}`);
    }
    expect(test).toBeGreaterThan(900);
    expect(test).toBeLessThan(1100);
    expect(both.size).toBe(4); // page/base, page/test, control/base, control/test
  });

  it("remembers the arm 30 days, shows it on this very request, and names the price in utm_term", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    const res = await land("/stay/weekend");
    expect(res.cookies.get("aracuya_price")).toMatchObject({ value: "test", maxAge: 30 * 24 * 60 * 60, path: "/" });
    expect(res.headers.get("x-middleware-request-cookie")).toContain("aracuya_price=test");
    expect(res.cookies.get("aracuya_utm")?.value).toBe("utm_term=ab-weekend-control.p800");
    vi.spyOn(Math, "random").mockReturnValue(0.1);
    expect((await land("/stay/groups")).cookies.get("aracuya_utm")?.value).toBe("utm_term=ab-groups-page.p700");
  });

  it("one draw for the whole site: the cookie decides on every audience, whatever the draw", async () => {
    for (const [held, ghs] of [["test", 800], ["base", 700], ["cheap", 700]] as const) {
      for (const audience of ["couples", "groups", "weekend"]) {
        vi.spyOn(Math, "random").mockReturnValue(held === "test" ? 0.1 : 0.9);
        const res = await land(`/stay/${audience}`, `aracuya_price=${held}; aracuya_ab_${audience}=page`);
        expect(res.cookies.get("aracuya_price")).toBeUndefined(); // kept as it is
        expect(res.cookies.get("aracuya_utm")?.value).toBe(`utm_term=ab-${audience}-page.p${ghs}`);
      }
    }
  });

  it("no draw for crawlers, ?ab=page, or pages outside /stay", async () => {
    for (const res of [
      await land("/stay/couples", "", "facebookexternalhit/1.1"),
      await land("/stay/couples", "", "Mozilla/5.0 (compatible; Googlebot/2.1)"),
      await land("/stay/couples?ab=page"),
      await land("/reserve?utm_source=meta"),
      await land("/?utm_source=meta"),
    ]) {
      expect(res.cookies.get("aracuya_price")).toBeUndefined();
    }
  });

  it("with AB_SPLIT=off the price test goes on, everyone on the audience page", async () => {
    vi.stubEnv("AB_SPLIT", "off");
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    const res = await land("/stay/couples", "aracuya_ab_couples=control");
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.cookies.get("aracuya_price")?.value).toBe("test");
    expect(res.cookies.get("aracuya_ab_couples")?.value).toBe("page");
    expect(res.cookies.get("aracuya_utm")?.value).toBe("utm_term=ab-couples-page.p800");
  });
});

describe("/reserve stays a static page: one built page per price arm, picked by the cookie", () => {
  const served = (res: Response) => res.headers.get("x-middleware-rewrite")?.replace("https://aracuya.com", "") ?? null;

  it("a visitor in the test gets their arm's page under /reserve, query kept, and no shared cache keeps it", async () => {
    for (const arm of ["test", "base"]) {
      const res = await land("/reserve?rooms=3&payment=cancelled", `aracuya_price=${arm}`);
      expect(served(res)).toBe(`/reserve/${arm}?rooms=3&payment=cancelled`);
      expect(res.headers.get("Cache-Control")).toBe("private, max-age=0, must-revalidate");
      expect(res.cookies.get("aracuya_price")).toBeUndefined();
    }
  });

  it("no cookie, a tampered cookie, a crawler: the plain page, untouched", async () => {
    for (const res of [
      await land("/reserve?utm_source=meta"),
      await land("/reserve", "aracuya_price=cheap"),
      await land("/reserve", "aracuya_price=test", "Mozilla/5.0 (compatible; Googlebot/2.1)"),
    ]) {
      expect(served(res)).toBeNull();
      expect(res.headers.get("Cache-Control")).toBeNull();
    }
  });

  it("the control arm of a landing page gets the price drawn on this very request", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.9); // control, test
    expect(served(await land("/stay/couples?fbclid=abc"))).toBe("/reserve/test?fbclid=abc");
    expect(served(await land("/stay/couples", "aracuya_price=base"))).toBe("/reserve/base");
    expect(served(await land("/stay/couples", "aracuya_price=cheap"))).toBe("/reserve");
  });

  it("the header treats an arm's page as the booking page (transparent over the photo, the weekends strip)", () => {
    expect(["reserve", "reserve/base", "reserve/test"].map(isReservePage)).toEqual([true, true, true]);
    expect(["reserve/confirmed", "reserve/test/x", "stay/couples", ""].map(isReservePage)).toEqual([false, false, false, false]);
  });

  it("an arm's page is never shown under its own address", async () => {
    for (const cookie of ["", "aracuya_price=test"]) {
      const res = await land("/reserve/test?rooms=1", cookie);
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe("https://aracuya.com/reserve?rooms=1");
    }
  });

  it("with the test off a price cookie changes nothing", async () => {
    vi.stubEnv("PRICE_TEST_GHS", "");
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    expect(served(await land("/reserve", "aracuya_price=test"))).toBeNull();
    expect((await land("/reserve", "aracuya_price=test")).headers.get("Cache-Control")).toBeNull();
    expect(served(await land("/stay/couples", "aracuya_price=test"))).toBe("/reserve");
  });
});

describe("the amount the server charges", () => {
  it("per arm: 1 Room at the visitor's price, in GH₵ on the hold and in USD at Stripe", async () => {
    expect(await charged("aracuya_price=test", 1, { shownGhs: 1600 })).toEqual([1600, 16000]); // shownGhs: the total on their screen
    expect(await charged("aracuya_price=base")).toEqual([1400, 14000]);
    expect(await charged("")).toEqual([1400, 14000]); // not through /stay: not in the test
  });

  it("2 Rooms and the Entire House cost the same in both arms", async () => {
    for (const cookie of ["aracuya_price=test", "aracuya_price=base"]) {
      expect(await charged(cookie, 2)).toEqual([2700, 27000]);
      expect(await charged(cookie, 3)).toEqual([4000, 40000]);
    }
  });

  it("never from the browser: a price in the body or an unknown cookie value changes nothing", async () => {
    const forged = { price: 1, nightlyGhs: 1, totalGhs: 2, arm: "test", priceArm: "test", aracuya_price: "test" };
    expect(await charged("", 1, forged)).toEqual([1400, 14000]);
    expect(await charged("aracuya_price=base", 1, forged)).toEqual([1400, 14000]);
    for (const value of ["1", "650", "TEST", "test%20", "cheap"]) expect(await charged(`aracuya_price=${value}`, 1, forged)).toEqual([1400, 14000]);
    expect(await charged("aracuya_price=test", 1, { ...forged, shownGhs: 1600 })).toEqual([1600, 16000]);
  });

  it("a crawler is charged today's price whatever cookie it sends", async () => {
    expect(await charged("aracuya_price=test", 1, {}, "Mozilla/5.0 (compatible; Googlebot/2.1)")).toEqual([1400, 14000]);
  });

  it("the Mobile Money request on WhatsApp alerts the owner with the visitor's total", async () => {
    for (const [cookie, total] of [["aracuya_price=test", 1600], ["aracuya_price=base", 1400], ["aracuya_price=cheap", 1400]] as const) {
      sendLeadEmail.mockClear();
      await lead.POST(post("/api/booking/lead", cookie, { rooms: 1, checkIn: day(60), checkOut: day(62), eventId: "LEAD-ABC123XYZ", name: "Ama", phone: "+233 24 123 4567", guests: 2, shownGhs: total }));
      expect(sendLeadEmail.mock.calls[0][0].totalGhs).toBe(total);
    }
  });
});

describe("abTagScript with the price test on", () => {
  function run(shown: "base" | "test", search: string, cookie: string) {
    const out = { replaced: "", redirected: "" };
    new Function("location", "document", "history", abTagScript("page", priceTag(shown)))(
      { pathname: "/stay/couples", search, hash: "", replace: (u: string) => (out.redirected = u) },
      { cookie },
      { state: null, replaceState: (_s: unknown, _t: string, u: string) => (out.replaced = u) }
    );
    return out;
  }

  it("the tracker's utm_term names the price the visitor's cookie holds", () => {
    expect(run("test", "?fbclid=abc", "aracuya_ab_couples=page; aracuya_price=test").replaced).toBe("/stay/couples?fbclid=abc&utm_term=ab-couples-page.p800");
    expect(run("base", "", "aracuya_price=base; aracuya_ab_couples=page").replaced).toBe("/stay/couples?utm_term=ab-couples-page.p700");
    expect(run("base", "", "aracuya_ab_couples=page").replaced).toBe("/stay/couples?utm_term=ab-couples-page");
  });

  it("cookies refused on a page shown at the test price: once to ?ab=page, where today's price is shown", () => {
    expect(run("test", "?fbclid=abc", "")).toEqual({ replaced: "", redirected: "/stay/couples?fbclid=abc&ab=page" });
    expect(run("base", "?fbclid=abc&ab=page", "")).toEqual({ replaced: "", redirected: "" });
  });
});
