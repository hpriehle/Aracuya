// The email is optional for Mobile Money and required for a card, also when the guest switches between them.

import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { rooms } from "@/data/rooms";

// No DOM here: the form is called as a function, its states kept in this list between renders.
let states: unknown[] = [];
let next = 0;
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = next++;
    if (i === states.length) states.push(typeof initial === "function" ? initial() : initial);
    return [states[i], (v: unknown) => void (states[i] = typeof v === "function" ? v(states[i]) : v)];
  },
  useEffect: () => {},
}));
vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ formatPrice: String, rate: 11.6, currency: "GHS" }) }));
vi.mock("@/components/price/tiers", () => ({ usePriceTag: () => "" }));
vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "on"); // read when the module loads
const { BookingCheckout } = await import("./BookingCheckout");

type El = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
const all = (node: ReactNode): El[] =>
  Children.toArray(node).flatMap((el) => (isValidElement(el) ? [el as El, ...all((el as El).props.children)] : []));
const text = (node: ReactNode): string =>
  Children.toArray(node).map((el) => (isValidElement(el) ? text((el as El).props.children) : String(el))).join("");
const form = () => {
  next = 0;
  return all(BookingCheckout({ variant: "light", tier: rooms[0].pricingTiers[0], checkIn: "2027-01-08", checkOut: "2027-01-10", nights: 2, whatsappUrl: "https://wa.me/1", onBack() {}, onWhatsAppSent() {} }));
};
const field = (id: string) => form().find((el) => el.props.id === id)!;
const call = (el: El, handler: string, arg: unknown) => (el.props[handler] as (a: unknown) => unknown)(arg);
const type = (id: string, value: string) => call(field(id), "onChange", { target: { value } });
const pick = (method: string) => call(form().find((el) => el.props.name === "method" && el.props.value === method)!, "onChange", {});
const submit = () => call(form()[0], "onSubmit", { preventDefault() {} });
const label = () => text(form().find((el) => el.type === "label" && all(el.props.children).some((c) => c.props.id === "booking-email"))!);

const MISSING = "Please enter your email.";
const MALFORMED = "This email address isn't complete. It should look like name@gmail.com.";
const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({ url: "https://checkout.paystack.com/abc" }));

beforeEach(() => {
  states = [];
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("document", { getElementById: () => null });
  vi.stubGlobal("window", { location: { assign: vi.fn() } });
  type("booking-name", "Ama Mensah");
  call(field("booking-phone"), "onChange", "+233241234567");
});

it("Mobile Money: says optional and sends an empty email to /api/booking", async () => {
  pick("momo");
  expect(label()).toBe("Email (optional)");
  expect(field("booking-email").props.required).toBe(false);
  await submit();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(path).toBe("/api/booking");
  expect(JSON.parse(init.body as string)).toMatchObject({ method: "momo", email: "" });
});

it.each(["momo", "card"])("%s: a malformed email keeps the red line and nothing is sent", async (method) => {
  pick(method);
  type("booking-email", "ama@gmail");
  await submit();
  expect(label()).toContain(MALFORMED);
  pick("momo");
  expect(label()).toContain(MALFORMED);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("card: required; switching to Mobile Money takes the missing-email line away", async () => {
  pick("card");
  expect(label()).toBe("Email");
  expect(field("booking-email").props.required).toBe(true);
  await submit();
  expect(label()).toContain(MISSING);
  expect(fetchMock).not.toHaveBeenCalled();
  pick("momo");
  expect(label()).toBe("Email (optional)");
  pick("card");
  expect(label()).toBe("Email");
});

it("the country code that selects Mobile Money takes the line away too", async () => {
  states = [];
  call(field("booking-phone"), "onCountryChange", "US");
  await submit();
  expect(label()).toContain(MISSING);
  call(field("booking-phone"), "onCountryChange", "GH");
  expect(label()).toBe("Email (optional)");
});

it("the line under the phone promises an email only when there will be one", () => {
  const hint = () => form().map((el) => text(el.props.children)).filter((t) => t.startsWith("We'll send")).at(-1);
  const HERE = "We'll send your booking details and arrival instructions here.";
  const BOTH = "We'll send your booking details and arrival instructions here and by email.";
  pick("card");
  expect(hint()).toBe(BOTH);
  pick("momo");
  expect(hint()).toBe(HERE);
  type("booking-email", "  ");
  expect(hint()).toBe(HERE);
  type("booking-email", "ama@example.com");
  expect(hint()).toBe(BOTH);
});
