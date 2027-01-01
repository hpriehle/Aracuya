import type { NextConfig } from "next";
import { readFileSync } from "fs";

const nextConfig: NextConfig = {
  // The stylesheet travels inside the HTML: first paint no longer waits one more round trip for it (docs/stay-first-load.md).
  experimental: { inlineCss: true },
  // The Mobile Money switch for the browser: on only when the Paystack key exists at build time.
  env: {
    NEXT_PUBLIC_PAYSTACK: process.env.PAYSTACK_SECRET_KEY ? "on" : "",
    // The tracker's code for the layout's inline tag (src/lib/tracker.ts): the very bytes of public/rr.js.
    TRACKER_JS: readFileSync("public/rr.js", "utf8"),
  },
  // The Christmas page is over (removed 28 Dec 2026). Links already shared go to the booking page, query string kept.
  // Not permanent: browsers would remember it, and the page may come back next season.
  redirects: async () => [{ source: "/christmas", destination: "/reserve", permanent: false }],
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [75, 80, 85],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    minimumCacheTTL: 0,
  },
};

export default nextConfig;
