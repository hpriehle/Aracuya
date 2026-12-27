import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Mobile Money switch for the browser: on only when the Paystack key exists at build time.
  env: { NEXT_PUBLIC_PAYSTACK: process.env.PAYSTACK_SECRET_KEY ? "on" : "" },
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [75, 80, 85],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    minimumCacheTTL: 0,
  },
};

export default nextConfig;
