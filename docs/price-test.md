# Price test: the 1 Room price a night (LP4)

Half the visitors who land on an ad page see and pay a different price for **1 Room**. 2 Rooms and the Entire House cost the same for everyone.

## The setting

`PRICE_TEST_GHS` in the Netlify site's environment variables = the test arm's 1 Room price a night in whole GH₵ (for example `800`), then a new deploy.

- **Unset or empty: the test is off.** Everyone sees and pays today's prices, no price cookie is set, the pages are the same static pages as before (the per-arm `/reserve` pages are not built). This is the state of production until Harrison names a price.
- Also off for a value that is not a whole number from half of today's price up to just under the 2 Rooms price (350 to 1,349 today), or that equals today's price.
- Switching off: remove the variable and deploy. Visitors who hold a `test` cookie see and pay today's price again from that moment. A booking already started (a card hold, a Mobile Money request) keeps the amount it was started with. Their bookings from then on carry no price: `ab-couples-control`, not `.p800`.
- Changing the price is a new test: every `test` cookie holder gets the new price. The price is in the tag (below), so the results of the two prices stay apart: a returning visitor's booking is tagged with the price they are charged now (`.p850`), never the old one.

## Before switching on

1. Run the proof (below): `node scripts/price-proof/run.mjs <the price>` must end with `All … records PASS.`
2. **Open, not yet checked: the guest's email.** In GHL, open the workflow "Website booking: confirmation email" and look at its email: the line "Total:" must be the contact's **Booking total** field (`{{contact.booking_total}}`), not an amount typed into the text. The proof shows the site sends GHL the right total (GH₵1,600 / GH₵1,400); it cannot see what GHL prints. The test emails of 14 and 16 Nov 2026 all read "Total: GH₵700" for 1 room, 1 night, so they do not settle it. If the amount is typed in, put the field there before the test goes on, or test-arm guests get an email with the wrong total.

## Who is in it

| price arm | 1 Room a night |
| --- | --- |
| `base` | today's price (GH₵700, `src/data/rooms.ts`) |
| `test` | `PRICE_TEST_GHS` |

- A visitor who lands on `/stay/couples`, `/stay/groups` or `/stay/weekend` is drawn half and half, **once for the whole site**: the cookie `aracuya_price` = `base` or `test`, 30 days from the first landing. The draw is its own coin, independent of the page/control arm of [the A/B split](ab-split.md).
- **Not in the test, today's price:** visitors who never came through `/stay/*` (straight to `/reserve`, the home page, search), crawlers and link previews (by user agent, whatever cookie they send), `/stay/<audience>?ab=page` for a visitor without the cookie, and browsers that refuse cookies (a page shown at the test price checks for the cookie and, without it, goes to `?ab=page` once).
- A cookie value that is not `test` counts as `base`. Setting the cookie to `test` by hand gives the test price, which is the price half the visitors are offered anyway; no other price can be had.
- With `AB_SPLIT=off` the price test goes on: every visitor is in arm `page` and tagged as such.

To look at one arm yourself: set the cookie `aracuya_price=test` (or `base`) and open any page.

## Where the price follows the arm

Shown: the "from" price on `/stay/<audience>` (couples, weekend) and on `/reserve`; the rates on the home page ("Our Rooms") and on `/christmas`; the booking widget on `/reserve`, `/rooms/suite` and `/christmas` (the option's price, nights × price, the total, the USD estimate); the guest form's total and pay button; the WhatsApp booking message ("GH₵… /night", "Total: GH₵…").

Charged and recorded, from the server's own price for the arm (`quote()` in `src/lib/booking/pricing.ts`, the arm read from the cookie in `src/app/api/booking/route.ts` and `…/lead/route.ts`, never from a number the browser sends): the Stripe amount (USD from GH₵), the Paystack amount (Mobile Money or Ghana card, GH₵), the Mobile Money request on WhatsApp, the hold and the calendar event, the booking's `totalGhs`, the owner alert and the guest's confirmation, the confirmation page, the Siteboard booking, the Abeiku referral report, Meta's `InitiateCheckout` / `Lead` / `Purchase` value.

Always today's price: structured data and meta descriptions ("from GH₵700"), everything a crawler is served.

## With Paystack on (Mobile Money or Ghana card paid on the site)

Paystack is on when the site has `PAYSTACK_SECRET_KEY`; without it nothing here applies and Mobile Money stays a request on WhatsApp, as below. The two settings are independent: either can be switched on first.

- **The amount.** Paystack is asked for the same server price as everything else (`quote()` with the visitor's arm): a test-arm guest booking 1 Room for 2 nights at 800 is asked for GH₵1,600, a base-arm guest for GH₵1,400.
- **The check when the money arrives.** The paid amount is compared with the total stored on the booking's hold when it was started (`finalizePaystackTransaction()` in `src/lib/booking/confirm.ts`), for the webhook and the confirmation page alike. Less than that, or another currency: the booking is not confirmed and the owner gets the alert "paid the wrong amount". The price is not worked out again at that point, so a guest who started at 800 and pays after the test was switched off or changed is still confirmed at 800.
- **What to look at on Paystack** (dashboard, Transactions, open one from the test's dates): the amount is nights × the price in the tag, and its metadata holds `totalGhs` and `utm_term` (`ab-couples-page.p800`). 2 Rooms and the Entire House carry the tag but always today's price. A transaction with no `.p…` is a guest outside the test.
- **Counting bookings per price** stays on the calendar (below); Paystack's list is a second place to count, by `utm_term` in the metadata.
- The confirmation page, the calendar event, the owner alert, GHL's booking total, the Abeiku report and Meta's `Purchase` (GH₵) all take the paid booking's total, so they show the arm's price.

**To walk it in a browser without a Paystack account** (nothing leaves this machine: `scripts/paystack-mock.cjs` answers for Paystack, sends the guest straight back as paid, and writes every outside call to the file; the calendar is the in-memory sample):

```
PRICE_TEST_GHS=800 PAYSTACK_SECRET_KEY=sk_test_mock BOOKING_CALENDAR_MOCK=1 RESEND_API_KEY=re_dummy \
  PAYSTACK_MOCK_FILE=/tmp/aracuya-paystack-mock.jsonl NODE_OPTIONS="--require ./scripts/paystack-mock.cjs" \
  npx next dev --webpack -p 3967
```

Set the cookie `aracuya_price=test` (or `base`), book 1 Room on `http://localhost:3967/reserve` with "Mobile Money or Ghana card": the confirmation page shows the arm's total, and the file's `/transaction/initialize` line holds the amount in pesewas and the `utm_term`. This is not Paystack's own page: a real payment needs the account's `sk_test_` key and is a separate step ([booking-payments-plan.md](booking-payments-plan.md)).

Tests: `src/app/api/booking/route.test.ts` (the amount Paystack is asked for, per arm) and `src/lib/booking/confirm.test.ts` (a test-arm booking paid in full, and paid at the base price: refused).

## Bookings taken on WhatsApp

A guest who books on WhatsApp is entered by hand on the owner's `/booked` page, so the price they saw travels in the message itself:

- **The message.** For a visitor in the test, the `Ref:` line of every WhatsApp message the site writes ends in their 1 Room price: `Ref: meta-jan.p800`, or `Ref: p700` when no ad is behind the visit. This covers the landing page's "Book on WhatsApp", the booking widget's WhatsApp button, the guest form's help link and "Continue on WhatsApp". It does not depend on the USD / GHS switch (the message's "/night" price does). Visitors outside the test, and everyone while the test is off, get the `Ref:` line as before.
- **`/booked`.** Paste the guest's message: for 1 Room the amount is prefilled with nights × that price, and the hint says "Test price: GH₵1,600 for 2 nights. This guest saw GH₵800 a night (price test)." (or "This guest saw the normal price"). An amount typed by hand always wins. With the test on and no such message pasted, the hint for 1 Room says the guest may have seen the test price, and what that would come to.
- **The record.** The booking gets `utm_term = whatsapp.p800` (or `whatsapp.p700`): on the calendar event (its properties, and a "Price test:" line in the description), in the owner alert ("Price test: whatsapp.p800") and in Meta's `Purchase` (`custom_data.utm_term`). The ad's source and campaign are read from the `Ref:` as before. A message from before the test was switched off is still read.

**`/reserve` stays a static page.** With the test on, the build makes it three times: the plain page, and one per price arm (`src/app/reserve/[arm]`, with that arm's prices and the `p800` / `p700` on its WhatsApp links). The arm is decided in front of them, the way the A/B split does it: `src/proxy.ts` reads the visitor's `aracuya_price` cookie and serves that arm's page under `/reserve` (and under `/stay/<audience>` for the split's control arm, also on the request that draws the price). No cookie, an unknown value, a crawler, or the test off: the plain page, and the proxy does not even run for a visit to `/reserve` without the cookie. No server render per visit, and the first paint already has the visitor's price. The price on these pages is the `PRICE_TEST_GHS` of the build, which is why the setting only ever changes with a deploy. A browser's own stored copy (Back, a restored tab) does not pass the proxy, so with the test on each of these pages first checks the cookie against the arm it was built for and, when they differ, shows nothing and fetches itself again (`armCheck` in `src/app/reserve/prepaint.ts`): a visitor who opened `/reserve`, was then drawn on a landing page and presses Back sees their price, not the stored one.

## A tab left open

A tab can outlive the price it was loaded with: opened before the visitor was drawn on an ad page in another tab, reached by the site's own Reserve link from such a page, or left open while the test was switched on, off or repriced. Nobody is charged another amount than the one on their screen:

- **The page corrects itself.** Every page that shows the price asks the server what this visitor pays now (`GET /api/booking/price`, from `TiersProvider` in `src/components/price/tiers.tsx`): when it opens, on every return to the tab, and each minute while it is in view. Everything on the page that names the price then shows that one: the booking card, its totals and its WhatsApp messages, the "from GH₵… a night" line on `/reserve`, the price line and both "Book on WhatsApp" buttons of `/stay/<audience>` (their `Ref: p800`), the rates on the home page and on `/christmas`. `/reserve` itself stays the static page; the question is asked after it is on screen.
- **A price that changes under the open guest form must be confirmed.** The form shows "The price has changed: 1 Room is now GH₵800 a night, not GH₵700. Your total is GH₵1,600 for 2 nights." and sends nothing (payment or WhatsApp request) until the guest taps "OK, continue at GH₵1,600".
- **The server refuses any other total.** The form sends the total on the screen (`shownGhs`) with a card or Mobile Money payment (`/api/booking`) and with the WhatsApp request (`/api/booking/lead`). If it is not the server's own total for that visitor, the answer is 409 with the new price: no hold, no Stripe or Paystack request, no owner alert; the form then shows the notice above. This is the part that holds even when the page could not ask (`shownPriceError()` in `src/lib/booking/pricing.ts`). A tab loaded before this check existed sends no total and is taken to show today's price, which is all such a tab can show.
- **WhatsApp from the guest form** ("Continue on WhatsApp", "Request your booking on WhatsApp") opens WhatsApp in the same tap, before the server can answer. So the tap itself checks the visitor's price cookie against the one the shown price was asked with: if it changed a moment ago (drawn in a second window side by side), WhatsApp does not open, the price is asked again, and the form says "We checked the price again. Please tap the button once more." (with the notice above when the price is another one).
- **Known limit, desk decision of 2026-12-27:** WhatsApp keeps opening directly in the tap; it is the main booking path and is not made to wait for the server, which could not be tried in the Instagram and Facebook in-app browsers. What stays open: in the minute after a deploy that changes the price (the test switched on, off or repriced), a page that was open and in view the whole time can still open WhatsApp with the price on its screen. The message carries that price, which is what is honoured (`/booked` takes the amount from the message); nothing is charged automatically; the server sends the owner no alert for it and the form then shows the new price. The plain "Book on WhatsApp" links (booking card, landing pages) are corrected by the page's own question, so they can be up to a minute behind in the same way.

Tests: `src/app/api/booking/route.test.ts`, `…/lead/route.test.ts`, `…/price/route.test.ts`. The proof (below) books from such tabs in all three states of the setting.

**Caching:** an arm's `/reserve` answers `Cache-Control: private, max-age=0, must-revalidate`, as `/stay/*` does. The other pages that show the price (home, `/stay/*`, `/rooms/suite`, `/christmas`) are, with the test on, rendered per request from the visitor's cookie and answer `private, no-cache, no-store`; they are not served from the CDN while the test runs. No shared cache holds a copy of either.

Code: `src/lib/ab/price.ts` (setting, arm, prices), `src/proxy.ts` (the draw, and which `/reserve` a visitor gets), `src/components/price/` (the page's prices), tests in `src/lib/ab/price.test.ts`.

## Where the arm shows up

The price rides on the split's tag: **`utm_term = ab-<audience>-<arm>.p<price>`**, for example `ab-couples-page.p800` or `ab-couples-control.p700`. It reaches the same places as the split's arm (the tracker session, the `aracuya_utm` cookie, Meta events, the booking), see [ab-split.md](ab-split.md). `public/rr.js` is unchanged.

- With the test off the term is `ab-<audience>-<arm>` as before, and the split's query is unchanged.
- **An address from an earlier visit** (the landing page's Reserve button carries the term into `/reserve?…&utm_term=ab-couples-page.p800`; a guest may keep or share it): on every page a small script (`termScript()` in `src/lib/ab/price.ts`, in the layout, before the tracker) rewrites the price of an `ab-…` term to the visitor's price of now, or removes it with the test off or without a price cookie. The tracker never records an old price. An ad's own `utm_term` is left alone.
- With the test on, the split's query still selects the same visits (`like 'ab-%'`) but shows each arm in two rows. For the split's result alone, group by `split_part(s.utm_term, '.', 1)`.
- **On a booking:** `utm_term` (for example `ab-couples-page.p800`) is stored with the other `utm_*` on a card or Mobile Money booking (the Stripe session's or the Paystack transaction's metadata, the calendar event), next to `totalGhs`, which is nights × the price the guest saw. The `.p<price>` is written when the booking is made, from the visitor's price cookie and the setting of that moment (`termNow()` in `src/lib/ab/price.ts`), not copied from the landing: it is always the 1 Room price that booking was charged at, and it is absent with the test off, for a crawler, or without a price cookie. The browser's own Meta `Contact` (a WhatsApp tap) carries the term without a price; its server twin carries it.

## The result: views, InitiateCheckout, WhatsApp taps per price

On the hub's database (as in ab-split.md: check the site filter and one row by hand first):

```sql
select split_part(s.utm_term, '.p', 2)              as price_ghs,      -- 700, 800
       split_part(split_part(s.utm_term, '.', 1), '-', 2) as audience,
       split_part(split_part(s.utm_term, '.', 1), '-', 3) as page_arm, -- page, control
       count(*)                                     as views,
       count(*) filter (where exists (
         select 1 from visit_events e
         where e.session_id = s.id and e.name = 'cta_click' and e.element_text = 'Reserve'
       ))                                           as initiate_checkout,
       count(*) filter (where exists (
         select 1 from visit_events e
         where e.session_id = s.id and e.name = 'outbound_click' and e.href like 'https://wa.me/%'
       ))                                           as whatsapp_taps
from visit_sessions s
join sites on sites.id = s.site_id
where sites.slug = 'aracuya'
  and s.utm_term like 'ab-%.p%'
  and not s.is_bot
  and s.started_at >= '2027-01-01'      -- the day PRICE_TEST_GHS was set
group by rollup (1, 2, 3)
order by 1, 2, 3;
```

The rows with an empty audience are the totals per price.

**Bookings per price** are not in the hub. Every booking of a visitor in the test has a `utm_term` that ends in `.p700` or `.p800`, so count by that ending:

| booking | `utm_term` | where to count |
| --- | --- | --- |
| card, on the site | `ab-couples-page.p800` | the calendar event ("Price test: ab-couples-page.p800" in its description); also Stripe: payments, metadata `utm_term` |
| Mobile Money or Ghana card, on the site (Paystack) | `ab-couples-page.p800` | the calendar event ("Price test: ab-couples-page.p800" in its description); also Paystack: the transaction's metadata `utm_term` |
| on WhatsApp, entered on `/booked` | `whatsapp.p800` | the calendar event ("Price test: whatsapp.p800" in its description) and the owner alert in the Siteboard inbox |

The calendar holds all three kinds: search the Aracuya Villas Google Calendar for `p800` and for `p700` and count the confirmed (green, "paid") bookings in the test's dates. Every booking of a visitor in the test has the line "Price test: …p800" (or p700) in its event description, from the hold on and after payment; Google's search reads the description, and the event's screen shows it. A booking outside the test, or made with the test off, has no such line. Search each price by its own number: after a change to 850, the new test arm is `p850`, and `p800` finds only the bookings of the earlier price. A by-hand booking entered without the guest's message has no price on it: paste the message. A price sells better when its **bookings × price per view** is higher, not only its booking rate.

## The proof: every record carries the price the visitor saw

Run it before the test is switched on, and again after any change to the booking code (about 6 minutes):

```
node scripts/price-proof/run.mjs          # test price 800
node scripts/price-proof/run.mjs 850      # another test price
```

It builds and starts the real app three times on this machine (with `PRICE_TEST_GHS`, without it, then with another test price), books 1 Room, 2 Rooms and the Entire House for 2 nights through the real routes (`/api/booking` by card and by Mobile Money, `/api/stripe/webhook`, `/api/paystack/webhook`, `/api/booking/lead`, `/booked`, `/api/booked`), and prints one `PASS` / `FAIL` line per record with the amount found in it. It ends with `All … records PASS.` and exit code 0, or with the number of failed records and exit code 1.

- **Open tabs:** a screen that still shows another price than the visitor's of now (opened before the draw, a tab of the other arm, a tab from before the site sent its total, a tab left open while the test was switched off, and while the price changed): the card payment, the Mobile Money payment and the WhatsApp request must each be stopped with the new price named, with no request leaving the app; `/api/booking/price` must name that price and the visitor's tag, and the landing page `/stay/couples` as served must carry the same price in its price line and the same tag in the `Ref:` of its WhatsApp links. The stopped-request lines fail on a site without the check. That an open page puts the answer on the screen is a browser's work and is not run here.
- **The visitors:** the test arm and the base arm (holding the cookies the site's own draw on `/stay/couples` gave them), no price cookie, a tampered cookie, a crawler holding the test cookie; then visitors who were drawn at the first price and come back straight to the booking page with the setting removed, and with the test price changed (800 to 850). For these the tag must have lost its price, or carry the new one.
- **The records:** the Stripe Checkout amount, the amount Paystack is asked for (and that a payment GH₵1 short of it is not confirmed and the owner is told), the booking record and the calendar event, the booking's `utm_term` (Stripe and Paystack metadata, the calendar event, Meta's Purchase), the tracker's `utm_term` for an address kept from an earlier visit (the served page's own script, run on `/reserve` and the home page), the GHL contact's booking total (the guest's confirmation is written from it in GHL), the owner alert to Siteboard, the backup owner email, the Abeiku referral report (card and Paystack bookings), Meta's Purchase and Lead value, and the booking saved from `/booked` and from `POST /api/booked` for a `Ref` that ends `p800` / `p700` (plain, with spaces, longer than 100 characters, and the price alone).
- **Nothing real is touched.** Only the network edge is replaced: `scripts/price-proof/offline.cjs` sends every outgoing call of the app to a stand-in inside `run.mjs` (Google Calendar, Paystack, Stripe, GHL, Siteboard, Resend, Abeiku, Meta, the exchange rate, fixed at 12.5 GHS per USD) and refuses a connection to any other machine. The app runs on dummy settings only; the command refuses to start when the shell holds a setting for one of those services or the project folder holds a `.env` file. The build itself fetches the Google fonts, nothing else.
- **What the app sent** is left in `scripts/price-proof/out/` (not committed): `summary.txt`, and one file per booking with the request bodies the app sent out and the calendar event as saved. No keys are written there.
- **The guest's email.** The site sends none itself: it writes the booking to the guest's GHL contact (`contact.booking_total` = "GH₵1,600", `booking_payment`, a note) and adds the tag `website booking confirmed`; GHL's published workflow "Website booking: confirmation email" starts on that tag and writes the email. Its wording lives in GHL, not in this repo, so the proof stops at GHL's door: per booking it checks that the tag is added and that every GH₵ amount in all that GHL was sent is the visitor's total, and it leaves all of it in `out/guest-email-what-ghl-receives.json`. The email text itself can only be read in GHL (or by a real test booking); a change to that workflow is not seen here.
- The stand-in Siteboard keeps each owner alert and then refuses it, so the app also sends its backup email and both are seen.
- The amount of a `/booked` booking is what the manager's page fills in: nights × the price its own pattern reads from the pasted message (the pattern is taken from the served page). The page's script itself runs in a browser and is not run here.
