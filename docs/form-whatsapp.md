# WhatsApp to the guest right after the booking form

A guest who fills in the form and does not pay used to hear nothing. Now, the moment the hold and the
payment page exist (Mobile Money or card), the site tells Abeiku, and Abeiku sends the approved WhatsApp
message `booking_request_received` with a link back to the payment page. This repo never talks to WhatsApp.

## Switch

| Env | |
|---|---|
| `FORM_WHATSAPP=on` | Sends. Anything else, or unset: nothing is sent. |
| `ABEIKU_REFERRAL_SECRET` | The secret the paid-booking report already uses. |
| `ABEIKU_FORM_MESSAGE_URL` | Optional: another address than `https://abeiku.com/api/public/referral/aracuya/form-message`. |

Test-mode payments never send. A changed env var needs a new deploy.

## The report (`src/lib/booking/form-message.ts`)

`{ booking_ref, phone, name, rooms, dates, total, link }`, for example `ARC-1A2B3C4D`, `233241234567`, `Isaac`,
`1 Room`, `1 to 3 January`, `GH₵1,400`. The name is "there" when what the guest typed is not a name.

It starts before the guest gets their answer and they never wait for it: Next's `after()` hands it to Netlify's
`context.waitUntil`, which keeps the function alive until it is done. Limit 4 seconds in all, one retry after a
network error or a 5xx (Abeiku ignores a repeated `booking_ref`). A failure is one log line,
`[form-whatsapp] not sent ARC-…`, without phone or name.

## The link (`src/app/pay/[ref]/route.ts`)

`https://aracuya.com/pay/ARC-1A2B3C4D?s=1-270101-270103` (rooms, check-in, check-out). The guest's own hold makes
their dates look taken on `/reserve`, so the link goes to:

| Booking | Goes to |
|---|---|
| Held, unpaid | The payment page they started |
| Paid | `/reserve/confirmed` for that booking |
| Hold ended or released | `/reserve` with the rooms and dates filled in |
| Unknown ref | `/reserve` |
| Paid by hand (`/booked`) with the same ref | `/contact`: there is no online payment to show |
| Opened by a link preview or other bot | `/reserve` with the stay, without looking anything up |

It only reads. The payment page is kept on the hold as `payPage`. Ended holds are deleted from the calendar, so
the stay travels in the link; it only fills in the public form, so it is not signed. Holds made before this was
deployed have no `payPage` and go to `/reserve`.

Checking it with a script: a user agent with "Headless" or "bot" in it counts as a bot (`isBot`), so set a normal one.
