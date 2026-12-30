import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { CurrencyProvider } from "@/context/CurrencyContext";
import { navigationLinks } from "@/data/navigation";
import { MobileMenu } from "./MobileMenu";

// No DOM here: the handlers are called on the elements the component returns. Its effect (which notes when the menu
// was shown) does not run, so the menu counts as shown at 0.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: (current: unknown) => ({ current }),
  useEffect: () => {},
}));

type Props = { children?: ReactNode; href?: string; "aria-label"?: string; onClick?: (e?: unknown) => void; onKeyDown?: (e: unknown) => void };
const onClose = vi.fn();
beforeEach(() => onClose.mockClear());

const menu = (isOpen = true) => MobileMenu({ isOpen, onClose }) as ReactElement<Props>;
const all = (node: ReactNode): ReactElement<Props>[] =>
  Array.isArray(node) ? node.flatMap(all) : node && typeof node === "object" && "props" in node ? [node as ReactElement<Props>, ...all((node as ReactElement<Props>).props.children)] : [];
const html = (isOpen: boolean) => renderToStaticMarkup(createElement(CurrencyProvider, null, createElement(MobileMenu, { isOpen, onClose })));

it("is marked open only while it is open", () => {
  expect(html(true)).toContain('data-open="true"');
  expect(html(false)).not.toContain("data-open");
});

it("has every page, then Reserve, and each link closes it", () => {
  const links = all(menu()).filter((el) => el.props.href);
  expect(links.map((el) => el.props.href)).toEqual([...navigationLinks.map((l) => l.href), "/reserve"]);
  links.forEach((el) => el.props.onClick!());
  expect(onClose).toHaveBeenCalledTimes(links.length);
});

it("the close button closes it, but not with the second tap of a double tap on the menu button", () => {
  const close = all(menu()).find((el) => el.props["aria-label"] === "Close menu")!;
  close.props.onClick!({ timeStamp: 200 });
  expect(onClose).not.toHaveBeenCalled();
  close.props.onClick!({ timeStamp: 900 });
  expect(onClose).toHaveBeenCalledOnce();
});

it("Escape closes it, other keys do not", () => {
  menu().props.onKeyDown!({ key: "a" });
  expect(onClose).not.toHaveBeenCalled();
  menu().props.onKeyDown!({ key: "Escape" });
  expect(onClose).toHaveBeenCalledOnce();
});
