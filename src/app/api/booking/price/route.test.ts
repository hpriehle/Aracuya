import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";

const UA = "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36";
const ask = async (cookie: string, ua = UA) =>
  (await GET(new NextRequest("https://aracuya.com/api/booking/price", { headers: { "user-agent": ua, ...(cookie ? { cookie } : {}) } }))).json();

describe("GET /api/booking/price (what an open tab asks: docs/price-test.md)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["800", "aracuya_price=test", UA, { price: 800, tag: "p800" }],
    ["800", "aracuya_price=base", UA, { price: 700, tag: "p700" }],
    ["800", "", UA, { price: 700, tag: "" }],
    ["800", "aracuya_price=test", "facebookexternalhit/1.1", { price: 700, tag: "" }],
    ["", "aracuya_price=test", UA, { price: 700, tag: "" }],
    ["850", "aracuya_price=test", UA, { price: 850, tag: "p850" }],
  ])("PRICE_TEST_GHS=%j, cookie %j, %s", async (setting, cookie, ua, want) => {
    vi.stubEnv("PRICE_TEST_GHS", setting);
    expect(await ask(cookie, ua)).toEqual(want);
  });
});
