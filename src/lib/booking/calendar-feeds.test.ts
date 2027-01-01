// The OTA feeds when they are broken, slow or cached. Google Calendar and fetch are answered here.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const events = new Map<string, object>();
const google = {
  list: vi.fn(async () => ({ data: { items: [...events.values()] } })),
  get: vi.fn(async ({ eventId }: { eventId: string }) => {
    if (!events.has(eventId)) throw Object.assign(new Error("not found"), { code: 404 });
    return { data: events.get(eventId) };
  }),
  insert: vi.fn(async ({ requestBody }: { requestBody: { id?: string } }) => {
    const event = { id: "hold1", ...requestBody, created: new Date().toISOString() };
    events.set(event.id, event);
    return { data: event };
  }),
  delete: vi.fn(async ({ eventId }: { eventId: string }) => void events.delete(eventId)),
};
vi.mock("googleapis", () => ({ google: { auth: { JWT: class {} }, calendar: () => ({ events: google }) } }));

/** Next's data cache as far as it matters here: what a read returned is kept, a failed read is not. */
let copies: Map<string, unknown>;
vi.mock("next/cache", () => ({
  unstable_cache: (read: () => Promise<unknown>, keys: string[], options: { revalidate: number }) => async () => {
    expect(options.revalidate).toBe(300);
    const key = keys.join();
    expect(key).not.toContain("token");
    if (!copies.has(key)) copies.set(key, await read());
    return copies.get(key);
  },
}));

const { createBooked, createHold, listBlocks, SoldOutError } = await import("./calendar");
const { GET } = await import("@/app/api/availability/route");

const SOLD = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20270310\r\nDTEND;VALUE=DATE:20270312\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
const EMPTY = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n";
const HTML = "<html><body>Are you a robot?</body></html>";
const CUT_OFF = SOLD.slice(0, SOLD.indexOf("DTEND"));

const FEED = "https://ota.example/export.ics?token=made-up-token";
const ok = (body: string) => async () => new Response(body);
const status = (code: number) => async () => new Response("no", { status: code });
const down = async () => { throw new TypeError("fetch failed"); };
const hangs = (signal: AbortSignal) =>
  new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
const bodyHangs = async (signal: AbortSignal) =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode("BEGIN:VCALENDAR"));
        signal.addEventListener("abort", () => c.error(signal.reason));
      },
    })
  );

/** What the feed answers, in order (the last one repeats). */
let answers: ((signal: AbortSignal) => Promise<Response>)[];
/** The address of every read that reached a feed. */
let reads: string[];

beforeEach(() => {
  events.clear();
  vi.clearAllMocks();
  copies = new Map();
  reads = [];
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_EMAIL", "sa@example.com");
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY", "key");
  vi.stubEnv("GOOGLE_BOOKING_CALENDAR_ID", "cal");
  vi.stubEnv("BOOKING_CALENDAR_MOCK", "");
  vi.stubEnv("BLOCKING_ICAL_URLS", FEED);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(init.cache).toBe("no-store");
    reads.push(url);
    return (answers.length > 1 ? answers.shift()! : answers[0])(init.signal!);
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
    expect(await show()).toEqual(SOLD_BLOCK);
    expect(reads).toHaveLength(1);
    copies.clear();
    answers = [ok(EMPTY)];
    expect(await show()).toEqual([]);
  });

  it.each([["an HTML page with status 200", HTML], ["a cut-off file", CUT_OFF], ["an empty body", ""]])(
    "%s never frees a night: the calendar fails, naming only the host",
    async (_, body) => {
      answers = [ok(body)];
      const err = await show().catch((e) => e);
      expect(err.message).toBe("iCal fetch failed for ota.example: not a complete calendar");
      expect(reads).toHaveLength(2);
      expect(copies.size).toBe(0);

      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const res = await GET(new NextRequest("https://aracuya.com/api/availability?start=2027-03-10&end=2027-03-11"));
      expect(res.status).toBe(502);
      expect(await res.json()).not.toHaveProperty("nights");
      expect(JSON.stringify(log.mock.calls.flat().map(String))).not.toContain("token");
    }
  );

  it("a bad answer is never kept: the retry's good one is, and the next read gets it", async () => {
    answers = [ok(HTML), ok(SOLD)];
    expect(await show()).toEqual(SOLD_BLOCK);
    expect(await show()).toEqual(SOLD_BLOCK);
    expect(reads).toHaveLength(2);
  });

  it.each([["5xx", status(503)], ["a network error", down]])("%s gets one more try", async (_, bad) => {
    answers = [bad, ok(SOLD)];
    expect(await show()).toEqual(SOLD_BLOCK);
    answers = [bad];
    copies.clear();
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
      const signals: AbortSignal[] = [];
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const c = new AbortController();
        setTimeout(() => c.abort(new DOMException("too slow", "TimeoutError")), ms);
        signals.push(c.signal);
        return c.signal;
      });
      vi.stubEnv("BLOCKING_ICAL_URLS", `${FEED},https://other.example/b.ics`);
      answers = [slow];
      let failed: Error | undefined;
      show().catch((e) => (failed = e));
      await vi.advanceTimersByTimeAsync(3_400);
      expect(reads).toEqual([FEED, "https://other.example/b.ics"]);
      await vi.advanceTimersByTimeAsync(3_500);
      expect(reads).toHaveLength(4);
      expect(failed).toBeUndefined();
      await vi.advanceTimersByTimeAsync(200);
      expect(failed?.message).toMatch(/: timed out$/);
      expect(signals.every((s) => s.aborted)).toBe(true); // no read is left running
    }
  );
});

describe("starting a booking", () => {
  it("a night sold after the cached copy is refused and its hold is deleted", async () => {
    answers = [ok(EMPTY), ok(SOLD)];
    expect(await show()).toEqual([]);
    await expect(reserve()).rejects.toBeInstanceOf(SoldOutError);
    expect(await show()).toEqual([]); // the calendar still has its copy
    expect(reads).toHaveLength(2);
    expect(google.insert).toHaveBeenCalledTimes(1);
    expect(events.size).toBe(0);
  });

  it("a feed that stays broken: no hold is left behind, whatever the cached copy says", async () => {
    answers = [ok(EMPTY), ok(HTML)];
    await show();
    await expect(reserve()).rejects.toThrow("not a complete calendar");
    expect(reads).toHaveLength(3);
    expect(events.size).toBe(0);
  });

  it("free on every feed: the hold stays", async () => {
    answers = [ok(EMPTY)];
    expect(await reserve()).toBe("hold1");
    expect(reads).toHaveLength(1);
    expect(events.size).toBe(1);
  });
});

describe("entering a booking by hand", () => {
  const PROPS = {
    source: "aracuya-site", bookingId: "ABK-1", rooms: "1", roomsLabel: "1 Room", status: "confirmed", provider: "manual",
    checkIn: "2027-03-10", checkOut: "2027-03-12", guestName: "Test Guest", paid: "GH₵700",
  };
  const enter = (over = {}) => createBooked({ ...PROPS, ...over }, "by hand");

  it("free on every feed: both checks ask the feed, whatever the copy says, and the booking stays", async () => {
    answers = [ok(SOLD), ok(EMPTY)];
    expect(await show()).toEqual(SOLD_BLOCK);
    expect(await enter()).toEqual({ created: true, props: PROPS });
    expect(reads).toHaveLength(3);
    expect(events.size).toBe(1);
  });

  it("a night sold after the cached copy is refused before anything is inserted", async () => {
    answers = [ok(EMPTY), ok(SOLD)];
    expect(await show()).toEqual([]);
    await expect(enter()).rejects.toBeInstanceOf(SoldOutError);
    expect(google.insert).not.toHaveBeenCalled();
    expect(await show()).toEqual([]); // the calendar still has its copy
    expect(reads).toHaveLength(2);
  });

  it("a night sold between the two checks is refused and the event is deleted", async () => {
    answers = [ok(EMPTY), ok(SOLD)];
    await expect(enter()).rejects.toBeInstanceOf(SoldOutError);
    expect(google.insert).toHaveBeenCalledTimes(1);
    expect(google.delete).toHaveBeenCalledTimes(1);
    expect(events.size).toBe(0);
  });

  it.each([["first", 0, [ok(HTML)]], ["race", 1, [ok(EMPTY), ok(HTML)]]])(
    "a feed that can't be read at the %s check: the entry fails and nothing stays",
    async (_, inserts, bad) => {
      answers = [ok(EMPTY), ...bad];
      await show();
      await expect(enter()).rejects.toThrow("iCal fetch failed for ota.example: not a complete calendar");
      expect(google.insert).toHaveBeenCalledTimes(inserts);
      expect(events.size).toBe(0);
    }
  );

  it("the same ref again returns the first booking without reading a feed", async () => {
    answers = [ok(EMPTY), ok(EMPTY), ok(SOLD)];
    await enter();
    expect(await enter({ guestName: "Someone Else" })).toEqual({ created: false, props: PROPS });
    expect(reads).toHaveLength(2);
    expect(events.size).toBe(1);
  });
});
