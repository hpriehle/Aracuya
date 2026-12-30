import { afterEach, describe, expect, it, vi } from "vitest";
import insertPing from "../../netlify/edge-functions/opened-insert.js";
import answerPing from "../../netlify/edge-functions/opened.js";
import { openedScript } from "./opened";

afterEach(() => vi.unstubAllGlobals());

/** Runs the script on a page; returns the URLs sent by beacon and by fetch. */
function run(navigator: object, win: object = {}, path = "/stay/couples", search = "?utm_source=meta&fbclid=x") {
  const fetched: unknown[][] = [];
  const fetch = (...a: unknown[]) => (fetched.push(a), Promise.reject(new Error("offline")));
  new Function("navigator", "window", "location", "document", "fetch", openedScript)(
    navigator, win, { pathname: path, search }, { referrer: "https://m.facebook.com/" }, fetch,
  );
  return fetched;
}
const PING = "/opened/stay/couples?source=meta&from=https%3A%2F%2Fm.facebook.com%2F";

describe("the page-opened script", () => {
  it("sends one ping with the path, source and referrer", () => {
    const sendBeacon = vi.fn(() => true);
    expect(run({ sendBeacon })).toEqual([]);
    expect(sendBeacon.mock.calls).toEqual([[PING]]);
    run({ sendBeacon }, {}, "/", "");
    expect(sendBeacon).toHaveBeenLastCalledWith("/opened/?source=&from=https%3A%2F%2Fm.facebook.com%2F");
  });
  it("uses fetch keepalive when sendBeacon is missing or refuses", () => {
    for (const nav of [{}, { sendBeacon: () => false }]) expect(run(nav)).toEqual([[PING, { method: "POST", keepalive: true }]]);
  });
  it("is silent for DNT and GPC", () => {
    const sendBeacon = vi.fn(() => true);
    for (const [nav, win] of [[{ doNotTrack: "1" }, {}], [{ globalPrivacyControl: true }, {}], [{}, { doNotTrack: "1" }]])
      expect(run({ sendBeacon, ...nav }, win)).toEqual([]);
    expect(sendBeacon).not.toHaveBeenCalled();
  });
  it("never throws", () => {
    expect(() => run({ sendBeacon: () => { throw new Error("blocked"); } })).not.toThrow();
  });
});

describe("the edge functions", () => {
  const page = (chunks: string[], init: ResponseInit = { headers: { "content-type": "text/html; charset=utf-8", "content-length": "9" } }) => {
    const body = new ReadableStream({ start(c) { chunks.forEach((s) => c.enqueue(new TextEncoder().encode(s))); c.close(); } });
    return insertPing(new Request("https://aracuya.com/reserve"), { next: async () => new Response(body, init) });
  };

  it("puts the script first in <head>, also when the tag is split over chunks", async () => {
    const tag = `<head><script>${openedScript}</script>`;
    for (const chunks of [['<html><head><link rel="stylesheet">GH₵</html>'], ["<html><he", 'ad><link rel="stylesheet">', "GH₵</html>"]]) {
      const res = await page(chunks);
      expect(res.headers.get("content-length")).toBeNull();
      expect(await res.text()).toBe(`<html>${tag}<link rel="stylesheet">GH₵</html>`);
    }
  });
  it("leaves everything else as it was", async () => {
    expect(await (await page(["<p>no head</p>"])).text()).toBe("<p>no head</p>");
    expect(await (await page(["<head>"], { headers: { "content-type": "text/x-component" } })).text()).toBe("<head>");
    expect(await (await page(["<head>"], { status: 404, headers: { "content-type": "text/html" } })).text()).toBe("<head>");
  });

  it("answers 204 no-store and logs the ping, also when the log fails", async () => {
    vi.stubGlobal("Netlify", { env: { get: (k: string) => (k === "RR_SLUG" ? "aracuya" : "t") } });
    const log = vi.fn((_url: string, _init: RequestInit) => Promise.reject(new Error("down")));
    vi.stubGlobal("fetch", log);
    const waits: Promise<unknown>[] = [];
    const request = new Request(`https://aracuya.com${PING}`, { method: "POST", headers: { "user-agent": "FBAV Android" } });
    const res = answerPing(request, { geo: { country: { code: "GH" } }, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    expect([res.status, res.headers.get("cache-control")]).toEqual([204, "no-store"]);
    await Promise.all(waits);
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0][1].body as string)).toEqual({
      slug: "aracuya", path: "/opened/stay/couples", host: "aracuya.com", referer: "https://m.facebook.com/", ua: "FBAV Android", utmSource: "meta", country: "GH",
    });
  });
});
