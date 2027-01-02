# A/B split: audience page vs /reserve (LP3)

A visitor who lands on `/stay/couples`, `/stay/groups` or `/stay/weekend` is put in one of two arms, half and half:

| arm | what they see | URL in the browser |
| --- | --- | --- |
| `page` | the audience page | `/stay/<audience>` |
| `control` | today's `/reserve`, served under the landing URL (a rewrite in `src/proxy.ts`, no redirect, no second round trip) | `/stay/<audience>` |

- **Remembered** in a first-party cookie per audience, `aracuya_ab_<audience>` = `page` or `control`, 30 days from the first visit. Same visitor, same audience, same arm. Each audience is drawn on its own.
- **Not in the test** (they get the audience page, no cookie): crawlers and link previews (by user agent), `/stay/<audience>?ab=page`, and visitors whose browser refuses cookies (the control arm's first screen checks for the cookie and, without it, goes to `?ab=page`; every query parameter is kept).
- **`/reserve` opened directly** is untouched.
- **Caching:** the proxy runs in front of Netlify's cache on every request, and both arms answer `Cache-Control: private, max-age=0, must-revalidate`, so no shared cache keeps a copy and a browser asks again each time.
- **Price test** ([price-test.md](price-test.md)): while `PRICE_TEST_GHS` is set, `utm_term` ends in the visitor's 1 Room price (`ab-couples-page.p800`). For this split's result, group the query below by `split_part(s.utm_term, '.', 1)`.
- Code: `src/lib/ab/split.ts` (assignment, switch, the tagging script), `src/proxy.ts` (the split), tests in `src/lib/ab/split.test.ts` and `src/proxy.test.ts`.

## Started

2026-12-28 18:30 UTC: the time Meta shows all 9 round 2 ads were pointed at their `/stay` page. Read results from then on.

**The page arm changed on 2026-12-29 at 06:15:30 UTC (PR #49 went live):** the booking card is on the audience page itself (docs/stay-page-taps.md). Read the page arm's numbers from that moment, and compare them with the control arm over the same days.

**The page arm of the groups split changed on ____ UTC:** with Entire House chosen, the booking card says under the price what that is for each of 6 guests ("about GH₵334 each for 6 guests"). Compare the arms over the same days, never across this moment.

**Both arms changed on 2026-12-29 14:55:12 UTC:** "Book on WhatsApp" without both dates picked no longer opens WhatsApp; it opens the calendar and asks for the dates first. It is a WhatsApp link again once both dates are picked, or when the calendar cannot load. A tap that only opens the calendar is not a WhatsApp tap: the tracker stores no `outbound_click` for it and Meta gets no `Contact`. So `whatsapp_taps` can drop in both arms from that moment without fewer bookings behind it: compare the arms over the same days, never across this moment.

**The page arm changed on 2027-01-01 00:36 UTC:** on phones the photo runs up behind a see-through header and is shorter, so "Select dates" starts at 478 px, as high as on the control arm (before, 88 to 126 px lower; docs/stay-page-taps.md). Read the page arm's numbers from that moment, and compare them with the control arm over the same days.

**Both arms changed on 2026-12-30 about 04:20 UTC:** with only the arrival day picked, "Book on WhatsApp" names that day and asks for the leaving day, and the calendar asks for it right after the arrival tap. Compare the arms over the same days, never across this moment.

**Both arms changed on ____ UTC:** without dates picked, a tap on a room option ("1 Room", "2 Rooms", "Entire House") also opens the calendar, without scrolling to it. From that moment taps on "Select dates" undercount opened calendars: compare taps on a day and on "Reserve" instead. Compare the arms over the same days, never across this moment.

**Both arms changed on ____ UTC:** under the price the booking card says what the chosen option is ("Sleeps 2 · 1 bedroom", "Sleeps 4 · 2 bedrooms", "Sleeps 6 · all 3 bedrooms, the villa to yourselves"), and when a room tap opens the calendar below the screen the page scrolls until its first two weeks show. Compare the arms over the same days, never across this moment.

**Both arms changed on 2026-12-31 21:26 UTC:** the WhatsApp number is written out under the help line, with a Copy button. A guest who copies it and writes from there is no WhatsApp tap, so `whatsapp_taps` can drop without fewer questions behind it. Compare the arms over the same days, never across this moment.

**Both arms changed on ____ UTC:** a row of the villa's room photos sits under the booking card (and on `/reserve`); a tap opens them full screen without leaving the page. Compare the arms over the same days, never across this moment.

**Both arms changed on 2026-12-30 14:40 UTC:** tapping the yellow "Pick your dates first" line no longer closes the calendar. Compare the arms over the same days, never across this moment.

**Both arms changed on 2026-12-31 20:07 UTC:** without both dates picked, tapping "Select dates" again keeps the calendar open (before, every second tap closed it); a tap outside the card or Escape closes it. Compare the arms over the same days, never across this moment.

**Both arms changed on 2026-12-30 19:46 UTC:** with Paystack on, "Book on WhatsApp" is gone from both arms (guests book and pay on the site), so `whatsapp_taps` counts only questions from that moment. Compare the arms over the same days, never across this moment.

**Both arms changed on 2026-12-31 14:29 UTC:** on a slow connection Reserve answers at once ("Opening…") and the guest form is fetched ahead, and a form that fails to load no longer takes the page down. Compare the arms over the same days, never across this moment.

**Both arms changed on 2026-12-31 07:59 UTC:** with an arrival picked, tapping an open day past a booked night starts the stay on that day (before, nothing got selected), and tapping the arrival again clears it. Compare the arms over the same days, never across this moment.

**Both arms changed on 2026-12-31 08:03 UTC:** in the last 3 days of a month, with no arrival picked, the calendar opens on the next month (before, on the current one, nearly all grey). Compare the arms over the same days, never across this moment.

**Both arms changed on 2026-12-31 09:18 UTC:** with both dates picked, reopening the calendar shows the month of the arrival with the stay selected (before, always the current month). Compare the arms over the same days, never across this moment.

**Both arms changed on 2026-12-31 17:34 UTC:** the email became optional when Mobile Money is chosen (a card still needed it until 18:44 UTC the same day, see the next change). Compare the arms over the same days, never across this moment.

**Both arms changed on 2026-12-31 18:44 UTC:** the guest form asks for the phone number first and saves it as soon as it is complete, before payment ("Started booking" in the hub), and the email is optional for cards too. A saved number sends no Meta event, so Meta's `Lead` and `InitiateCheckout` count as before; only the Siteboard inbox gains these entries. Compare the arms over the same days, never across this moment.

**Both arms changed on 2027-01-02 07:02 UTC:** a tap on "Select dates" or a room option made before the page's code has arrived (slow phones) is kept and done when it arrives, and shows at once: the field says "Opening…", the tapped room is underlined (`src/lib/booking/early-taps.ts`). Before, such a tap on "Select dates" opened the calendar late without a sign, and one on a room was lost. No tracker event is added: the tap itself is counted once, as before. Compare the arms over the same days, never across this moment.

**Both arms changed on ____ UTC:** a tap on the booking card itself (the "ROOMS" label, the price line, its padding) made before the page's code has arrived is kept too: the dates field says "Opening…" at once and the calendar opens when the code arrives, as the same tap does on a ready page. Before, such a tap did nothing. No tracker event is added. Compare the arms over the same days, never across this moment.

**Both arms changed on ____ UTC:** a guest whose phone or browser fills the Reserve form for them, the hidden trap field included, now gets through to payment and their number is saved (`src/lib/booking/trap.ts`). Before, "Continue to secure payment" answered "Invalid request" and the number was not saved (one ad guest on 2027-01-01 22:40 UTC). From that moment more form-fillers reach the payment page, and such a refusal reads "Something went wrong. Please try again or message us on WhatsApp." Compare the arms over the same days, never across this moment.

**Both arms changed on ____ UTC:** the Reserve form no longer opens the country list from the "+233" beside the number (two ad guests got stuck there, one left with Armenia picked): a line under the field opens it, and a number typed with its own code sets the country. On a phone the open-weekends strip is hidden while the form is open, and a line under the price opens WhatsApp with room, dates and total (`src/components/ui/PhoneInput.tsx`, `BookingCheckout.tsx`). From that moment expect more WhatsApp taps from the form in both arms. Compare the arms over the same days, never across this moment.

## The switch

`AB_SPLIT=off` in the Netlify site's environment variables, then a new deploy: every visitor gets the audience page, also one who holds a `control` cookie. Unset or any other value: the split is on (so it is on in deploy previews). After switching off, read results only up to that moment.

To look at one arm yourself: set the cookie `aracuya_ab_couples=control` (or `page`) and open `/stay/couples`.

## Where the arm shows up

The arm travels as **`utm_term = ab-<audience>-<arm>`**, for example `ab-couples-control`. The ads' own `utm_term` is overwritten by the split (this is fine); their `utm_source`, `utm_campaign`, `utm_content` and `fbclid` are kept as they are. `public/rr.js` is unchanged.

1. **Siteboard tracker (the hub).** Before `rr.js` runs, an inline script on the first screen of each arm writes `utm_term` into the URL (no reload). The tracker's pageview then carries it, and the hub stores it on the session: `visit_sessions.utm_term`. `visit_sessions.entry_path` is `/stay/<audience>` in both arms. The hub drops the tracker's custom events, so there is none.
2. **The `aracuya_utm` cookie.** The proxy writes the landing's ad parameters plus `utm_term` into it (the newest ad wins; a landing URL without ad parameters keeps the stored ad and only replaces `utm_term`). Everything that already reads this cookie carries the arm with no further change:
   - Meta pixel `Contact` (every WhatsApp tap): event parameter `utm_term`.
   - Meta Conversions API `InitiateCheckout`, `Contact`, `Lead`, `Purchase`: `custom_data.utm_term`.
   - A card or Mobile Money booking: `utm_term` is stored on the booking with the other `utm_*`.
   - Not carried: the `source` line of a WhatsApp lead in the Siteboard inbox and the `Ref:` line of the WhatsApp message show source, campaign and ad set only. The ad set (`utm_content`) names the audience; the arm is not there.

A visitor is counted in the tracker only when the cookie was accepted. Visitors outside the test have no `ab-…` term.

## The result: views, InitiateCheckout, WhatsApp taps per audience and arm

On the hub's database (not run against it from this repo: check the site filter and one row by hand first):

```sql
select s.utm_term                                   as audience_arm,   -- ab-couples-page, ab-couples-control, …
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
where sites.slug = 'aracuya'            -- the site's hub slug (RR_SLUG)
  and s.utm_term like 'ab-%'
  and not s.is_bot
  and s.started_at >= '2026-12-29 06:15:30+00'  -- when the page arm got its booking card (above)
group by 1
order by 1;
```

- **views** = visits (tracker sessions) that landed in the arm.
- **initiate_checkout** = visits with a tap on the widget's "Reserve" button. That tap opens the guest form, which is the moment the site sends Meta's `InitiateCheckout`.
- **whatsapp_taps** = visits with a tap on any WhatsApp link, the same taps Meta gets as `Contact`.
- The measure LP3 names: `(initiate_checkout + whatsapp_taps) / views` per arm, read after 2 weeks or 300 views per arm, whichever is later.

Meta is a cross-check only, not the read for `InitiateCheckout`: the browser pixel's `InitiateCheckout` carries value and currency but no `utm_term`; only the Conversions API copy does, and the two share one event id, so Meta may keep the copy without it. A custom conversion on `utm_term` can therefore miss checkouts. `Contact` (WhatsApp taps) carries `utm_term` in both copies. Use the hub query above for the result.

## Check it locally

`docs/ab-check/run.sh` runs the whole path on this box with nothing live: the site's production build on `http://localhost:4330`, the tracker's beacons stored by the hub's own `collect()` (read from `~/dev/local-website-engine/apps/hub`) in a throwaway Postgres built from the hub's migrations, and the Conversions API posts written to a log instead of reaching Meta.

```sh
docs/ab-check/run.sh start   # build and start (about 2 minutes)
docs/ab-check/run.sh walk    # a 390x844 Facebook in-app browser: each audience, each arm, taps through
docs/ab-check/run.sh query   # the result query above, on the stored visits
docs/ab-check/run.sh meta    # the Conversions API events, with custom_data.utm_term
docs/ab-check/run.sh stop
```

The walk makes, per audience: page arm 3 visits (2 open the guest form, 1 of them taps WhatsApp), control arm 2 visits (1 opens the form and taps WhatsApp). So the query must answer `3 / 2 / 1` for each `ab-<audience>-page` and `2 / 1 / 1` for each `ab-<audience>-control`. Open `http://localhost:4330/stay/couples` yourself and your visit is counted too (a headless browser's default user agent is treated as a crawler: give it a phone's).

What stands in for the real thing: the site row is `slug = 'aracuya'`, `domain = 'localhost'`; the walk answers the availability calendar itself (no calendar credentials here); no payment is made. The arm on a card booking and on each Conversions API event is covered by `src/lib/ab/carry.test.ts`, which sends the proxy's own cookie to the real routes: `npx vitest run src/lib/ab`.
