# Why the audience pages get fewer taps than /reserve (LP3)

Hub tracker, 2026-12-28 18:30 to 12-29 05:05 UTC: about 10 Reserve or WhatsApp taps in 51 visits on the control arm, 2 in 58 on the audience page. One evening, small numbers, some repeat visitors: a strong hint, not a result.

Both arms were measured side by side on a local production build of main (`91a15ad`): 390x844, Facebook in-app user agent, every night free, WhatsApp blocked, no lead or booking sent.

## What was measured

| | control (/reserve) | audience page before | audience page now |
| --- | --- | --- | --- |
| First booking control, px from the top | room choice 391 (weekend buttons in the header above it) | "Check dates and book" 443 | room choice 407 |
| "Select dates" | 548 | not on the page | 564 (weekend: dates filled in) |
| "Book on WhatsApp" | 610 | 510 | 626 (weekend: 753, under Reserve) |
| Taps to an open calendar | 1 | 2, with a page change between | 1 |
| Taps to the "Reserve" button being there | 3 (1 with a weekend button) | 4 | 3 (weekend: 0) |
| First paint / largest paint, slow phone | 0.80-0.82 s / 0.84-0.85 s | 0.81 s / 0.81-0.86 s | 0.81 s / 0.81-0.83 s |
| Buttons answer (page code running), slow phone | 2.5 s | 2.5-2.6 s | 2.6 s |

Slow phone = 1.6 Mbps, 150 ms delay, processor slowed 4 times; middle of 3 loads, couples and groups. From this box, so Netlify's own response time is not in it.

## The explanations

| explanation | verdict | why |
| --- | --- | --- |
| The booking controls are a page away | **holds** | "Check dates and book" opened /reserve at its top (card there in 0.4 s on the slow phone), where the guest had to tap again for the calendar. |
| No visible room and date choice | **holds** | The first screen had two buttons and a price: no room choice, no dates. |
| Open weekends offered on one arm only | **holds as a difference** | The header shows three one-tap weekend buttons on the control arm and none on the audience pages. Those taps also count as "any click". |
| The controls are too far down | no | The first button was at 443 px, WhatsApp 100 px higher than on the control. |
| Slower first screen | no | Same paint and same time to working buttons, within 0.1 s. |
| Sticky button missing or covered | no | Neither arm has one, and nothing covers the buttons. |
| The tracker misses a tap | no | The tap on "Check dates and book" is sent, and the visit keeps `utm_term` through to /reserve. It is stored as `click`, not `cta_click`, so a count of `cta_click` alone leaves it out. |
| Copy or price shown differently | **unproven** | The control opens on "from GH₵700"; the groups page opens on GH₵2,000 for the Entire House. Measured as a difference, its effect on taps is not. |

That the first two **cause** the gap is also unproven: only the new numbers can show it.

## What changed

- The booking card of /reserve is on the audience page itself, right under the photo. Couples opens on 1 Room, groups on Entire House, weekend on 1 Room with the next open Friday to Sunday filled in.
- "Book on WhatsApp" carries the room, the price and the dates picked, with an open "Guests:" line, as on /reserve. The WhatsApp button under the reviews sends the same message.
- "Check dates and book" under the reviews goes up to the card and no longer leaves the page.
- The photo is 4% of the screen shorter, to keep "Select dates" on the first screen. Title, reasons and reviews are as they were.

Not changed: the weekend buttons in the header (`src/components/layout/Header.tsx`), so the control arm still has them and the audience pages do not.

## 2026-12-31: the dates button as high as on /reserve

Hub, 12-29 06:16 UTC to 12-31: on the control arm 35 of 276 visitors opened the dates (or tapped a weekend) and 8 tapped Reserve; on the audience pages 15 of 275 and 3.

**What moved the two apart** (16 px on 12-29, 92 px on 12-31): the audience pages got the open-weekends strip (`86d2c16`), and with it a 76 px spacer above the photo so the header would not cover the headline. On /reserve the header lies over the photo, so the strip moved nothing there. 76 + the 16 px above the card = 92.

**Now:** no spacer. The header is see-through over the photo, as on /reserve, and on phones the photo is as tall as the header and the words need (260 px), not 40% of the screen. The space above the card is 8 px.

"Select dates" (weekend: the filled-in dates), px from the top, strip showing, local production build, iPhone Safari user agent:

| screen | control (/reserve) | audience pages before | audience pages now |
| --- | --- | --- | --- |
| 360x560 | 470-521 | 562-613 (weekend 562-602) | 478-529 (weekend 478-518) |
| 360x660, 390x660 | 474-525 | 566-617 (weekend 566-606) | 478-529 (weekend 478-518) |
| 390x753 | 512-562 | 604-654 (weekend 604-643) | 478-529 (weekend 478-518) |

Largest paint on a slow phone (1.6 Mbps, 150 ms, processor slowed 4 times, middle of 5 loads), before / now: couples 1.27 / 1.27 s, groups 1.41 / 1.42 s, weekend 1.70 / 1.70 s. Same photo files, same bytes.

Layout shift, before / now, built with a Paystack key as the live site is: couples and groups the same (0.035 at 360x560, 0.025 at 390x660: the strip arriving, as on /reserve). Weekend 0.035 / 0.037 at 360x560, 0.028 / 0.026 at 390x660, 0.029 / 0.021 at 390x753: while its dates load, the card keeps the height it has with them (`src/components/landing/WeekendPreset.tsx`). Built without the key ("Book on WhatsApp" under the dates) the weekend card still moves by that button's height.

That the height **causes** the gap in taps is a guess; the numbers after this change test it.
