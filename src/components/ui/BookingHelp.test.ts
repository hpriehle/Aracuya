import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { whatsappAskUrl } from "@/lib/booking/whatsapp";
import { BookingHelp, copyNumber } from "./BookingHelp";

// No DOM here to tap in: the state a tap leaves behind is set directly.
let copiedAt = 0;
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useState: () => react.useState(copiedAt) };
});
afterEach(() => {
  copiedAt = 0;
  vi.unstubAllGlobals();
});

const render = (isDark: boolean, href?: string) => renderToStaticMarkup(createElement(BookingHelp, { isDark, href }));

describe.each([true, false])("BookingHelp, dark: %s", (isDark) => {
  it("shows the number as plain text with a Copy button that cannot submit the form", () => {
    const html = render(isDark);
    expect(html).toMatch(/<span[^>]*>\+233 59 795 7528<\/span><button type="button" aria-label="Copy the number"/);
    expect(html).toMatch(/>Copy<\/span><\/button><span role="status"[^>]*><\/span>/);
    expect(html).not.toContain("tel:");
    expect(html.match(/<a /g)).toHaveLength(1);
  });

  it("says Copied on the button and to screen readers", () => {
    copiedAt = 1;
    expect(render(isDark)).toMatch(/>Copied<\/span><\/button><span role="status"[^>]*>Copied<\/span>/);
  });

  it("keeps the sentence and its link", () => {
    const link = (html: string) => /If you have any issues, <a ([^>]*) class="[^"]*">send us a message on WhatsApp<\/a>\.<\/p>/.exec(html)?.[1].replaceAll("&#x27;", "'");
    expect(link(render(isDark, "https://wa.me/1?text=x"))).toBe('href="https://wa.me/1?text=x" data-whatsapp-booking="true" target="_blank" rel="noopener noreferrer"');
    expect(link(render(isDark))).toBe(`href="${whatsappAskUrl()}" target="_blank" rel="noopener noreferrer"`);
  });
});

describe("copyNumber", () => {
  const number = {} as HTMLElement;
  const setup = (clipboard?: { writeText: (text: string) => Promise<void> }) => {
    const selectAllChildren = vi.fn();
    vi.stubGlobal("navigator", { clipboard });
    vi.stubGlobal("window", { getSelection: () => ({ selectAllChildren }) });
    return selectAllChildren;
  };

  it("puts the number on the clipboard", async () => {
    const writeText = vi.fn(async () => {});
    const select = setup({ writeText });
    expect(await copyNumber(number)).toBe(true);
    expect(writeText).toHaveBeenCalledWith("+233 59 795 7528");
    expect(select).not.toHaveBeenCalled();
  });

  it.each([
    ["refused", { writeText: () => Promise.reject(new Error("NotAllowedError")) }],
    ["missing", undefined],
  ])("selects the number when the clipboard is %s", async (_, clipboard) => {
    const select = setup(clipboard);
    expect(await copyNumber(number)).toBe(false);
    expect(select).toHaveBeenCalledWith(number);
  });
});
