import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WHATSAPP_DISPLAY, WHATSAPP_NUMBER } from "@/data/rooms";

describe("the WhatsApp number", () => {
  it("is the business number, printed with spaces", () => {
    expect(WHATSAPP_NUMBER).toBe("233241030643");
    expect(WHATSAPP_DISPLAY).toBe("+233 24 103 0643");
  });

  it("the old numbers are nowhere in src", () => {
    // Built from parts so this file does not match itself.
    const old = new RegExp([["55", "154", "2355"], ["59", "795", "7528"]].map((n) => n.join("[\\s-]?")).join("|"));
    const hits = readdirSync("src", { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => `${f.parentPath}/${f.name}`)
      .filter((p) => old.test(readFileSync(p, "latin1")));
    expect(hits).toEqual([]);
  });
});
