# The Booked endpoint

Marks a booking that is already paid. It closes the nights on the Aracuya calendar
(one party a night), sends one Purchase to Meta and puts a "Booked" alert in the
Siteboard Aracuya inbox. Abeiku's Booked button calls it; the manager's page
(`https://aracuya.com/booked`) runs the same code.

## Request

```
POST https://aracuya.com/api/booked
Authorization: Bearer <BOOKED_API_SECRET>
Content-Type: application/json
```

| Field | Required | What it is |
| --- | --- | --- |
| `booking_ref` | yes | Your id for this booking. 4 to 64 letters, digits, `-` or `_`. The idempotency key, and Meta's `event_id`. |
| `guest_name` | yes | 2 to 100 characters. |
| `phone` | yes | The guest's WhatsApp number. With a country code (`+44 7700 900123`), or a Ghana number as it is dialled (`024 123 4567`). |
| `check_in` | yes | `YYYY-MM-DD`, from 14 days ago (Ghana time, for a guest who already arrived) to 548 days ahead. Earlier is a 400: "Check-in can't be more than 14 days ago". Past nights that are taken are a 409 like any other. |
| `check_out` | yes | `YYYY-MM-DD`, after `check_in`, 30 nights at most. |
| `room` | yes | `1` (1 Room), `2` (2 Rooms) or `3` (Entire House). A number. |
| `guests` | no | Whole number, 1 to 20. |
| `amount` | yes | What the guest paid. A number above 0, not a string. |
| `currency` | yes | 3 capital letters, e.g. `GHS`. |
| `site_ref` | no | The text after `Ref:` in the guest's WhatsApp message, as it is, e.g. `101` ([Ref codes](#ref-codes)). A message from before the codes carries words, `meta-siteboard-rounds`: up to the first `-` is the UTM source, the rest the UTM campaign. Both give the same booking. 100 characters at most. |
| `booked_at` | no | ISO date and time of the sale, not in the future. Default: now. |
| `paid_by` | no | `momo`, `cash` or `other`. |
| `test` | no | `true`: validates and checks the dates, writes nothing, sends no alert, and sends Meta a test event only (when `META_TEST_EVENT_CODE` is set; otherwise nothing). |

## Ref codes

The last line of a guest's WhatsApp message is `Ref: ` and digits only. The table is
`src/lib/booking/ref-code.ts`.

| Digits | What | Values |
| --- | --- | --- |
| 1st | source | `0` none (price test only), `1` meta, `2` ig, `3` google, `4` tiktok, `5` chatgpt.com, `9` any other |
| 2nd and 3rd | campaign | `00` none, `01` siteboard-rounds, `02` siteboard-loop, `99` one that is not in the table |
| the rest, only in the [price test](price-test.md) | the 1 Room price the guest saw | 3 or 4 digits |

`101` = meta, siteboard-rounds. `200` = ig, no campaign. `101800` = `101` and GH₵800 a
night. `000700` = no ad, GH₵700. A guest with no ad and outside the price test has no
`Ref:` line.

`9` and `99` are read back as `other`: the message cannot say which source or campaign it
was. So **give a new campaign its code before its ads start**: one line in `CAMPAIGNS`
(the next free number, the `utm_campaign`, what it means) in `src/lib/booking/ref-code.ts`
AND the same line in Abeiku's copy of the table. Never change or reuse a code: guests have
already sent it.

## Responses

`200`, a new booking or a repeat:

```json
{
  "ok": true,
  "status": "booked",
  "booking_ref": "ABK-1001",
  "check_in": "2027-01-15",
  "check_out": "2027-01-17",
  "room": 3,
  "room_label": "Entire House",
  "amount": 3800,
  "currency": "GHS",
  "meta": "sent",
  "repeat": false
}
```

- `meta`: `sent`, `failed` (Meta refused it twice; the booking stands), `skipped` (Meta is
  not configured, or a test without a test code) or `pending` (a repeat that arrived
  while the first call was still running). A Purchase that fails is sent once more in
  the same call, with the same `event_id`. When it is still `failed`, or `skipped`, the
  Siteboard alert starts with "ACTION NEEDED: Facebook was not told."
- `repeat`: `true` when this `booking_ref` was booked before. The first booking comes
  back as it was stored; the new body is not used. There is still one calendar event
  and one Purchase. Only when the first Purchase had `failed` is it sent again, with
  the same `event_id`.
- `test`: `true` on a test call.

Errors are `{ "error": "<plain English>", "code": "<code>" }`:

| Status | `code` | When |
| --- | --- | --- |
| 400 | `invalid` | A field is missing or wrong. `field` names it. Also a body that is not a JSON object. |
| 401 | `unauthorized` | No Bearer secret, or the wrong one. |
| 409 | `dates_taken` | A night is already booked (this site, Airbnb, or the calendar by hand). Nothing was written. |
| 409 | `ref_undone` | This `booking_ref` was booked and then undone on the manager's page. Use a new ref. |
| 502 | `calendar_error` | The calendar could not be reached. Nothing was booked; the same call can be sent again. |
| 503 | `calendar_unavailable` | The calendar is not set up on the server. |

A call can always be repeated with the same `booking_ref`: it never makes a second booking.

## Example

```sh
curl -X POST https://aracuya.com/api/booked \
  -H "Authorization: Bearer $BOOKED_API_SECRET" \
  -H "Content-Type: application/json" \
  -d '{
    "booking_ref": "ABK-1001",
    "guest_name": "Ama Mensah",
    "phone": "+233240000000",
    "check_in": "2027-01-15",
    "check_out": "2027-01-17",
    "room": 3,
    "guests": 4,
    "amount": 3800,
    "currency": "GHS",
    "site_ref": "101",
    "booked_at": "2027-01-02T14:05:00Z",
    "test": true
  }'
```

## What Meta gets

One `Purchase` per booking: `event_id` and `order_id` = `booking_ref`, `value` and
`currency` as sent, `event_time` = `booked_at` (now, when it is older than 7 days),
the SHA-256 of the phone number, first and last name and country, and
`utm_source` / `utm_campaign` from `site_ref`, in words (`101` is sent as `meta` / `siteboard-rounds`). The phone number itself is never sent.

`action_source` is `chat`, not `website`: the sale was closed on WhatsApp, and Meta
requires the guest's browser user agent on `website` events, which a booking
entered by hand does not have.

## What the calendar gets

One all-day event from `check_in` to `check_out`, with these private properties among
others: `bookingId`, `rooms`, `roomsLabel`, `guestName`, `guestPhone`, `amount`,
`currency`, `paid`, `status: confirmed`, `provider: manual`, and `totalGhs` (the amount
as text) when the currency is `GHS`.

## The manager's page

`https://aracuya.com/booked` shows nothing (404, noindex) until the private link
`https://aracuya.com/booked?k=<BOOKED_PAGE_TOKEN>` has been opened once on that phone;
the token then sits in an httpOnly cookie for a year. Bookings from the page get a
`MB-…` ref, currency `GHS`, and `site_ref` from the `Ref:` line of the pasted message.
Under the pasted message the page says what its code means: "101 = Meta ad, Siteboard rounds".
The check-in date opens 14 days back, and the booked nights shown start there too.
Past nights are checked against the Google calendar; an Airbnb, VRBO or Booking.com feed
that drops stays once they have started is not seen for those nights.
"Undo" removes the calendar event within 10 minutes of entering it; Meta is not told.
After "Enter another booking" the last booking and its Undo stay above the form until
the 10 minutes end. When Meta was not told, the confirmation says so in red.

## Env

| Name | What |
| --- | --- |
| `BOOKED_API_SECRET` | The Bearer secret. 16 characters or more; unset means every call is 401. |
| `BOOKED_PAGE_TOKEN` | The token in the manager's link. 16 characters or more; unset means the page is always 404. |
| `META_PIXEL_ID`, `META_CAPI_TOKEN`, `META_TEST_EVENT_CODE` | As for card bookings (`src/lib/meta/capi.ts`). |
| `HUB_INGEST_TOKEN` | The Siteboard alert (`src/lib/booking/email.ts`). |
