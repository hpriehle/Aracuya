import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// Google sometimes answers with a font URL the build cannot read, and then the deploy fails (docs/fonts.md).
it("nothing in src imports next/font/google", () => {
  const src = fileURLToPath(new URL(".", import.meta.url));
  const users = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(tsx?|jsx?|mjs|cjs)$/.test(file))
    .filter((file) => /["'](@next|next)\/font\/google["']/.test(readFileSync(join(src, file), "utf8")));
  expect(users).toEqual([]);
});
