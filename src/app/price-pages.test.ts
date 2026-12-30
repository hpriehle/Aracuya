import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import ReservePage from "./reserve/page";
import StayPage from "./stay/[audience]/page";

let cookie: string | undefined;
const asked = vi.fn();
vi.mock("next/headers", () => ({
  cookies: async () => (asked(), { get: () => (cookie ? { value: cookie } : undefined) }),
  headers: async () => new Headers({ "user-agent": "Mozilla/5.0 (Linux; Android 14) Chrome/131.0" }),
}));
vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ formatPrice: (n: number) => `GH₵${n.toLocaleString("en-US")}` }) }));
afterEach(() => vi.unstubAllEnvs());

const pages = {
  "/reserve": () => ReservePage(),
  "/stay/couples": () => StayPage({ params: Promise.resolve({ audience: "couples" }) }),
  "/stay/groups": () => StayPage({ params: Promise.resolve({ audience: "groups" }) }),
  "/stay/weekend": () => StayPage({ params: Promise.resolve({ audience: "weekend" }) }),
};
/** Every whole-page trace of a price: the text, the pre-paint script, the WhatsApp links. */
const html = async (page: keyof typeof pages) => decodeURIComponent(renderToStaticMarkup(await pages[page]()).replace(/%(?![0-9A-F]{2})/g, "%25"));

for (const page of Object.keys(pages) as (keyof typeof pages)[]) {
  it.each([["test", "800", "700"], ["base", "700", "800"]])(`${page}, price arm %s: GH₵%s everywhere, 2 Rooms and the house unchanged`, async (arm, mine, other) => {
    vi.stubEnv("PRICE_TEST_GHS", "800");
    cookie = arm;
    const out = await html(page);
    expect(out).toContain("(GH₵2,000/night)"); // the card opens on the Entire House
    expect(out).toContain(`{"1":"GH₵${mine}","2":"GH₵1,350","3":"GH₵2,000"}`);
    expect(out).toContain(`Ref: 000${mine}`);
    expect(out).not.toContain(`GH₵${other}`);
    expect(out).not.toContain(`Ref: 000${other}`);
  });

  it(`${page}, test off: the test cookie changes nothing and the request is not read (a static page)`, async () => {
    vi.stubEnv("PRICE_TEST_GHS", "");
    asked.mockClear();
    cookie = undefined;
    const plain = await html(page);
    cookie = "test";
    expect(await html(page)).toBe(plain);
    expect(asked).not.toHaveBeenCalled();
    expect(plain).toContain("(GH₵2,000/night)");
    expect(plain).toContain(`{"1":"GH₵700",`);
    expect(plain).not.toMatch(/GH₵800|\.p\d{3}|Ref: \d/);
  });
}
