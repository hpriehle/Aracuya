# Booking calls for the WhatsApp bot

Four server-to-server calls for Abeiku's WhatsApp bot. The bot gets the site's own price, availability, hold and
payment page (`src/lib/bot/bookings.ts`); it never works out a price or a free night itself. A paid booking is
confirmed by the same webhooks as a site booking, and reported to Abeiku the same way.

## Access

| Env | |
|---|---|
| `BOT_API_SECRET` | At least 16 characters. Not set (or shorter): every call answers 503. A changed value needs a new deploy. |

Every call carries `Authorization: Bearer <BOT_API_SECRET>`. Cookies are ignored: no price-test arm, no partner code.

Base: `https://aracuya.com`. Use that host: the links the guest gets are built from the host you call.
Dates are `YYYY-MM-DD`. Prices are for the whole stay unless they say nightly.

## Errors

`{ "error": "<text for the log>", "code": "<code>" }`, sometimes with `bookingId` and `status`.

| HTTP | code | Meaning |
|---|---|---|
| 400 | `invalid` | A field is missing or wrong; `error` says which |
| 401 | `unauthorized` | Wrong or missing secret |
| 404 | `not_found` | The bot made no booking with this id (site bookings answer this too) |
| 409 | `sold_out` | Those dates are taken |
| 409 | `already_paid` | Money was taken for `bookingId`, see its `status`. Nothing was cancelled or replaced |
| 409 | `key_used` | This key's booking is over (`status`). Send a new key to book again |
| 409 | `key_conflict` | This key was used for another phone number |
| 409 | `replaced` | A newer request of the same phone, sent at the same moment, took over |
| 429 | `rate_limited` | More than 10 hold calls for one phone in 10 minutes, or 300 calls of any kind in a minute (counted per server) |
| 502 | `upstream` | The calendar, Paystack, Stripe or the exchange rate did not answer. Try again |
| 503 | `not_configured` | The secret, the calendar or the payment provider is not set up |
| 503 | `in_progress` | The first call with this key is still busy. Send the same key again in a few seconds |

## 1. Availability

`GET /api/bot/availability?checkIn&checkOut`

```
curl -H "Authorization: Bearer $BOT_API_SECRET" \
  "https://aracuya.com/api/bot/availability?checkIn=2027-03-15&checkOut=2027-03-17"

{ "checkIn": "2027-03-15", "checkOut": "2027-03-17", "nights": 2, "currency": "GHS",
  "tiers": [
    { "rooms": 1, "label": "1 Room",       "available": true, "nightlyGhs": 700,  "totalGhs": 1400 },
    { "rooms": 2, "label": "2 Rooms",      "available": true, "nightlyGhs": 1350, "totalGhs": 2700 },
    { "rooms": 3, "label": "Entire House", "available": true, "nightlyGhs": 2000, "totalGhs": 4000 } ] }
```

One party a night: when any room is taken on a night, all three are unavailable.

## 2. Hold

`POST /api/bot/hold`

| Field | |
|---|---|
| `idempotency_key` | 8 to 200 characters, one per booking attempt of the guest (for example the WhatsApp message id) |
| `rooms` | 1, 2 or 3 (3 = Entire House), a number |
| `checkIn`, `checkOut` | |
| `name` | |
| `phone` | With the country code, `+` optional: `233241234567` |
| `guests` | A number, at most 2 per room |
| `email` | Optional |
| `method` | `momo` (Paystack, GH₵: Mobile Money or a Ghana card) or `card` (Stripe, USD: other cards) |

```
curl -X POST https://aracuya.com/api/bot/hold \
  -H "Authorization: Bearer $BOT_API_SECRET" -H "Content-Type: application/json" \
  -d '{"idempotency_key":"wamid.HBgM123==","rooms":1,"checkIn":"2027-03-15","checkOut":"2027-03-17",
       "name":"Ama Mensah","phone":"233241234567","guests":2,"method":"momo"}'

{ "bookingId": "ARC-1A2B3C4D", "rooms": 1, "checkIn": "2027-03-15", "checkOut": "2027-03-17", "totalGhs": 1400,
  "payUrl": "https://checkout.paystack.com/abc123", "currency": "GHS", "amount": 1400,
  "expiresAt": "2027-03-01T10:30:00.000Z" }
```

- `amount` in `currency` is what the guest is charged: GH₵ for `momo`, USD for `card`. `expiresAt` is the last
  moment to pay, 30 minutes from the call.
- **The same key again** gives the same booking and page, whatever else is in the body; never a second hold. After a
  timeout, send the same key. A key works for one hold only: after `key_used`, or when a 502 is followed by
  `key_used`, send a new one.
- **One open unpaid hold per phone.** A new request first releases the old hold, then makes the new one. If the new dates
  are taken, the guest keeps the old hold. If the old one turns out to be paid: 409 `already_paid`, no new hold.
  If the new payment page can't be made after the release (502), the guest has no hold.
- **No email:** the payment provider gets `arc-1a2b3c4d@no-email.aracuya.com`, which has no mailbox. The guest gets no
  email receipt. That address is never mailed by us and never passed on; Abeiku's report has `guest_email: null`.

## 3. Cancel

`POST /api/bot/cancel`

```
curl -X POST https://aracuya.com/api/bot/cancel \
  -H "Authorization: Bearer $BOT_API_SECRET" -H "Content-Type: application/json" -d '{"bookingId":"ARC-1A2B3C4D"}'

{ "bookingId": "ARC-1A2B3C4D", "status": "released" }
```

`status` is `released`, or `expired` when the hold had already run out. Cancelling twice is fine. Paid, also when the
payment lands during the call: 409 `already_paid` with the status (`confirmed`; `hold` = paid, confirmed within
seconds; `paid_not_confirmed`).

**Limit:** a card page is closed at once, but Paystack has no way to close a Mobile Money page. A guest who still has it
open can pay after the release. That payment does not confirm the booking: the owner is alerted and the status is
`paid_not_confirmed`, as with a site booking. Tell the guest not to use the old link.

## 4. Status

`GET /api/bot/status?bookingId`

```
curl -H "Authorization: Bearer $BOT_API_SECRET" "https://aracuya.com/api/bot/status?bookingId=ARC-1A2B3C4D"

{ "bookingId": "ARC-1A2B3C4D", "status": "confirmed" }
```

| Status | |
|---|---|
| `hold` | Dates held, waiting for the payment (or paid seconds ago and about to be confirmed) |
| `confirmed` | Paid, dates blocked |
| `expired` | Not paid in time, dates free |
| `released` | Cancelled by the bot or by the guest on the payment page, dates free |
| `paid_not_confirmed` | Money was taken after the hold ended, or the wrong amount. A person must sort it out: never tell the guest they are booked |

It only reads. Google forgets a deleted hold after some weeks; from then on the answer is 404.

## The paid report to Abeiku

The report (`src/lib/booking/referral-report.ts`) has a field `source`: `"whatsapp_bot"` for these bookings, `null` for a
site booking. After a network error or a 5xx it is sent again, up to 2 times, within 5 seconds in all. Abeiku treats a
repeated `booking_ref` as the same booking. On the calendar and in the owner's alert the booking says
`Source: whatsapp_bot`.

## Tests

`src/app/api/bot/bot.test.ts` runs the four calls on the in-memory calendar with Paystack and Stripe stand-ins.

## Try it on your own machine

No keys, and nothing leaves the machine except the exchange-rate lookup. The calendar is in memory and Paystack is
answered by `scripts/paystack-mock.cjs`. Build once, then start on a free port:

```
RESEND_API_KEY=re_dummy npx next build --webpack

BOT_API_SECRET=made-up-bot-secret-123 PAYSTACK_SECRET_KEY=sk_test_mock BOOKING_CALENDAR_MOCK=1 \
  RESEND_API_KEY=re_dummy ABEIKU_REFERRAL_SECRET=x HUB_INGEST_TOKEN=x \
  PAYSTACK_MOCK_STATUS=success PAYSTACK_MOCK_FILE=/tmp/aracuya-bot-calls.jsonl \
  NODE_OPTIONS="--require ./scripts/paystack-mock.cjs" npx next start -H 127.0.0.1 -p 3962
```

Call it at `http://127.0.0.1:3962` with the examples above, `BOT_API_SECRET=made-up-bot-secret-123` and `"method":"momo"`.
Pick dates at least 25 days ahead: the sample calendar has bookings before that.

- `PAYSTACK_MOCK_STATUS=success`: every guest pays at once. Hold, open the `payUrl` in a browser ("Your stay is
  confirmed"), then status says `confirmed` and cancel says `already_paid`. What Abeiku and Siteboard would get is in
  `PAYSTACK_MOCK_FILE`.
- `PAYSTACK_MOCK_STATUS=abandoned`: nobody pays. For cancel (`released`), the same key again, and replacing a hold.

A restart empties the calendar. `"method":"card"` has no stand-in here and answers 503; the tests cover it.
