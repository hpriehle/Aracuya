// The ?ref click is reported to Abeiku, best effort.
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy, parseCountry } from "@/proxy";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("proxy click report", () => {
  it("posts the code to Abeiku and still sets the cookie", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const req = new NextRequest("https://aracuya.com/?ref=carmen-travels", {
      headers: { "user-agent": "UA", "x-nf-client-connection-ip": "1.2.3.4", "x-nf-geo": JSON.stringify({ country: { code: "GH" } }) },
    });
    const res = await proxy(req);
    expect(res.cookies.get("aracuya_ref")?.value).toBe("carmen-travels");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://abeiku.com/api/public/referral/aracuya/visit");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ slug: "carmen-travels", user_agent: "UA", country: "GH" });
    expect(body.ip_hash).toMatch(/^[0-9a-f]{24}$/);
    expect(JSON.stringify(body)).not.toContain("1.2.3.4");
  });

  it("never fails the page when Abeiku errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    const res = await proxy(new NextRequest("https://aracuya.com/?ref=carmen-travels"));
    expect(res.cookies.get("aracuya_ref")?.value).toBe("carmen-travels");
  });

  it("does not call Abeiku for an invalid code", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await proxy(new NextRequest("https://aracuya.com/?ref=%3Cscript%3E"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads plain or base64 x-nf-geo", () => {
    const j = JSON.stringify({ country: { code: "US" } });
    expect(parseCountry(j)).toBe("US");
    expect(parseCountry(btoa(j))).toBe("US");
    expect(parseCountry("junk")).toBeNull();
  });
});

describe("proxy A/B split of /stay/<audience>", () => {
  const FB = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 [FB_IAB/FB4A;]";
  const AD = "utm_source=meta&utm_content=couples-honeymoon&fbclid=abc&ref=";
  const visit = (path: string, cookie = "", ua = FB) =>
    proxy(new NextRequest(`https://aracuya.com${path}`, { headers: { "user-agent": ua, ...(cookie ? { cookie } : {}) } }));
  const rewrite = (res: Response) => res.headers.get("x-middleware-rewrite");

  it("control: serves /reserve under the same URL with every query parameter, and remembers the arm", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    const res = await visit(`/stay/couples?${AD}`);
    expect(res.status).toBe(200); // a rewrite, not a redirect
    expect(rewrite(res)).toBe(`https://aracuya.com/reserve?${AD}`);
    expect(res.cookies.get("aracuya_ab_couples")).toMatchObject({ value: "control", maxAge: 30 * 24 * 60 * 60, path: "/" });
    expect(new URLSearchParams(res.cookies.get("aracuya_utm")!.value).get("utm_term")).toBe("ab-couples-control");
    expect(new URLSearchParams(res.cookies.get("aracuya_utm")!.value).get("utm_content")).toBe("couples-honeymoon");
    expect(res.headers.get("cache-control")).toContain("private");
  });

  it("page: serves the audience page and remembers the arm", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.1);
    const res = await visit("/stay/groups");
    expect(rewrite(res)).toBeNull();
    expect(res.cookies.get("aracuya_ab_groups")?.value).toBe("page");
    expect(res.cookies.get("aracuya_utm")?.value).toBe("utm_term=ab-groups-page");
    expect(res.headers.get("cache-control")).toContain("private");
  });

  it("the cookie decides, per audience, whatever the draw", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.1); // a new visitor would get "page"
    const cookie = "aracuya_ab_couples=control; aracuya_ab_groups=page";
    for (let i = 0; i < 3; i++) {
      const res = await visit("/stay/couples", cookie);
      expect(rewrite(res)).toBe("https://aracuya.com/reserve");
      expect(res.cookies.get("aracuya_ab_couples")).toBeUndefined(); // 30 days from the first visit, not renewed
    }
    expect(rewrite(await visit("/stay/groups", cookie))).toBeNull();
    // no arm yet for this audience: drawn on its own
    expect((await visit("/stay/weekend", cookie)).cookies.get("aracuya_ab_weekend")?.value).toBe("page");
  });

  it("a return visit without an ad, or a reload with only our utm_term, keeps the stored ad", async () => {
    const stored = "aracuya_utm=utm_source%3Dmeta%26utm_campaign%3Dc1%26utm_term%3Dab-groups-page%26fbclid%3DABC";
    for (const path of ["/stay/couples", "/stay/couples?utm_term=ab-couples-control"]) {
      const res = await visit(path, `aracuya_ab_couples=control; ${stored}`);
      expect(Object.fromEntries(new URLSearchParams(res.cookies.get("aracuya_utm")!.value))).toEqual({
        utm_source: "meta",
        utm_campaign: "c1",
        utm_term: "ab-couples-control",
        fbclid: "ABC",
      });
    }
    // a new ad on the URL still wins
    const res = await visit("/stay/couples?utm_source=google", `aracuya_ab_couples=page; ${stored}`);
    expect(res.cookies.get("aracuya_utm")?.value).toBe("utm_source=google&utm_term=ab-couples-page");
  });

  it("AB_SPLIT=off: everyone gets the audience page, also a visitor with a control cookie", async () => {
    vi.stubEnv("AB_SPLIT", "off");
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    for (const cookie of ["", "aracuya_ab_couples=control"]) {
      const res = await visit(`/stay/couples?${AD}`, cookie);
      expect(rewrite(res)).toBeNull();
      expect(res.cookies.get("aracuya_ab_couples")).toBeUndefined();
      expect(res.cookies.get("aracuya_utm")?.value ?? "").not.toContain("utm_term");
    }
  });

  it("bots, ?ab=page and pages outside the test are never split", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    for (const res of [
      await visit("/stay/couples", "", "facebookexternalhit/1.1"),
      await visit("/stay/couples?ab=page"),
      await visit("/stay/unknown"),
      await visit("/reserve?utm_source=meta"),
    ]) {
      expect(rewrite(res)).toBeNull();
      expect(res.cookies.getAll().filter((c) => c.name.startsWith("aracuya_ab_"))).toEqual([]);
    }
  });
});
