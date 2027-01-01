import { afterEach, expect, it, vi } from "vitest";
import { createHold, getEvent } from "@/lib/booking/calendar";
import { botHold } from "./bookings";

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
