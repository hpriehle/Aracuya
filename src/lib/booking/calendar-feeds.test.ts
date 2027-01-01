// The OTA feeds when they are broken, slow or cached. Google Calendar and fetch are answered here.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const events = new Map<string, object>();
const google = {
  list: vi.fn(async () => ({ data: { items: [...events.values()] } })),
  insert: vi.fn(async ({ requestBody }: { requestBody: object }) => {
    const event = { ...requestBody, id: "hold1", created: new Date().toISOString() };
    events.set("hold1", event);
    return { data: event };
  }),
  delete: vi.fn(async ({ eventId }: { eventId: string }) => void events.delete(eventId)),
};
vi.mock("googleapis", () => ({ google: { auth: { JWT: class {} }, calendar: () => ({ events: google }) } }));

const { createHold, listBlocks, SoldOutError } = await import("./calendar");
const { GET } = await import("@/app/api/availability/route");

const SOLD = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20270310\r\nDTEND;VALUE=DATE:20270312\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
const EMPTY = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n";
const HTML = "<html><body>Are you a robot?</body></html>";
const CUT_OFF = SOLD.slice(0, SOLD.indexOf("DTEND"));

const FEED = "https://ota.example/export.ics?token=made-up-token";
const ok = (body: string) => async () => new Response(body);
const status = (code: number) => async () => new Response("no", { status: code });
const down = async () => { throw new TypeError("fetch failed"); };
const hangs = () => new Promise<Response>(() => {});
const bodyHangs = async () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode("BEGIN:VCALENDAR")) }));

/** What the feed itself answers, in order (the last one repeats), and the copy Next has cached. */
let answers: (() => Promise<Response>)[];
let cached: string | null;
/** "cached" or "fresh" for each read, in order. */
let reads: string[];
let urls: string[];

beforeEach(() => {
  events.clear();
  vi.clearAllMocks();
  cached = null;
  reads = [];
  urls = [];
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_EMAIL", "sa@example.com");
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY", "key");
  vi.stubEnv("GOOGLE_BOOKING_CALENDAR_ID", "cal");
  vi.stubEnv("BOOKING_CALENDAR_MOCK", "");
  vi.stubEnv("BLOCKING_ICAL_URLS", FEED);
  // Like Next: a 200 is kept whatever it says, no-store neither reads nor writes the copy.
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    urls.push(url);
    const fresh = init.cache === "no-store";
    reads.push(fresh ? "fresh" : "cached");
    if (!fresh) expect(init.next?.revalidate).toBe(300);
    if (!fresh && cached !== null) return new Response(cached);
    const res = await (answers.length > 1 ? answers.shift()! : answers[0])();
    if (!fresh && res.status === 200) void res.clone().text().then((t) => (cached = t));
    return res;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const show = () => listBlocks("2027-03-10", "2027-03-12");
const SOLD_BLOCK = [{ startNight: "2027-03-10", endNight: "2027-03-12", rooms: 3 }];
const reserve = () =>
  createHold(
    {
      bookingId: "ARC-1", rooms: 1, roomsLabel: "1 Room", checkIn: "2027-03-10", checkOut: "2027-03-12",
      guestName: "Test Guest", guestEmail: "", guestPhone: "+233241234567", guests: 2, totalGhs: 700, provider: "paystack",
    },
    30,
    false
  );

describe("showing the calendar", () => {
  it("a healthy feed is read once, through the 5-minute cache; no events means no blocks", async () => {
    answers = [ok(SOLD)];
    expect(await show()).toEqual(SOLD_BLOCK);
    cached = EMPTY;
    expect(await show()).toEqual([]);
    expect(reads).toEqual(["cached", "cached"]);
  });

  it.each([["an HTML page with status 200", HTML], ["a cut-off file", CUT_OFF], ["an empty body", ""]])(
    "%s never frees a night: the calendar fails, naming only the host",
    async (_, body) => {
      answers = [ok(body)];
      const err = await show().catch((e) => e);
      expect(err.message).toBe("iCal fetch failed for ota.example: not a complete calendar");
      expect(reads).toEqual(["cached", "fresh"]);

      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const res = await GET(new NextRequest("https://aracuya.com/api/availability?start=2027-03-10&end=2027-03-11"));
      expect(res.status).toBe(502);
      expect(await res.json()).not.toHaveProperty("nights");
      expect(JSON.stringify(log.mock.calls.flat().map(String))).not.toContain("token");
    }
  );

  it("a bad copy in the cache is never used: this read and the next ones ask the feed itself", async () => {
    answers = [ok(HTML), ok(SOLD)];
    expect(await show()).toEqual(SOLD_BLOCK);
    expect(cached).toBe(HTML);
    expect(await show()).toEqual(SOLD_BLOCK);
    expect(reads).toEqual(["cached", "fresh", "cached", "fresh"]);
  });

  it.each([["5xx", status(503)], ["a network error", down]])("%s gets one more try", async (_, bad) => {
    answers = [bad, ok(SOLD)];
    expect(await show()).toEqual(SOLD_BLOCK);
    answers = [bad];
    cached = null;
    await expect(show()).rejects.toThrow("iCal fetch failed for ota.example: ");
    expect(reads).toHaveLength(4);
  });

  it("a 404 fails at once, as before", async () => {
    answers = [status(404)];
    await expect(show()).rejects.toThrow("iCal fetch failed for ota.example: 404");
    expect(reads).toHaveLength(1);
  });

  it.each([["no answer", hangs], ["a body that never ends", bodyHangs]])(
    "%s: a second try after 3.5 s, over at 7 s, feeds side by side",
    async (_, slow) => {
      vi.useFakeTimers();
      vi.stubEnv("BLOCKING_ICAL_URLS", `${FEED},https://other.example/b.ics`);
      answers = [slow];
      let failed: Error | undefined;
      show().catch((e) => (failed = e));
      await vi.advanceTimersByTimeAsync(3_400);
      expect(new Set(urls).size).toBe(2);
      expect(reads).toEqual(["cached", "cached"]);
      await vi.advanceTimersByTimeAsync(3_500);
      expect(reads).toHaveLength(4);
      expect(failed).toBeUndefined();
      await vi.advanceTimersByTimeAsync(200);
      expect(failed?.message).toMatch(/: timed out$/);
    }
  );
});

describe("starting a booking", () => {
  it("a night sold after the cached copy is refused and its hold is deleted", async () => {
    cached = EMPTY;
    answers = [ok(SOLD)];
    expect(await show()).toEqual([]);
    await expect(reserve()).rejects.toBeInstanceOf(SoldOutError);
    expect(reads).toEqual(["cached", "fresh"]);
    expect(google.insert).toHaveBeenCalledTimes(1);
    expect(events.size).toBe(0);
  });

  it("a feed that stays broken: no hold is left behind", async () => {
    cached = EMPTY;
    answers = [ok(HTML)];
    await expect(reserve()).rejects.toThrow("not a complete calendar");
    expect(reads).toEqual(["fresh", "fresh"]);
    expect(events.size).toBe(0);
  });

  it("free on every feed: the hold stays", async () => {
    answers = [ok(EMPTY)];
    expect(await reserve()).toBe("hold1");
    expect(reads).toEqual(["fresh"]);
    expect(events.size).toBe(1);
  });
});
