// A booking entered by hand: one calendar event and one Purchase per booking_ref,
// whatever is repeated or fails. The calendar is the in-memory mock; Meta and Siteboard are a fetch mock.

import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { addDays } from "./availability";
import { markBooked } from "./booked";
import { getFreeRooms, undoBooked } from "./calendar";
import { todayInGhana } from "./pricing";
import { whatsappCardText } from "./whatsapp";
import { POST } from "@/app/api/booked/route";
import { GET as pageGET, POST as pagePOST } from "@/app/booked/route";

const SECRET = "test-secret-0123456789abcdef";
const TOKEN = "page-token-0123456789abcdef";
const fetchMock = vi.fn();
const day = (n: number) => addDays(todayInGhana(), n);
const events = () => (globalThis as unknown as { __aracuyaMemoryEvents: Map<string, { extendedProperties: { private: Record<string, string> } }> }).__aracuyaMemoryEvents;

const body = (over: Record<string, unknown> = {}) => ({
  booking_ref: "ABK-1001",
  guest_name: "Ama Mensah",
  phone: "024 000 0000",
  check_in: day(30),
  check_out: day(32),
  room: 3,
  guests: 4,
  amount: 3800,
  currency: "GHS",
  site_ref: "meta-siteboard-rounds",
  booked_at: new Date().toISOString(),
  ...over,
});
const calls = (host: string) => fetchMock.mock.calls.filter(([url]) => String(url).includes(host));
const purchases = () => calls("graph.facebook.com").map(([, init]) => JSON.parse(init.body));

beforeEach(() => {
  events().clear();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response("{}", { status: 200 }));
  process.env.BOOKING_CALENDAR_MOCK = "1";
  process.env.BOOKED_API_SECRET = SECRET;
  process.env.BOOKED_PAGE_TOKEN = TOKEN;
  process.env.META_PIXEL_ID = "123456";
  process.env.META_CAPI_TOKEN = "tok";
  process.env.HUB_INGEST_TOKEN = "hub";
  delete process.env.META_TEST_EVENT_CODE;
  delete process.env.RESEND_API_KEY;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const api = (json: unknown, auth?: string) =>
  POST(new NextRequest("https://aracuya.com/api/booked", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}) },
    body: typeof json === "string" ? json : JSON.stringify(json),
  }));

describe("POST /api/booked: auth", () => {
  it("is 401 without the secret, with a wrong one, and when no secret is set", async () => {
    expect((await api(body())).status).toBe(401);
    expect((await api(body(), "Bearer wrong")).status).toBe(401);
    delete process.env.BOOKED_API_SECRET;
    expect((await api(body(), `Bearer ${SECRET}`)).status).toBe(401);
    expect(events().size).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("books with the secret, and refuses a body that is not JSON", async () => {
    expect((await api("not json", `Bearer ${SECRET}`)).status).toBe(400);
    const res = await api(body(), `Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: "booked", booking_ref: "ABK-1001", meta: "sent", repeat: false });
  });
});

describe("markBooked: validation", () => {
  it.each([
    ["booking_ref", { booking_ref: "a b" }],
    ["guest_name", { guest_name: "" }],
    ["phone", { phone: "12" }],
    ["check_in", { check_in: day(-15), check_out: day(-13) }],
    ["check_out", { check_in: day(-3), check_out: day(-3) }],
    ["check_out", { check_out: day(30) }],
    ["check_out", { check_out: "2027-02-30" }],
    ["room", { room: 4 }],
    ["guests", { guests: 0 }],
    ["amount", { amount: "3800" }],
    ["amount", { amount: -5 }],
    ["currency", { currency: "cedis" }],
    ["site_ref", { site_ref: 7 }],
    ["booked_at", { booked_at: "yesterday" }],
    ["booked_at", { booked_at: new Date(Date.now() + 86_400_000).toISOString() }],
    ["paid_by", { paid_by: "card" }],
    ["test", { test: "yes" }],
  ])("refuses a bad %s", async (field, over) => {
    const res = await markBooked(body(over));
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: "invalid", field });
    expect(events().size).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("markBooked", () => {
  it("closes the nights, sends one Purchase with the real amount and tells Siteboard", async () => {
    const res = await markBooked(body({ paid_by: "momo" }));
    expect(res).toMatchObject({ status: 200, body: { ok: true, room_label: "Entire House", amount: 3800, currency: "GHS", meta: "sent" } });

    const free = await getFreeRooms(day(29), day(33));
    expect([free[day(29)], free[day(30)], free[day(31)], free[day(32)]]).toEqual([3, 0, 0, 3]);
    expect(events().size).toBe(1);
    expect([...events().values()][0].extendedProperties.private).toMatchObject({
      bookingId: "ABK-1001", status: "confirmed", provider: "manual", guestPhone: "+233240000000", paid: "GH₵3,800 by Mobile Money", meta: "sent", totalGhs: "3800",
    });

    expect(purchases()).toHaveLength(1);
    const event = purchases()[0].data[0];
    expect(event).toMatchObject({
      event_name: "Purchase",
      event_id: "ABK-1001",
      action_source: "chat",
      custom_data: { value: 3800, currency: "GHS", order_id: "ABK-1001", utm_source: "meta", utm_campaign: "siteboard-rounds" },
    });
    expect(event.user_data.ph).toEqual([createHash("sha256").update("233240000000").digest("hex")]);
    expect(JSON.stringify(event)).not.toContain("240000000\"");
    expect(purchases()[0].test_event_code).toBeUndefined();

    expect(calls("hub.clntacq.com")).toHaveLength(1);
    const alert = JSON.parse(calls("hub.clntacq.com")[0][1].body);
    expect(alert).toMatchObject({ external_id: "ABK-1001", name: "Ama Mensah" });
    expect(alert.message).not.toContain("NOT told");
  });

  it("sends a failed Purchase once more with the same event_id", async () => {
    let tries = 0;
    fetchMock.mockImplementation(async (url) =>
      String(url).includes("graph.facebook.com") && ++tries === 1 ? new Response("bad", { status: 400 }) : new Response("{}", { status: 200 })
    );
    expect(await markBooked(body())).toMatchObject({ status: 200, body: { ok: true, meta: "sent" } });
    expect(purchases().map((p) => p.data[0].event_id)).toEqual(["ABK-1001", "ABK-1001"]);
    expect(JSON.parse(calls("hub.clntacq.com")[0][1].body).message).not.toContain("NOT told");
  });

  it("says so in the Siteboard alert when Facebook was not told: Meta down twice, or Meta not set up", async () => {
    fetchMock.mockImplementation(async (url) => new Response("{}", { status: String(url).includes("graph.facebook.com") ? 400 : 200 }));
    expect(await markBooked(body())).toMatchObject({ status: 200, body: { ok: true, meta: "failed" } });
    expect(purchases()).toHaveLength(2);
    expect(calls("hub.clntacq.com")).toHaveLength(1);
    expect(JSON.parse(calls("hub.clntacq.com")[0][1].body).message).toMatch(/^ACTION NEEDED: Facebook was not told\. Booked:[^]*Meta refused the Purchase twice/);

    delete process.env.META_PIXEL_ID;
    expect(await markBooked(body({ booking_ref: "ABK-1003", check_in: day(50), check_out: day(51) }))).toMatchObject({ status: 200, body: { meta: "skipped" } });
    expect(JSON.parse(calls("hub.clntacq.com")[1][1].body).message).toMatch(/^ACTION NEEDED: Facebook was not told[^]*not set up/);
    expect(events().size).toBe(2);
  });

  it("takes a check-in up to 14 days back: the nights close, the Purchase carries now", async () => {
    const past = { check_in: day(-14), check_out: day(-12), booked_at: undefined };
    expect(await markBooked(body(past))).toMatchObject({ status: 200, body: { ok: true, check_in: day(-14), meta: "sent", repeat: false } });
    expect(purchases()).toHaveLength(1);
    expect(Math.abs(purchases()[0].data[0].event_time - Date.now() / 1000)).toBeLessThan(60);
    // A past night is taken like any other (one party a night).
    expect(await markBooked(body({ ...past, booking_ref: "ABK-1002", room: 1, check_in: day(-13), check_out: day(-11) }))).toMatchObject({ status: 409, body: { code: "dates_taken" } });
    expect(purchases()).toHaveLength(1);
    expect((await markBooked(body({ check_in: day(-15), check_out: day(-13) }))).body.error).toBe("Check-in can't be more than 14 days ago");
  });

  it("is 409 when a night is taken, by the calendar or by an earlier booking", async () => {
    expect(await markBooked(body({ check_in: day(4), check_out: day(5) }))).toMatchObject({ status: 409, body: { code: "dates_taken" } });
    await markBooked(body());
    // One room on a night another party has: still taken (one party a night).
    expect(await markBooked(body({ booking_ref: "ABK-1002", room: 1, check_in: day(31), check_out: day(33) }))).toMatchObject({ status: 409, body: { code: "dates_taken" } });
    expect(events().size).toBe(1);
    expect(purchases()).toHaveLength(1);
  });

  it("gives a repeat the first result: one event, one Purchase, one alert", async () => {
    const first = await markBooked(body());
    const again = await markBooked(body({ amount: 1, check_in: day(40), check_out: day(41) }));
    expect(again.body).toEqual({ ...first.body, repeat: true });
    expect(events().size).toBe(1);
    expect(purchases()).toHaveLength(1);
    expect(calls("hub.clntacq.com")).toHaveLength(1);
  });

  it("makes one booking from two taps at the same moment", async () => {
    const [a, b] = await Promise.all([markBooked(body()), markBooked(body())]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.repeat, b.body.repeat].sort()).toEqual([false, true]);
    expect(events().size).toBe(1);
    expect(purchases()).toHaveLength(1);
  });

  it("keeps the booking when Meta fails, and a repeat sends the Purchase again", async () => {
    fetchMock.mockImplementation(async (url) => {
      if (String(url).includes("graph.facebook.com")) throw new Error("meta down");
      return new Response("{}", { status: 200 });
    });
    expect(await markBooked(body())).toMatchObject({ status: 200, body: { ok: true, meta: "failed" } });
    expect(events().size).toBe(1);

    fetchMock.mockImplementation(async () => new Response("{}", { status: 200 }));
    expect(await markBooked(body())).toMatchObject({ status: 200, body: { repeat: true, meta: "sent" } });
    expect(await markBooked(body())).toMatchObject({ status: 200, body: { repeat: true, meta: "sent" } });
    expect(events().size).toBe(1);
    expect(purchases()).toHaveLength(3); // two failed tries, and the repeat's one that got through
  });

  it("keeps the booking when Siteboard and Meta both reject it", async () => {
    fetchMock.mockImplementation(async () => new Response("no", { status: 500 }));
    expect(await markBooked(body())).toMatchObject({ status: 200, body: { ok: true, meta: "failed" } });
    expect(events().size).toBe(1);
  });

  it("with test: true writes nothing and only sends a Meta test event", async () => {
    expect(await markBooked(body({ test: true, currency: "USD" }))).toMatchObject({ status: 200, body: { ok: true, test: true, meta: "skipped" } });
    expect(fetchMock).not.toHaveBeenCalled();

    process.env.META_TEST_EVENT_CODE = "TEST123";
    expect(await markBooked(body({ test: true }))).toMatchObject({ status: 200, body: { test: true, meta: "sent" } });
    expect(purchases()).toHaveLength(1);
    expect(purchases()[0].test_event_code).toBe("TEST123");
    expect(calls("hub.clntacq.com")).toHaveLength(0);
    expect(events().size).toBe(0);
    expect(await markBooked(body({ test: true, check_in: day(4), check_out: day(5) }))).toMatchObject({ status: 409 });
  });

  it("undo frees the dates within the time, and not after it", async () => {
    await markBooked(body());
    expect(await undoBooked("ABK-1001", 0)).toBe(false);
    expect(await undoBooked("nobody", 10)).toBe(false);
    expect(await undoBooked("ABK-1001", 10)).toBe(true);
    expect((await getFreeRooms(day(30), day(31)))[day(30)]).toBe(3);
  });
});

describe("/booked, the manager's page", () => {
  const page = (init: { url?: string; cookie?: string; json?: unknown } = {}) =>
    new NextRequest(init.url ?? "https://aracuya.com/booked", {
      method: init.json ? "POST" : "GET",
      headers: { host: "aracuya.com", ...(init.cookie ? { cookie: `aracuya_booked=${init.cookie}` } : {}) },
      body: init.json ? JSON.stringify(init.json) : undefined,
    });

  it("shows nothing without the private link", async () => {
    for (const req of [page(), page({ cookie: "wrong" }), page({ url: "https://aracuya.com/booked?k=wrong" })]) {
      const res = await pageGET(req);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("Not found");
      expect(res.headers.get("x-robots-tag")).toContain("noindex");
    }
    expect((await pagePOST(page({ json: body() }))).status).toBe(404);
    expect(events().size).toBe(0);
  });

  it("the link sets an httpOnly cookie and leaves the token out of the address", async () => {
    const res = await pageGET(page({ url: `https://aracuya.com/booked?k=${TOKEN}` }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://aracuya.com/booked");
    expect(res.headers.get("set-cookie")).toMatch(/aracuya_booked=.*HttpOnly/i);
    expect(res.headers.get("set-cookie")).toMatch(/Secure/i);
  });

  it("with the cookie: the form with the booked nights, noindex", async () => {
    const res = await pageGET(page({ cookie: TOKEN }));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("Mark as booked");
    expect(html).toContain(`"${day(4)}"`);
    expect(html).toContain('content="noindex, nofollow"');
    expect(html).not.toContain(TOKEN);
  });

  it("price test: a pasted message's Ref line puts the price the guest saw on the booking, the alert and the Purchase", async () => {
    const res = await pagePOST(page({
      cookie: TOKEN,
      json: { booking_ref: "MB-BBBBBBBBBBBB", guest_name: "Esi", phone: "0240000000", check_in: day(40), check_out: day(42), room: 1, amount: 1600, paid_by: "momo",
        message: "Hello, I'd like to book 1 Room at Aracuya from Aug 10, 2027 to Aug 12, 2027. ($67/night)\nRef: meta-abtest.p800" },
    }));
    expect(await res.json()).toMatchObject({ ok: true, room_label: "1 Room", amount: 1600 });
    expect(purchases()[0].data[0].custom_data).toMatchObject({ value: 1600, currency: "GHS", utm_source: "meta", utm_campaign: "abtest", utm_term: "whatsapp.p800" });
    const [event] = [...events().values()] as unknown as { description: string; extendedProperties: { private: Record<string, string> } }[];
    expect(event.extendedProperties.private).toMatchObject({ utm_term: "whatsapp.p800", utm_campaign: "abtest", siteRef: "meta-abtest.p800", totalGhs: "1600" });
    expect(event.description).toContain("Price test: whatsapp.p800");
    expect(JSON.stringify(fetchMock.mock.calls)).toContain("Price test: whatsapp.p800"); // the owner alert
  });

  it("price test: the page's own script reads the Ref lines the site writes, also a campaign name with spaces", async () => {
    const html = await (await pageGET(page({ cookie: TOKEN }))).text();
    const inPage = new Function(`return ${/var m = (\/.+\/im)\.exec\(/.exec(html)![1]}`)() as RegExp;
    const seen = (message: string) => inPage.exec(message)?.[1];
    expect(seen("Hello, I'd like to book 1 Room. ($66/night)\nRef: meta-Couples Jan.p800")).toBe("800");
    expect(seen("Hello\r\nRef: meta-Couples Jan.p700  \r\nThanks")).toBe("700");
    expect(seen("Hello\nRef: p800")).toBe("800");
    expect(seen("Hello\nref: meta-abtest.p800")).toBe("800");
    expect(seen("Hello\nRef: 101800")).toBe("800");
    expect(seen("Hello\nRef: 0001200")).toBe("1200");
    for (const none of ["Hello\nRef: 101", "Hello\nRef: 10180", "Hello\nRef: meta-Couples Jan", "Hello\nRef: meta-shop800", "Hello\nRef: meta-jan.p80000", "p800", "Hello (GH₵800/night)"]) expect(seen(none)).toBeUndefined();
  });

  it("a Ref code gives the booking and the Purchase what the old text gave", async () => {
    const book = async (n: number, line: string) => {
      const res = await pagePOST(page({
        cookie: TOKEN,
        json: { booking_ref: `MB-EEEEEEEEEE${n}`, guest_name: "Esi", phone: "0240000000", check_in: day(n), check_out: day(n + 1), room: 1, amount: 800, paid_by: "momo", message: `Hello\nRef: ${line}` },
      }));
      expect(await res.json()).toMatchObject({ ok: true });
      const { utm_source, utm_campaign, utm_term } = purchases().at(-1).data[0].custom_data;
      return { utm_source, utm_campaign, utm_term };
    };
    const ad = { utm_source: "meta", utm_campaign: "siteboard-rounds" };
    expect(await book(60, "101")).toEqual(ad);
    expect(await book(61, "meta-siteboard-rounds")).toEqual(ad);
    expect(await book(62, "101800")).toEqual({ ...ad, utm_term: "whatsapp.p800" });
    expect(await book(63, "meta-siteboard-rounds.p800")).toEqual({ ...ad, utm_term: "whatsapp.p800" });
    expect(await book(64, "000700")).toEqual({ utm_term: "whatsapp.p700" });
    expect(await book(65, "p700")).toEqual({ utm_term: "whatsapp.p700" });
    const api101 = await markBooked(body({ booking_ref: "ABK-1101", site_ref: "101", check_in: day(66), check_out: day(67) }));
    expect(api101.status).toBe(200);
    expect(purchases().at(-1).data[0].custom_data).toMatchObject(ad);
  });

  it("price test: a spaced or very long campaign name keeps the price on the saved booking", async () => {
    const book = async (ref: string, n: number, campaign: string) => {
      const res = await pagePOST(page({
        cookie: TOKEN,
        json: { booking_ref: ref, guest_name: "Esi", phone: "0240000000", check_in: day(50 + n), check_out: day(51 + n), room: 1, amount: 800, paid_by: "momo", message: `Hello\nRef: meta-${campaign}.p800` },
      }));
      expect(await res.json()).toMatchObject({ ok: true });
      return purchases().at(-1).data[0].custom_data;
    };
    expect(await book("MB-CCCCCCCCCCCC", 0, "Couples Jan")).toMatchObject({ utm_campaign: "Couples Jan", utm_term: "whatsapp.p800" });
    const long = await book("MB-DDDDDDDDDDDD", 2, "x".repeat(150));
    expect(long).toMatchObject({ utm_term: "whatsapp.p800", utm_campaign: "x".repeat(90) }); // "meta-" + 90 + ".p800" = 100
  });

  it("price test: the page knows the test price only while the test is on", async () => {
    expect(await (await pageGET(page({ cookie: TOKEN }))).text()).not.toContain('"test":');
    vi.stubEnv("PRICE_TEST_GHS", "800");
    expect(await (await pageGET(page({ cookie: TOKEN }))).text()).toContain('"test":800');
    vi.stubEnv("PRICE_TEST_GHS", "");
  });

  it("books through the same code, reads the Ref line, and undoes", async () => {
    const res = await pagePOST(page({
      cookie: TOKEN,
      json: { booking_ref: "MB-AAAAAAAAAAAA", guest_name: "Kofi", phone: "0240000000", check_in: day(30), check_out: day(31), room: 2, amount: 1350, paid_by: "cash",
        message: "Hello Aracuya, I'd like to book.\nName: Kofi\nTotal: GH₵1,350\nRef: meta-xmas" },
    }));
    expect(await res.json()).toMatchObject({ ok: true, room_label: "2 Rooms", currency: "GHS", meta: "sent" });
    expect(purchases()[0].data[0].custom_data).toMatchObject({ value: 1350, currency: "GHS", utm_source: "meta", utm_campaign: "xmas" });

    const undo = await pagePOST(page({ cookie: TOKEN, json: { action: "undo", booking_ref: "MB-AAAAAAAAAAAA" } }));
    expect(await undo.json()).toEqual({ ok: true });
    expect(events().size).toBe(0);
    expect((await pagePOST(page({ cookie: TOKEN, json: { action: "undo", booking_ref: "MB-AAAAAAAAAAAA" } }))).status).toBe(409);
  });

  it("reads the Ref line of the booking card's message, and no ad from its open lines", async () => {
    const book = (ref: string, n: number, message: string) =>
      pagePOST(page({ cookie: TOKEN, json: { booking_ref: ref, guest_name: "Kofi", phone: "0240000000", check_in: day(n), check_out: day(n + 1), room: 1, amount: 700, paid_by: "cash", message } }));
    await book("MB-BBBBBBBBBBBB", 30, whatsappCardText("1 Room", "GH₵700", "", "meta-xmas").replace("My dates: ", "My dates: 8 to 9 Jan").replace("Guests: ", "Guests: 2"));
    await book("MB-CCCCCCCCCCCC", 32, whatsappCardText("1 Room", "GH₵700", "", "meta-xmas"));
    await book("MB-DDDDDDDDDDDD", 34, whatsappCardText("1 Room", "GH₵700", "", ""));
    const [filled, untouched, noAd] = purchases().map((p) => p.data[0].custom_data);
    expect(filled).toMatchObject({ utm_source: "meta", utm_campaign: "xmas" });
    expect(untouched).toMatchObject({ utm_source: "meta", utm_campaign: "xmas" });
    expect(noAd.value).toBe(700);
    expect(noAd).not.toHaveProperty("utm_source");
  });
});
