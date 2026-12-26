# Hold sweep: expired holds leave the calendar on a timer

When a guest starts paying, the site puts a hold on the booking calendar
(card: 15 minutes, Mobile Money: 10 minutes). A hold that is never paid has to
come off again.

## What runs

`netlify/functions/hold-sweep.mts` is a Netlify scheduled function. It calls
`sweepExpiredHolds` in `src/lib/booking/calendar.ts`, which lists the site's
events marked `status=hold` and deletes those whose `expiresAt` has passed.
Live holds and confirmed bookings are never touched.

- How often: every 5 minutes (`*/5 * * * *`, UTC), so an expired hold is gone
  at most about 5 minutes after it expires.
- It needs no visitor. The same sweep still also runs when someone loads
  availability (at most every 5 minutes per server instance). If both delete
  the same hold, the second delete gets "already gone" from Google and is ignored.
- It uses the Google Calendar env vars the site already has. No new env var,
  no secret, no public URL (Netlify does not expose scheduled functions by URL).
- A calendar error is logged and the next run tries again. Availability
  ignores expired holds anyway, so a late sweep never blocks a date.
- On the mock calendar (`BOOKING_CALENDAR_MOCK=1`) it does nothing.

## Where it runs

Only on the published production deploy. Netlify does not run schedules on
deploy previews or branch deploys; there the function is listed with its
schedule and can be started by hand with "Run now".

## How to see its last run

Netlify → the aracuya site → Logs → Functions → `hold-sweep` (badge
"Scheduled", with the next run time). Each run writes one line:

- `[holds] scheduled sweep done`
- `[holds] scheduled sweep failed …` with the error

The time of the newest line is the last run.

## Tests

`src/lib/booking/hold-sweep.test.ts` (`npm test`).
