import { describe, expect, it } from "vitest";
import sitemap from "./sitemap";
import { metadata } from "./christmas/page";

describe("/christmas", () => {
  it("is in the sitemap", () => {
    expect(sitemap().map((e) => e.url)).toContain("https://aracuya.com/christmas");
  });

  it("has its own canonical and share card", () => {
    expect(metadata.alternates?.canonical).toBe("/christmas");
    expect(metadata.openGraph?.url).toBe("/christmas");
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
      "https://aracuya.com/christmas",
      "https://aracuya.com/about",
      "https://aracuya.com/contact",
      "https://aracuya.com/rooms/suite",
    ]);
    expect(entries[1]).toMatchObject({ changeFrequency: "weekly", priority: 0.9 });
  });
});
