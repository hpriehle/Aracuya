// How the Siteboard tracker (public/rr.js) starts (docs/stay-first-load.md).

import { termScript } from "@/lib/ab/price";

/**
 * One inline script at the end of the visible page: the price test corrects the address (termScript,
 * docs/price-test.md), then the tracker runs and reads it. One tag, so the order cannot change.
 * It comes after the page's own address scripts (the split's utm_term, rooms=): a tracker that ran before
 * them counted the visit without its arm, and a second time when the address changed.
 * The tracker's code is public/rr.js itself, put into the HTML at build time (next.config.ts): as a file
 * it cost one more round trip, and with `defer` it waited for the stylesheet, the whole HTML and the page's JS.
 */
export const trackerScript = (term = termScript(), tracker = process.env.TRACKER_JS) => `${term};${tracker}`;
