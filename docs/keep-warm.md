# Keep-warm: the server function is asked something every 4 minutes

Netlify runs the site's server side as one function. It renders every page that
is not in Netlify's page cache and answers `/api/*`. Left alone it is shut down,
and the next request waits while it starts.

## What was measured (2026-12-27, PR #39)

- A cold start costs about 5.3 s inside the function (101 cold starts in 12.8 h
  of production logs: 4.7 to 6.1 s, whatever the route). Warm, the same requests
  take about 0.06 s.
- The function goes cold after about 5 quiet minutes: under 5 minutes 6% of
  arrivals met it cold, at 5 to 7 minutes 47%, beyond 7 minutes about 80%.
  Of 162 arrivals on production in those 12.8 h, 40 (25%) waited for a cold start.
- A static page does not always stay out of the function: every deploy of the
  site, a pull request's preview included, empties production's page cache.

## What runs

`netlify/functions/keep-warm.mts`, a Netlify scheduled function, GETs
`/booked` on the site every 4 minutes (`*/4 * * * *`). Without its cookie that
route answers 404 straight from the server function: no page view is logged, no
calendar is read.

- Why 4 minutes: tested on deploy previews, which get no other traffic. One
  request every 5 minutes: cold again. Every 4 minutes: 7 of 7 warm. Every 3
  minutes: 10 of 10 warm.
- It keeps one copy of the function warm. Several requests at the same moment
  can still start a second copy; the first request of a visit (the page) gets
  the warm one.
- Only on the published production deploy: Netlify does not run schedules on
  deploy previews.

## What it costs

Each run is two function calls (the scheduled function and the site's): 720 a
day, about 22,300 a month, of the 125,000 a month in the Free plan. December
2026 stood at 52,111 calls on the 27th without it. To stop it, delete the file.
