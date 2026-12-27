import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The page still works if this breaks, only slowly: every ad click then waits for the server function again.
it("/reserve reads nothing of the request, so it stays a static page", () => {
  const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
  expect(page).not.toMatch(/searchParams|cookies\(|headers\(|force-dynamic/);
});
