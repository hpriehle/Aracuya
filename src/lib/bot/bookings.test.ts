import { afterEach, expect, it, vi } from "vitest";
import { createHold, getEvent, openBotHolds } from "@/lib/booking/calendar";
import { botCancel, botHold } from "./bookings";

// The cached copy of every feed: nothing booked.
vi.mock("next/cache", () => ({ unstable_cache: () => async () => [] }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("new dates just sold on a feed, after the cached copy: refused, and the guest keeps the hold they had", async () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const ics = (...lines: string[]) => ["BEGIN:VCALENDAR", ...lines, "END:VCALENDAR"].join("\r\n");
  const night = (n: number) => day(n).replaceAll("-", "");
  const sold = ics("BEGIN:VEVENT", `DTSTART;VALUE=DATE:${night(90)}`, `DTEND;VALUE=DATE:${night(92)}`, "END:VEVENT");
  vi.stubEnv("BOOKING_CALENDAR_MOCK", "1");
  vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_test_mock");
  vi.stubEnv("BLOCKING_ICAL_URLS", "https://ota.example/a.ics");
  let feed = ics();
  vi.stubGlobal("fetch", async (url: string) =>
    url.includes("ota.example") ? new Response(feed) : Response.json({ rates: { GHS: 10 } })
  );
  const phone = "+233241234567";
  const old = await createHold(
    {
      bookingId: "ARC-0LD", rooms: 1, roomsLabel: "1 Room", checkIn: day(60), checkOut: day(62), guestName: "Ama Mensah",
      guestEmail: "", guestPhone: phone, guests: 2, totalGhs: 700, provider: "paystack", meta: { botPhone: phone },
    },
    30,
    true
  );
  feed = sold;

  await expect(
    botHold(
      { idempotency_key: "wamid.key-1==", rooms: 1, checkIn: day(90), checkOut: day(92), name: "Ama Mensah", phone, guests: 2, method: "momo" },
      "https://aracuya.com"
    )
  ).rejects.toMatchObject({ code: "sold_out" });
  expect((await getEvent(old))?.extendedProperties?.private?.status).toBe("hold");
});

/** A momo hold of the bot on the in-memory calendar; `paystack` answers Paystack's calls. */
function momo(n: number, paystack: (path: string, init?: RequestInit) => Promise<Response>) {
  vi.stubEnv("BOOKING_CALENDAR_MOCK", "1");
  vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_test_mock");
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    url.includes("api.paystack.co") ? paystack(new URL(url).pathname, init) : Response.json({ rates: { GHS: 10 } })
  );
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  return botHold(
    { idempotency_key: `wamid.momo-${n}==`, rooms: 1, checkIn: day(n), checkOut: day(n + 1), name: "Ama Mensah", phone: `+2332412300${n}`, guests: 2, method: "momo" },
    "https://aracuya.com"
  );
}
const holdsOf = (n: number) => openBotHolds(`+2332412300${n}`);

it("cancel while a Mobile Money payment waits for the PIN: an error to try again, the hold stays; abandoned: released", async () => {
  let status = "ongoing";
  const { bookingId } = await momo(70, async (path) =>
    Response.json({ status: true, data: path.endsWith("/initialize") ? { authorization_url: "https://checkout.paystack.com/x" } : { status } })
  );
  await expect(botCancel(bookingId)).rejects.toThrow("still going through");
  expect(await holdsOf(70)).toHaveLength(1);

  status = "abandoned";
  expect(await botCancel(bookingId)).toEqual({ bookingId, status: "released" });
  expect(await holdsOf(70)).toHaveLength(0);
});

it("a payment page that never comes: given up after the time limit, and the hold is released", async () => {
  const limit = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort(new DOMException("timed out", "TimeoutError")));
  let asked = 0;
  await expect(
    momo(72, (_path, init) => {
      asked++;
      return new Promise((_resolve, reject) => {
        if (init?.signal?.aborted) reject(init.signal.reason);
      });
    })
  ).rejects.toMatchObject({ name: "TimeoutError" });
  limit.mockRestore();
  expect(asked).toBe(1); // never asked twice
  expect(await holdsOf(72)).toHaveLength(0);
});
