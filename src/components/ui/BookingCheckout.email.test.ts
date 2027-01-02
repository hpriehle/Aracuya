// The Reserve form: the number comes first and is saved before any payment; the email is optional for both ways to pay.

import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rooms } from "@/data/rooms";

// No DOM here: the form is called as a function, its states kept in this list between renders.
let states: unknown[] = [];
let next = 0;
let effects: (() => void)[] = [];
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = next++;
    if (i === states.length) states.push(typeof initial === "function" ? initial() : initial);
    return [states[i], (v: unknown) => void (states[i] = typeof v === "function" ? v(states[i]) : v)];
  },
  useEffect: (run: () => void) => void effects.push(run),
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

const MALFORMED = "This email address isn't complete. It should look like name@gmail.com.";
const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({ url: "https://checkout.paystack.com/abc" }));
const sent = (to: string) =>
  (fetchMock.mock.calls as [string, RequestInit][]).filter(([path]) => path === to).map(([, init]) => JSON.parse(init.body as string));
const bookings = () => sent("/api/booking");
const saves = () => sent("/api/booking/lead");

beforeEach(() => {
  states = [];
  effects = [];
  fetchMock.mockClear();
  const stored = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("document", { getElementById: () => null });
  vi.stubGlobal("window", { location: { assign: vi.fn() } });
  type("booking-name", "Ama Mensah");
  call(field("booking-phone"), "onChange", "+233241234567");
});

it("Mobile Money: says optional and sends an empty email to /api/booking", async () => {
  pick("momo");
  expect(label()).toBe("Email (optional)");
  expect(field("booking-email").props.required).toBeFalsy();
  await submit();
  expect(bookings()).toEqual([expect.objectContaining({ method: "momo", email: "" })]);
});

it.each(["momo", "card"])("%s: a malformed email keeps the red line and nothing is sent", async (method) => {
  pick(method);
  type("booking-email", "ama@gmail");
  await submit();
  expect(label()).toContain(MALFORMED);
  pick("momo");
  expect(label()).toContain(MALFORMED);
  expect(bookings()).toHaveLength(0);
});

it("card: optional too, an empty email goes through", async () => {
  pick("card");
  expect(label()).toBe("Email (optional)");
  expect(field("booking-email").props.required).toBeFalsy();
  await submit();
  expect(bookings()).toEqual([expect.objectContaining({ method: "card", email: "" })]);
});

it("the number is the first field, then name, email and guests", () => {
  const ids = form().map((el) => (el.type === "select" ? "guests" : el.props.id)).filter((id) => id && id !== "booking-checkout");
  expect(ids).toEqual(["booking-phone", "booking-name", "booking-email", "guests"]);
});

it("the country code still picks the payment method until the guest taps one", () => {
  const chosen = () => form().find((el) => el.props.name === "method" && el.props.checked)!.props.value;
  call(field("booking-phone"), "onCountryChange", "US");
  expect(chosen()).toBe("card");
  call(field("booking-phone"), "onCountryChange", "GH");
  expect(chosen()).toBe("momo");
  pick("card");
  call(field("booking-phone"), "onCountryChange", "GH");
  expect(chosen()).toBe("card");
});

it("the line under the number promises an email only when one is typed", () => {
  const hint = () => form().map((el) => text(el.props.children)).filter((t) => t.startsWith("We'll message")).at(-1);
  const HERE = "We'll message you here about your booking, and if a payment doesn't go through.";
  for (const method of ["card", "momo"]) {
    pick(method);
    type("booking-email", "  ");
    expect(hint()).toBe(HERE);
    type("booking-email", "ama@example.com");
    expect(hint()).toBe(`${HERE} We'll email you too.`);
  }
});

describe("the number is saved before any payment", () => {
  const phone = (value: string) => call(field("booking-phone"), "onChange", value);
  const blur = (to: unknown = null) =>
    call(form().find((el) => el.props.onBlur)!, "onBlur", { currentTarget: { contains: (n: unknown) => n === "country" }, relatedTarget: to });

  it("when the guest leaves the field, once, kept alive, with no Meta event", () => {
    const fbq = vi.fn();
    vi.stubGlobal("window", { fbq, location: { assign: vi.fn() } });
    blur("country"); // still in the field
    expect(saves()).toHaveLength(0);
    blur();
    blur();
    expect(saves()).toEqual([{ rooms: 3, checkIn: "2027-01-08", checkOut: "2027-01-10", phone: "+233241234567", name: "Ama Mensah", website: "", eventId: expect.stringMatching(/^START-[0-9A-Z]{6,20}$/) }]);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ keepalive: true });
    expect(fbq).not.toHaveBeenCalled();
  });

  it("2 seconds after the last key, not sooner", () => {
    vi.useFakeTimers();
    form();
    effects.at(-1)!();
    vi.advanceTimersByTime(1900);
    expect(saves()).toHaveLength(0);
    vi.advanceTimersByTime(200);
    expect(saves()).toHaveLength(1);
    vi.useRealTimers();
  });

  it("when pay is pressed with the name missing: saved, and no booking", async () => {
    type("booking-name", "");
    await submit();
    expect(saves()).toEqual([expect.objectContaining({ phone: "+233241234567", name: "" })]);
    expect(bookings()).toHaveLength(0);
  });

  it("a corrected number is sent again, a half-typed one never", async () => {
    blur();
    for (const half of ["+233 24", "+233 24 123 45", "+233 24 123 456", ""]) {
      phone(half);
      blur();
      type("booking-name", "");
      await submit();
    }
    phone("+233241234568");
    blur();
    expect(saves().map((s) => s.phone)).toEqual(["+233241234567", "+233241234568"]);
  });

  const trap = () => form().find((el) => el.props.tabIndex === -1)!;

  it("not for a bot that went into the hidden field and typed", async () => {
    const target = { value: "x" };
    vi.stubGlobal("document", { getElementById: () => null, activeElement: target });
    call(trap(), "onChange", { target });
    blur();
    await submit();
    expect(saves()).toHaveLength(0);
    expect(bookings()).toEqual([expect.objectContaining({ website: "x" })]); // the server refuses it
  });

  it("a phone's autofill fills the hidden field too, from outside: the number is saved and the guest goes on to payment", async () => {
    expect(trap().props.name).not.toMatch(/website|url|company|mail/i);
    call(trap(), "onChange", { target: { value: "https://ama.example" } });
    blur();
    await submit();
    expect(saves()).toEqual([expect.objectContaining({ phone: "+233241234567", website: "" })]);
    expect(bookings()).toEqual([expect.objectContaining({ phone: "+233241234567", website: "" })]);
    expect((window.location.assign as ReturnType<typeof vi.fn>).mock.calls).toEqual([["https://checkout.paystack.com/abc"]]);
  });

  it("a failed try is silent and goes again with the same id", async () => {
    phone("+233241234569");
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    blur();
    await new Promise((r) => setTimeout(r));
    fetchMock.mockResolvedValueOnce(new Response("", { status: 429 }));
    blur();
    await new Promise((r) => setTimeout(r));
    blur();
    blur();
    expect(saves()).toHaveLength(3);
    expect(new Set(saves().map((s) => s.eventId)).size).toBe(1);
    expect(form().filter((el) => el.props.role === "alert")).toHaveLength(0);
  });
});
