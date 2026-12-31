import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { ContactForm } from "./ContactForm";

it("the server HTML has no country names: the browser's differ, and React would redraw the page (error #418)", () => {
  const html = renderToString(createElement(ContactForm));
  expect(html).toContain('id="phone"');
  expect(html).not.toMatch(/Country code|Ghana|Hong Kong/);
});
