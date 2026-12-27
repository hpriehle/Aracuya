import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The page still works if this breaks, only slowly: every ad click then waits for the server function again.
it("/reserve reads nothing of the request, so it stays a static page", () => {
  // view.tsx is the page's body; [arm]/page.tsx is the same page per price arm (docs/price-test.md).
  for (const file of ["./page.tsx", "./view.tsx", "./[arm]/page.tsx"]) {
    const page = readFileSync(new URL(file, import.meta.url), "utf8");
    expect(page, file).not.toMatch(/searchParams|cookies\(|headers\(|force-dynamic|VisitorPrices/);
  }
});
