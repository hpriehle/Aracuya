# Page-opened ping (temporary: remove after the reading)

31% of the pages served to the Facebook app on Android never become a tracker visit (ask a2131, read of
2026-12-30). This ping says whether those pages reach the phone at all: it is sent by the first thing in
`<head>`, before the stylesheet, while the tracker (`/rr.js`) waits for the whole page.

- `src/lib/opened.ts`: the inline script. One `sendBeacon` per page load to `/opened<pathname>`, with the
  page's `utm_source` (as `source`) and referrer (as `from`). Silent with DNT or GPC. No cookies, no ids.
- `netlify/edge-functions/opened-insert.js`: puts the script right after `<head>`. React cannot: it writes the
  stylesheet before anything `layout.tsx` puts there.
- `netlify/edge-functions/opened.js`: answers `/opened/*` with an empty 204 and logs the ping through the
  rr-edge-log Worker. A local `next start` runs neither, so there is no ping there.

Reading it, in `rr_pageviews` (index1 `aracuya`): pings are `blob1 LIKE '/opened%'`, served pages are
`blob1 NOT LIKE '/opened%'`. Every count of served pages must leave the pings out. The A/B control arm is
served as `/reserve` but its ping is `/opened/stay/<audience>`, the address the visitor sees: compare totals,
not path by path.
Count with `sum(_sample_interval)`, not `count()`: the table stores only a sample of a burst of requests. It stores
no host either, so a visit to a deploy preview looks like one to the live site: test with `utm_source=rr-verify`.

To remove it: delete those three files, `src/lib/opened.test.ts` and this page.
