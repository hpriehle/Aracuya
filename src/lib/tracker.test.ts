import { readFileSync } from "fs";
import { expect, it } from "vitest";
import nextConfig from "../../next.config";
import { termScript } from "@/lib/ab/price";
import { trackerScript } from "./tracker";

const layout = readFileSync("src/app/layout.tsx", "utf8");

it("the price test corrects the address before the tracker reads it", () => {
  const location = { pathname: "/reserve", search: "?rooms=1&utm_term=ab-couples-page.p800", hash: "" };
  const history = { state: null, replaceState: (_s: unknown, _t: string, u: string) => (location.search = u.slice(u.indexOf("?"))) };
  const seen: string[] = [];
  // A stand-in tracker: all that matters here is the address it finds when it runs.
  new Function("location", "document", "history", "seen", trackerScript(termScript(850), "seen.push(location.search)"))(
    location,
    { cookie: "aracuya_price=test" },
    history,
    seen
  );
  expect(seen).toEqual(["?rooms=1&utm_term=ab-couples-page.p850"]);
});

it("the tracker in the page is public/rr.js, byte for byte", () => {
  const file = readFileSync("public/rr.js", "utf8");
  expect(nextConfig.env?.TRACKER_JS).toBe(file);
  expect(trackerScript("", file)).toBe(";" + file);
  expect(file).not.toContain("</script"); // it sits inside a <script> tag
});

it("the layout starts the tracker once, after the page, and waits for nothing", () => {
  expect(layout.split("trackerScript()").length - 1).toBe(1);
  // After the page's own address scripts (the split's utm_term, rooms=), which sit in {children}.
  expect(layout.indexOf("trackerScript()")).toBeGreaterThan(layout.indexOf("<Footer />"));
  // No tag of its own: `defer` waited for the stylesheet, the whole HTML and the page's JS; `async` ran before the address was right.
  expect(layout).not.toMatch(/rr\.js["'`]/);
  expect(layout).not.toContain("termScript"); // only inside trackerScript, so the order holds
  expect(nextConfig.experimental?.inlineCss).toBe(true); // an inline script waits for a stylesheet file above it
});
