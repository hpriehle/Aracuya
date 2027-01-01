// The red line under the phone number, in both forms that ask for one (the Reserve form and /contact).

import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rooms } from "@/data/rooms";

// No DOM here: form and PhoneInput are called as functions, their states kept in lists between renders.
let states: Record<string, unknown[]> = {};
let owner = "form";
let next = 0;
const slot = (initial: () => unknown) => {
  const list = (states[owner] ??= []);
  const i = next++;
  if (i === list.length) list.push(initial());
  return { list, i };
};
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const { list, i } = slot(() => (typeof initial === "function" ? initial() : initial));
    return [list[i], (v: unknown) => void (list[i] = typeof v === "function" ? v(list[i]) : v)];
  },
  useRef: (initial: unknown) => {
    const { list, i } = slot(() => ({ current: initial }));
    return list[i];
  },
  useMemo: (make: () => unknown) => make(),
  useEffect: () => {},
  useSyncExternalStore: () => true,
}));
vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ formatPrice: String, rate: 11.6, currency: "GHS" }) }));
vi.mock("@/components/price/tiers", () => ({ usePriceTag: () => "" }));
vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "on");
const { BookingCheckout } = await import("@/components/ui/BookingCheckout");
const { PhoneInput } = await import("@/components/ui/PhoneInput");
const { ContactForm } = await import("./ContactForm");

type El = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
const all = (node: ReactNode): El[] =>
  Children.toArray(node).flatMap((el) => (isValidElement(el) ? [el as El, ...all((el as El).props.children)] : []));
const render = (name: string, make: () => ReactNode) => {
  owner = name;
  next = 0;
  return all(make());
};

const LINE = "This number has 11 digits. Ghana numbers have 10, like 024 123 4567.";
const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({ url: "https://checkout.paystack.com/abc" }));
const calls = (path: string) => fetchMock.mock.calls.filter(([to]) => to === path);
const focused: string[] = [];
const scrolled: string[] = [];

beforeEach(() => {
  states = {};
  focused.length = scrolled.length = 0;
  fetchMock.mockClear();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal("document", { getElementById: (id: string) => ({ focus: () => focused.push(id), scrollIntoView: () => scrolled.push(id) }) });
  vi.stubGlobal("window", { location: { assign: vi.fn() } });
  vi.stubGlobal("FormData", class { get() { return "x"; } });
});

const checkout = () =>
  BookingCheckout({ variant: "light", tier: rooms[0].pricingTiers[0], checkIn: "2027-01-08", checkOut: "2027-01-10", nights: 2, whatsappUrl: "https://wa.me/1", onBack() {}, onWhatsAppSent() {} });

describe.each([
  ["Reserve form", checkout, "booking-phone", "/api/booking"],
  ["contact form", () => createElement("div", null, ContactForm()), "phone", "/api/contact"],
] as const)("%s", (_name, make, id, api) => {
  const form = () => render("form", make);
  const phoneProps = () => form().find((el) => el.type === PhoneInput)!.props as unknown as Parameters<typeof PhoneInput>[0];
  const input = () => {
    const props = phoneProps();
    return render("phone", () => PhoneInput(props));
  };
  const typeNumber = (value: string) => (input().find((el) => el.type === "input")!.props.onChange as (e: unknown) => void)({ target: { value } });
  const pick = (value: string) => (input().find((el) => el.type === "select")!.props.onChange as (e: unknown) => void)({ target: { value } });
  const leave = (to: string | null = null) => {
    (input()[0].props.onBlur as (e: unknown) => void)({ relatedTarget: to, currentTarget: { contains: (el: unknown) => el === "country" } });
    vi.advanceTimersByTime(300);
  };
  const submit = () => (form().find((el) => el.type === "form")!.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {}, currentTarget: {} });
  const line = () => form().find((el) => el.props.role === "alert" && el.type === "span")?.props.children;
  const fillName = () => {
    const name = form().find((el) => el.props.id === "booking-name");
    (name?.props.onChange as ((e: unknown) => void) | undefined)?.({ target: { value: "Ama Mensah" } });
  };

  it("a wrong-length number never goes to the server: the line, the scroll and the focus are at the number", async () => {
    fillName();
    typeNumber("02441234567");
    expect(line()).toBeUndefined(); // not while typing
    await submit();
    expect(line()).toBe(LINE);
    expect([focused, scrolled]).toEqual([[id], [id]]);
    expect(phoneProps().invalid).toBe(true);
    expect(calls(api)).toEqual([]);
    expect(calls("/api/booking/lead")).toEqual([]); // and it is not saved
  });

  it("leaving the field shows the line, editing or another country takes it away", () => {
    typeNumber("02441234567");
    leave("country");
    expect(line()).toBeUndefined();
    leave();
    expect(line()).toBe(LINE);
    typeNumber("0244123456");
    expect(line()).toBeUndefined();
    leave();
    expect(line()).toBeUndefined();
    typeNumber("02441234567");
    leave();
    pick("NG");
    expect(line()).toBeUndefined();
  });

  it("leaving an empty field shows nothing", () => {
    leave();
    typeNumber(" ");
    leave();
    expect(line()).toBeUndefined();
  });

  it("a whole number with a prefix the library doesn't know goes through", async () => {
    fillName();
    typeNumber("0604123456");
    await submit();
    expect(calls(api)).toHaveLength(1);
    expect(JSON.parse((calls(api)[0][1] as RequestInit).body as string).phone).toBe("+233 604123456");
  });
});
