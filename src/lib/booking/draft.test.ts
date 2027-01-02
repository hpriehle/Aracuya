// What a guest typed is still in the form when they come back to it: the storage, and the form that uses it.

import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rooms } from "@/data/rooms";

// No DOM here, as in BookingCheckout.email.test.ts: components are called as functions, their states kept per component.
let current: { states: unknown[]; next: number };
let effects: (() => void)[] = [];
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const own = current;
    const i = own.next++;
    if (i === own.states.length) own.states.push(typeof initial === "function" ? initial() : initial);
    return [own.states[i], (v: unknown) => void (own.states[i] = typeof v === "function" ? v(own.states[i]) : v)];
  },
  useEffect: (run: () => void) => void effects.push(run),
  useMemo: (make: () => unknown) => make(),
  useRef: (value: unknown) => ({ current: value }),
}));
vi.mock("@/context/CurrencyContext", () => ({ useCurrency: () => ({ formatPrice: String, rate: 11.6, currency: "GHS" }) }));
vi.mock("@/components/price/tiers", () => ({ usePriceTag: () => "" }));
vi.stubEnv("NEXT_PUBLIC_PAYSTACK", "on"); // read when the module loads
const { BookingCheckout } = await import("@/components/ui/BookingCheckout");
const { PhoneInput } = await import("@/components/ui/PhoneInput");
const { clearDraft, readDraft, writeDraft } = await import("./draft");

const KEY = "aracuya_form_draft";
const tierOf = (n: number) => rooms[0].pricingTiers.find((t) => t.rooms === n)!;

type Props = Record<string, unknown> & { children?: ReactNode };
type El = ReactElement<Props>;
const all = (node: ReactNode): El[] =>
  Children.toArray(node).flatMap((el) => (isValidElement(el) ? [el as El, ...all((el as El).props.children)] : []));

/** A form the guest just opened: fresh component state, whatever the tab has stored. */
function open(roomCount = 3, stay = { checkIn: "2027-01-08", checkOut: "2027-01-10" }) {
  const own = { states: [] as unknown[], next: 0 };
  const phoneOwn = { states: [] as unknown[], next: 0 };
  const form = () => {
    Object.assign(own, { next: 0 });
    current = own;
    effects = [];
    return all(BookingCheckout({ variant: "light", tier: tierOf(roomCount), ...stay, nights: 2, whatsappUrl: "https://wa.me/1", onBack() {}, onWhatsAppSent() {} }));
  };
  const phone = () => {
    const props = form().find((el) => el.props.id === "booking-phone")!.props;
    Object.assign(phoneOwn, { next: 0 });
    current = phoneOwn;
    return all(PhoneInput(props as unknown as Parameters<typeof PhoneInput>[0]));
  };
  const change = (el: El, value: string) => {
    (el.props.onChange as (e: unknown) => void)({ target: { value } });
    form();
    effects.forEach((run) => run()); // what React does after the change
  };
  const byId = (id: string) => form().find((el) => el.props.id === id)!;
  const methods = () => form().filter((el) => el.props.name === "method");
  form();
  effects.forEach((run) => run());
  return {
    type: (id: string, value: string) => change(byId(id), value),
    number: (value: string) => change(phone().find((el) => el.type === "input")!, value),
    country: (value: string) => change(phone().find((el) => el.type === "select")!, value),
    guests: (value: number) => change(form().find((el) => el.type === "select")!, String(value)),
    tap: (method: string) => change(methods().find((el) => el.props.value === method)!, method),
    submit: () => (form()[0].props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} }),
    alerts: () => form().filter((el) => el.props.role === "alert").map((el) => el.props.children),
    shows: () => ({
      country: phone().find((el) => el.type === "select")!.props.value,
      number: phone().find((el) => el.type === "input")!.props.value,
      name: byId("booking-name").props.value,
      email: byId("booking-email").props.value,
      guests: form().find((el) => el.type === "select")!.props.value,
      method: methods().find((el) => el.props.checked)!.props.value,
      first: methods()[0].props.value,
    }),
  };
}

const EMPTY = { country: "GH", number: "", name: "", email: "", guests: 2, method: "momo", first: "momo" };
const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({ url: "https://checkout.paystack.com/abc" }));
const sent = (to: string) =>
  (fetchMock.mock.calls as [string, RequestInit][]).filter(([path]) => path === to).map(([, init]) => JSON.parse(init.body as string));
const numberSaves = () => sent("/api/booking/lead").filter((b) => b.phone);

let stored: Map<string, string>;
const RealFormat = Intl.DateTimeFormat;
const timezone = (timeZone: string) =>
  void vi.spyOn(Intl, "DateTimeFormat").mockImplementation(() => new RealFormat("en-US", { timeZone }));
const focus = vi.fn();
const scrollIntoView = vi.fn();

beforeEach(() => {
  vi.restoreAllMocks();
  vi.useFakeTimers();
  timezone("Africa/Accra");
  fetchMock.mockClear();
  focus.mockClear();
  scrollIntoView.mockClear();
  stored = new Map();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("document", { getElementById: () => ({ focus, scrollIntoView }) });
  vi.stubGlobal("window", { location: { assign: vi.fn() } });
  return () => vi.useRealTimers();
});

describe("the form", () => {
  it("opens as today without a draft", () => {
    expect(open().shows()).toEqual(EMPTY);
    timezone("America/New_York");
    stored.clear();
    expect(open().shows()).toEqual({ ...EMPTY, method: "card", first: "card" });
  });

  it("has everything back when it is opened again", () => {
    const form = open();
    form.country("US");
    form.number("415 555 2671");
    form.type("booking-name", "Ama Mensah");
    form.type("booking-email", "ama@example.com");
    form.guests(5);
    form.tap("momo");
    const typed = { country: "US", number: "415 555 2671", name: "Ama Mensah", email: "ama@example.com", guests: 5, method: "momo", first: "card" };
    expect(form.shows()).toEqual(typed);
    expect(open().shows()).toEqual(typed);
    expect(open().shows()).toEqual(typed); // and a third time
  });

  it("no method tapped: today's country rule decides, by the country picked or else the timezone", () => {
    const form = open();
    form.type("booking-name", "Ama");
    expect(open().shows().method).toBe("momo");
    form.country("US");
    expect(open().shows()).toMatchObject({ method: "card", first: "card" });
    stored.clear();
    timezone("America/New_York");
    open().number("024 123 4567"); // the field's own Ghana, not picked
    expect(open().shows()).toMatchObject({ country: "GH", method: "card", first: "card" });
  });

  it("a tapped method survives a later change of country", () => {
    open().tap("card");
    const again = open();
    again.country("GH");
    expect(again.shows().method).toBe("card");
  });

  it.each(["+44 7911 123456", "0044 7911 123456"])("a number with its own code (%s) sets the country, the payment method and what is sent", async (typed) => {
    const form = open();
    form.number(typed);
    expect(form.shows()).toMatchObject({ country: "GB", number: typed, method: "card", first: "card" });
    form.type("booking-name", "Ama");
    await form.submit();
    expect(sent("/api/booking")[0]).toMatchObject({ phone: "+44 7911 123456", method: "card" });
    expect(open().shows()).toMatchObject({ country: "GB", number: typed, method: "card" }); // and it is kept
  });

  it.each(["+233 24 123 4567", "233 24 123 4567", "024 123 4567"])("a Ghana number (%s) stays Ghana and is sent whole", async (typed) => {
    const form = open();
    form.number(typed);
    expect(form.shows()).toMatchObject({ country: "GH", method: "momo", first: "momo" });
    form.type("booking-name", "Ama");
    await form.submit();
    expect(sent("/api/booking")[0]).toMatchObject({ phone: "+233 24 123 4567", method: "momo" });
  });

  it("back to Ghana, by the list or by the number, puts Mobile Money back; a tapped method stays", () => {
    const form = open();
    form.country("AM");
    expect(form.shows()).toMatchObject({ country: "AM", method: "card", first: "card" });
    form.country("GH");
    expect(form.shows()).toMatchObject({ country: "GH", method: "momo", first: "momo" });
    form.number("+374 91 234567");
    expect(form.shows()).toMatchObject({ country: "AM", method: "card" });
    form.number("+233 24 123 4567");
    expect(form.shows()).toMatchObject({ country: "GH", method: "momo" });
    form.tap("momo");
    form.number("+44 7911 123456");
    expect(form.shows()).toMatchObject({ country: "GB", method: "momo", first: "card" });
  });

  it.each([
    ["erased and typed again", ["+44", "", "0241234567"]],
    ["replaced in one step, as autofill does", ["+44 7911 123456", "0241234567"]],
  ])("a country that came from a typed code goes when the code does (%s): a Ghana number is sent as one", async (_how, typed) => {
    const form = open();
    for (const value of typed) form.number(value);
    expect(form.shows()).toMatchObject({ country: "GH", method: "momo", first: "momo" });
    form.type("booking-name", "Ama");
    await form.submit();
    expect(numberSaves().at(-1)).toMatchObject({ phone: "+233 24 123 4567" });
    expect(sent("/api/booking")[0]).toMatchObject({ phone: "+233 24 123 4567", method: "momo" });
  });

  it("a country picked from the list stays when a typed code comes and goes; a tapped method stays too", () => {
    const form = open();
    form.country("US");
    form.number("+44 7911 123456");
    expect(form.shows().country).toBe("GB");
    form.number("415 555 2671");
    expect(form.shows()).toMatchObject({ country: "US", method: "card" });
    const tapped = open();
    tapped.country("GH");
    tapped.tap("card");
    tapped.number("+44");
    tapped.number("024 123 4567");
    expect(tapped.shows()).toMatchObject({ country: "GH", method: "card" });
  });

  it("+447911… typed key by key switches and stays switched, also when the details come back", () => {
    const form = open();
    const shown: string[] = [];
    for (let i = 1; i <= "+447911123456".length; i++) {
      form.number("+447911123456".slice(0, i));
      shown.push(form.shows().country as string);
    }
    expect(shown).toEqual(["GH", "GH", ...Array(11).fill("GB")]);
    const again = open();
    expect(again.shows()).toMatchObject({ country: "GB", number: "+447911123456", method: "card" });
    again.number("+447911123457"); // edited: still its own country
    expect(again.shows().country).toBe("GB");
    again.number("024 123 4567"); // the code erased after coming back
    expect(again.shows()).toMatchObject({ country: "GH", method: "momo" });
  });

  it("guests above the room's maximum is cut to it", () => {
    open(3).guests(6);
    expect(open(1).shows().guests).toBe(2);
  });

  it("a restored number is sent as if typed", async () => {
    const form = open();
    form.number("024 123 4567");
    form.type("booking-name", "Ama");
    await open().submit();
    expect(sent("/api/booking")).toEqual([expect.objectContaining({ phone: "+233 24 123 4567", name: "Ama" })]);
  });

  it("a restored wrong number shows no line and moves nothing until the guest presses pay", async () => {
    const form = open();
    form.number("024 123 456");
    form.type("booking-name", "Ama");
    const again = open();
    vi.advanceTimersByTime(5000);
    expect(again.alerts()).toEqual([]);
    expect(focus).not.toHaveBeenCalled();
    expect(scrollIntoView).not.toHaveBeenCalled();
    await again.submit();
    expect(again.alerts()).toEqual(["This number has 9 digits. Ghana numbers have 10, like 024 123 4567."]);
    expect(sent("/api/booking")).toEqual([]);
  });

  it("the number reaches the team once per stay, also when it is restored", () => {
    open().number("024 123 4567");
    vi.advanceTimersByTime(5000);
    expect(numberSaves()).toHaveLength(1);
    open();
    vi.advanceTimersByTime(5000);
    expect(numberSaves()).toHaveLength(1);
    open(3, { checkIn: "2027-01-15", checkOut: "2027-01-17" });
    vi.advanceTimersByTime(5000);
    expect(numberSaves().map((b) => b.checkIn)).toEqual(["2027-01-08", "2027-01-15"]);
  });

  it("storage that throws gives today's empty form", () => {
    const fail = () => {
      throw new DOMException("denied", "SecurityError");
    };
    vi.stubGlobal("sessionStorage", { getItem: fail, setItem: fail, removeItem: fail });
    open().type("booking-name", "Ama");
    expect(open().shows()).toEqual(EMPTY);
    expect(clearDraft).not.toThrow();
  });

  it.each(["{", "null", "7", '"x"', "[]", '{"country":"constructor","national":5,"name":{},"email":null,"guests":"3","method":"cash"}', '{"guests":-1}', '{"guests":1.5}'])(
    "storage that holds %s gives today's empty form",
    (rubbish) => {
      stored.set(KEY, rubbish);
      expect(open().shows()).toEqual(EMPTY);
    }
  );
});

it("clearDraft forgets what was written", () => {
  writeDraft({ name: "Ama" });
  expect(readDraft().name).toBe("Ama");
  clearDraft();
  expect(stored.size).toBe(0);
  expect(readDraft().name).toBeUndefined();
});
