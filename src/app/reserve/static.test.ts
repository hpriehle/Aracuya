import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The page still works if this breaks, only slowly: every ad click then waits for the server function again.
it("/reserve reads nothing of the request, so it stays a static page", () => {
  const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
  expect(page).not.toMatch(/searchParams|cookies\(|headers\(|force-dynamic/);
});

// A landing page's button opens /reserve without a page load (PR #27), and while React renders the new page
// the address is still the landing page's: read there, ?rooms=3 was missed and "1 Room GH₵700" was painted first.
it("the booking card reads ?rooms= after the render, when the address is the new page's", () => {
  const widget = readFileSync(new URL("../../components/ui/BookingWidget.tsx", import.meta.url), "utf8");
  expect(widget).toMatch(/useLayoutEffect\(\(\) => \{[^}]*if \(fromUrl\) setUrlRooms\(urlParam\("rooms"\)\)/);
  expect(widget).not.toMatch(/useSyncExternalStore\([^\n]*urlParam\(/);
});
