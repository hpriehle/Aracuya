import { describe, expect, it } from "vitest";
import sitemap from "./sitemap";
import nextConfig from "../../next.config";

describe("/christmas", () => {
  it("is over: out of the sitemap, and old links go to the booking page for now", async () => {
    expect(sitemap().map((e) => e.url)).not.toContain("https://aracuya.com/christmas");
    expect(await nextConfig.redirects?.()).toContainEqual({ source: "/christmas", destination: "/reserve", permanent: false });
  });
});

describe("sitemap", () => {
  it("lists the booking page and every page it had before", () => {
    const entries = sitemap();
    expect(entries.map((e) => e.url)).toEqual([
      "https://aracuya.com",
      "https://aracuya.com/reserve",
      "https://aracuya.com/rooms",
      "https://aracuya.com/nzulezu",
      "https://aracuya.com/nzulezo",
      "https://aracuya.com/nzulenzu",
      "https://aracuya.com/weekend-getaway-from-accra",
      "https://aracuya.com/about",
      "https://aracuya.com/contact",
      "https://aracuya.com/rooms/suite",
    ]);
    expect(entries[1]).toMatchObject({ changeFrequency: "weekly", priority: 0.9 });
  });
});
