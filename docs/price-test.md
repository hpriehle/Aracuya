# Price test: the 1 Room price a night (LP4)

Half the visitors who land on an ad page see and pay a different price for **1 Room**. 2 Rooms and the Entire House cost the same for everyone.

## The setting

`PRICE_TEST_GHS` in the Netlify site's environment variables = the test arm's 1 Room price a night in whole GH₵ (for example `800`), then a new deploy.

- **Unset or empty: the test is off.** Everyone sees and pays today's prices, no price cookie is set, the pages are the same static pages as before. This is the state of production until Harrison names a price.
- Also off for a value that is not a whole number from half of today's price up to just under the 2 Rooms price (350 to 1,349 today), or that equals today's price.
- Switching off: remove the variable and deploy. Visitors who hold a `test` cookie see and pay today's price again from that moment. A booking already started (a card hold, a Mobile Money request) keeps the amount it was started with.
- Changing the price is a new test: every `test` cookie holder gets the new price. The price is in the tag (below), so the results of the two prices stay apart.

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

Charged and recorded, from the server's own price for the arm (`quote()` in `src/lib/booking/pricing.ts`, the arm read from the cookie in `src/app/api/booking/route.ts` and `…/lead/route.ts`, never from a number the browser sends): the Stripe amount (USD from GH₵), the Mobile Money request, the hold and the calendar event, the booking's `totalGhs`, the owner alert and the guest's confirmation, the confirmation page, the Siteboard booking, the Abeiku referral report, Meta's `InitiateCheckout` / `Lead` / `Purchase` value.

Always today's price: structured data and meta descriptions ("from GH₵700"), everything a crawler is served.

## Bookings taken on WhatsApp

A guest who books on WhatsApp is entered by hand on the owner's `/booked` page, so the price they saw travels in the message itself:

- **The message.** For a visitor in the test, the `Ref:` line of every WhatsApp message the site writes ends in their 1 Room price: `Ref: meta-jan.p800`, or `Ref: p700` when no ad is behind the visit. This covers the landing page's "Book on WhatsApp", the booking widget's WhatsApp button, the guest form's help link and "Continue on WhatsApp". It does not depend on the USD / GHS switch (the message's "/night" price does). Visitors outside the test, and everyone while the test is off, get the `Ref:` line as before.
- **`/booked`.** Paste the guest's message: for 1 Room the amount is prefilled with nights × that price, and the hint says "Test price: GH₵1,600 for 2 nights. This guest saw GH₵800 a night (price test)." (or "This guest saw the normal price"). An amount typed by hand always wins. With the test on and no such message pasted, the hint for 1 Room says the guest may have seen the test price, and what that would come to.
- **The record.** The booking gets `utm_term = whatsapp.p800` (or `whatsapp.p700`): on the calendar event (its properties, and a "Price test:" line in the description), in the owner alert ("Price test: whatsapp.p800") and in Meta's `Purchase` (`custom_data.utm_term`). The ad's source and campaign are read from the `Ref:` as before. A message from before the test was switched off is still read.

**Caching:** with the test on, every page that shows the price is rendered per request from the visitor's cookie and answers `Cache-Control: private, no-cache, no-store`; `/stay/*` answers `private, max-age=0, must-revalidate` as before. No shared cache holds a copy. The cost: those pages (home, `/reserve`, `/stay/*`, `/rooms/suite`, `/christmas`) are no longer served from the CDN while the test runs.

Code: `src/lib/ab/price.ts` (setting, arm, prices), `src/proxy.ts` (the draw), `src/components/price/` (the page's prices), tests in `src/lib/ab/price.test.ts`.

## Where the arm shows up

The price rides on the split's tag: **`utm_term = ab-<audience>-<arm>.p<price>`**, for example `ab-couples-page.p800` or `ab-couples-control.p700`. It reaches the same places as the split's arm (the tracker session, the `aracuya_utm` cookie, Meta events, the booking), see [ab-split.md](ab-split.md). `public/rr.js` is unchanged.

- With the test off the term is `ab-<audience>-<arm>` as before, and the split's query is unchanged.
- With the test on, the split's query still selects the same visits (`like 'ab-%'`) but shows each arm in two rows. For the split's result alone, group by `split_part(s.utm_term, '.', 1)`.
- **On a booking:** `utm_term` (for example `ab-couples-page.p800`) is stored with the other `utm_*` on a card or Mobile Money booking (the Stripe session's metadata, the calendar event), next to `totalGhs`, which is nights × the price the guest saw.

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
| card, on the site | `ab-couples-page.p800` | Stripe: payments, metadata `utm_term`; also the calendar event |
| Mobile Money on the site | `ab-couples-page.p800` | the calendar event |
| on WhatsApp, entered on `/booked` | `whatsapp.p800` | the calendar event ("Price test: whatsapp.p800" in its description) and the owner alert in the Siteboard inbox |

The calendar holds all three kinds: search the Aracuya Villas Google Calendar for `p800` and for `p700` (by-hand bookings match through their description, where the `Ref:` and "Price test:" lines are) and count the confirmed bookings in the test's dates. A by-hand booking entered without the guest's message has no price on it: paste the message. A price sells better when its **bookings × price per view** is higher, not only its booking rate.
