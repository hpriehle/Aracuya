// Does real Google bring a swept hold back? Runs the real src/lib/booking/calendar.ts on a new, empty calendar that
// the service account makes for this run and deletes at the end. The booking calendar is never read or written.
//
//   npx vite-node --config vitest.config.mts docs/late-pay-check/restore.ts <env file with GOOGLE_SERVICE_ACCOUNT_*>
//
// Prints PASS or FAIL per line; exit code 1 when one fails.

import { google } from "googleapis";

process.loadEnvFile(process.argv[2]);
const realCalendar = process.env.GOOGLE_BOOKING_CALENDAR_ID;
Object.assign(process.env, { BOOKING_CALENDAR_WRITES: "on", BLOCKING_ICAL_URLS: "", BOOKING_CALENDAR_MOCK: "", GOOGLE_BOOKING_CALENDAR_ID: "" });

const auth = new google.auth.JWT({
  email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
  key: process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(/\\n/g, "\n"),
  scopes: ["https://www.googleapis.com/auth/calendar"],
});
const { calendars } = google.calendar({ version: "v3", auth });

const say = (ok: boolean, what: string, got: unknown) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}  ${JSON.stringify(got)}`);
};
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

// Only the message: a Google error object carries the whole request.
process.on("uncaughtException", (err) => {
  console.log(`FAIL  stopped: ${err.message}`);
  process.exit(1);
});
const failed = (err: Error) => say(false, "stopped", err.message);

const calendarId = (await calendars.insert({ requestBody: { summary: "Throwaway: late payment check" } }).catch((err) => {
  failed(err);
  process.exit(1);
})).data.id!;
try {
  if (!calendarId || calendarId === realCalendar) throw new Error("not a throwaway calendar");
  process.env.GOOGLE_BOOKING_CALENDAR_ID = calendarId;
  const c = await import("@/lib/booking/calendar");

  const hold = (bookingId: string, from: number, minutes: number) =>
    c.createHold({
      bookingId, rooms: 2, roomsLabel: "2 Rooms", checkIn: day(from), checkOut: day(from + 2), guestName: "Test Guest",
      guestEmail: "", guestPhone: "+233 24 000 0000", guests: 2, totalGhs: 1400, provider: "paystack",
    }, minutes, false);
  const pay = (id: string) => c.confirmExpiredHold(id, { paymentRef: "TEST", paidLabel: "GH₵1,400 by mobile money (test)" });
  const taken = async (from: number) => (await c.listBlocks(day(from), day(from + 2), undefined, true)).length;

  const [one, free, sold] = [await hold("ARC-TESTONE", 30, 0.1), await hold("ARC-TESTFREE", 40, 0.1), await hold("ARC-TESTSOLD", 50, 0.1)];
  await new Promise((r) => setTimeout(r, 8_000)); // both run out
  await c.sweepExpiredHolds(Date.now(), true);
  for (const id of [one, free, sold]) {
    const e = await c.getEventOrDeleted(id);
    const p = e?.extendedProperties?.private;
    say(e?.status === "cancelled" && p?.status === "hold" && Date.parse(e.updated ?? "") >= c.holdEnd(p), "swept; Google still gives its details and when it was deleted", { status: e?.status, updated: e?.updated, holdEnded: p?.expiresAt });
  }
  say((await taken(40)) === 0, "its nights are free again", await taken(40));

  const single = await pay(one);
  say(single?.newlyConfirmed === true, "paid late, nights free: restored and confirmed", single && { newly: single.newlyConfirmed, status: single.props.status });
  const tries = await Promise.allSettled([pay(free), pay(free)]); // the webhook and the page at once
  for (const t of tries) if (t.status === "rejected") console.log("note  one of two callers at once threw:", t.reason.code, t.reason.message);
  const both = tries.map((t) => (t.status === "fulfilled" ? t.value : null));
  say(both.filter((r) => r?.newlyConfirmed).length === 1 && both.every((r) => r?.props.status === "confirmed"), "the same, webhook and page at once: both see it confirmed, one of them newly", both.map((r) => r && { newly: r.newlyConfirmed, status: r.props.status }));
  const back = await c.getEvent(free);
  say(back?.status === "confirmed" && back.summary!.startsWith("Aracuya ·"), "it is back on the calendar as a paid booking", { status: back?.status, summary: back?.summary });
  say((await taken(40)) === 1, "its nights are taken", await taken(40));

  await hold("ARC-TESTNEW", 51, 30);
  say((await pay(sold)) === null, "paid late, a night held by a newer guest: not confirmed", null);
  say((await c.getEventOrDeleted(sold))?.status === "cancelled" && (await taken(50)) === 1, "its hold is deleted again, only the newer guest's is left", await taken(50));
} catch (err) {
  failed(err as Error);
} finally {
  // Only ever the calendar made above. Google can keep listing it, empty, for a few minutes more.
  const answer = await calendars.delete({ calendarId }).then((r) => r.status, (err) => `${err.code} ${err.message}`);
  say(answer === 204 || answer === 200 || `${answer}`.startsWith("404"), "Google accepted deleting the throwaway calendar", answer);
}
