import { describe, expect, it } from "vitest";
import { abTagScript, isBot, pickArm, splitOn, type Arm } from "./split";

describe("pickArm", () => {
  it("keeps the arm the visitor's cookie holds", () => {
    for (const random of [0, 0.49, 0.5, 0.99]) {
      expect(pickArm("page", random)).toBe("page");
      expect(pickArm("control", random)).toBe("control");
    }
  });

  it("splits new visitors about half and half", () => {
    let control = 0;
    for (let i = 0; i < 10_000; i++) if (pickArm(undefined) === "control") control++;
    expect(control).toBeGreaterThan(4700);
    expect(control).toBeLessThan(5300);
  });

  it("assigns again when the cookie holds anything else", () => {
    expect(pickArm("x", 0.1)).toBe("page");
    expect(pickArm("", 0.9)).toBe("control");
  });
});

describe("the switch and bots", () => {
  it("is on unless AB_SPLIT=off", () => {
    expect(splitOn(undefined)).toBe(true);
    expect(splitOn("on")).toBe(true);
    expect(splitOn("off")).toBe(false);
  });

  it("knows crawlers, not the Facebook in-app browser", () => {
    expect(isBot("facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)")).toBe(true);
    expect(isBot("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe(true);
    expect(isBot(null)).toBe(true);
    expect(isBot("Mozilla/5.0 (Linux; Android 11; CUBOT NOTE 20) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36")).toBe(false);
    expect(isBot("Mozilla/5.0 (Linux; Android 13; SM-A135F) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/443.0.0.23.229;]")).toBe(false);
  });
});

describe("abTagScript", () => {
  function run(arm: Arm, path: string, search: string, cookie: string) {
    const out = { replaced: "", redirected: "" };
    new Function("location", "document", "history", abTagScript(arm))(
      { pathname: path, search, hash: "", replace: (u: string) => (out.redirected = u) },
      { cookie },
      { state: null, replaceState: (_s: unknown, _t: string, u: string) => (out.replaced = u) }
    );
    return out;
  }

  it("writes the arm into the URL as utm_term and keeps the ad's parameters", () => {
    expect(run("page", "/stay/couples", "?utm_source=meta&utm_content=couples-honeymoon&fbclid=abc", "x=1; aracuya_ab_couples=page")).toEqual({
      replaced: "/stay/couples?utm_source=meta&utm_content=couples-honeymoon&fbclid=abc&utm_term=ab-couples-page",
      redirected: "",
    });
    expect(run("control", "/stay/groups", "", "aracuya_ab_groups=control").replaced).toBe("/stay/groups?utm_term=ab-groups-control");
  });

  it("without the cookie: the control arm goes to the audience page, the page arm stays untagged", () => {
    expect(run("control", "/stay/weekend", "?utm_source=meta", "aracuya_ab_couples=control")).toEqual({
      replaced: "",
      redirected: "/stay/weekend?utm_source=meta&ab=page",
    });
    expect(run("page", "/stay/weekend", "?utm_source=meta", "")).toEqual({ replaced: "", redirected: "" });
  });

  it("does nothing on /reserve itself", () => {
    expect(run("control", "/reserve", "?rooms=1", "")).toEqual({ replaced: "", redirected: "" });
  });
});
