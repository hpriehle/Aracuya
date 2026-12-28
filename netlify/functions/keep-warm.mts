// Netlify scheduled function: one request to the site every few minutes, so the server function
// (it renders every page that is not in Netlify's cache and answers /api/*) is still running
// when a visitor comes. Started cold it takes about 5 s to answer; left alone it goes cold after
// about 5 quiet minutes, and the site's ad traffic is far sparser than that. See docs/keep-warm.md.

export default async function keepWarm(): Promise<void> {
  try {
    // /booked without its cookie: a 404 straight from the server function, no page view, no calendar call.
    const res = await fetch(`${process.env.URL}/booked`, { signal: AbortSignal.timeout(20_000) });
    console.log("[keep-warm]", res.status);
  } catch (err) {
    // Never throw: the next run tries again.
    console.error("[keep-warm] failed", err);
  }
}

export const config = { schedule: "*/4 * * * *" };
