import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Calendar, restartMessage, startMonth } from "./Calendar";

// No DOM here: Calendar's states in render order (year, month, nights, selecting check-out, line), kept between renders.
let states: unknown[] = [];
let at = 0;
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = at++;
    if (!(i in states)) states[i] = typeof initial === "function" ? initial() : initial;
    return [states[i], (next: unknown) => (states[i] = typeof next === "function" ? next(states[i]) : next)];
  },
  useMemo: (make: () => unknown) => make(),
  useCallback: (fn: unknown) => fn,
  useEffect: () => {},
}));

const nov2026 = new Date(2026, 10, 19);

describe("startMonth", () => {
  it("opens on the current month by default", () => {
    expect(startMonth(undefined, nov2026)).toEqual({ year: 2026, month: 10 });
  });
  it("opens on the given month when it is ahead", () => {
    expect(startMonth("2026-12", nov2026)).toEqual({ year: 2026, month: 11 });
  });
  it("falls back to the current month once the given month has passed", () => {
    expect(startMonth("2026-12", new Date(2027, 0, 5))).toEqual({ year: 2027, month: 0 });
  });
});

describe("the month it opens on", () => {
  afterEach(() => void vi.useRealTimers());

  type El = ReactElement<{ children?: ReactNode; disabled?: boolean; onClick?: () => void; "aria-label"?: string }>;
  function open(today: Date, props: { checkIn?: string; checkOut?: string; initialMonth?: string } = {}) {
    vi.useFakeTimers({ now: today });
    states = [];
    const back = () => {
      at = 0;
      const tree = Calendar({
        checkIn: "",
        checkOut: "",
        onSelectCheckIn: () => {},
        onSelectCheckOut: () => {},
        onClose: () => {},
        ...props,
      });
      const all = (node: ReactNode): El[] =>
        Children.toArray(node).flatMap((el) => (isValidElement(el) ? [el as El, ...all((el as El).props.children)] : []));
      return all(tree).find((el) => el.props["aria-label"] === "Previous month")!.props;
    };
    back();
    return { shown: () => `${states[0]}-${Number(states[1]) + 1}`, back };
  }

  it.each([
    ["28 Dec", new Date(2026, 11, 28, 23, 59), "2026-12"],
    ["29 Dec", new Date(2026, 11, 29), "2027-1"],
    ["31 Dec", new Date(2026, 11, 31, 23, 59), "2027-1"],
    ["15 Jan", new Date(2027, 0, 15), "2027-1"],
    ["28 Jan", new Date(2027, 0, 28), "2027-1"],
    ["29 Jan", new Date(2027, 0, 29), "2027-2"],
    ["25 Feb", new Date(2027, 1, 25), "2027-2"],
    ["26 Feb", new Date(2027, 1, 26), "2027-3"],
    ["26 Feb of a leap year", new Date(2028, 1, 26), "2028-2"],
    ["27 Feb of a leap year", new Date(2028, 1, 27), "2028-3"],
    ["27 Apr", new Date(2027, 3, 27), "2027-4"],
    ["28 Apr", new Date(2027, 3, 28), "2027-5"],
  ])("%s", (_, today, month) => {
    expect(open(today).shown()).toBe(month);
  });

  it("the back arrow goes to the current month and no further", () => {
    const { shown, back } = open(new Date(2026, 11, 31, 12));
    expect(back().disabled).toBe(false);
    back().onClick!();
    expect(shown()).toBe("2026-12");
    expect(back().disabled).toBe(true);
  });

  it("a later initialMonth wins, the current or a past one does not", () => {
    const dec31 = new Date(2026, 11, 31, 12);
    expect(open(dec31, { initialMonth: "2027-03" }).shown()).toBe("2027-3");
    expect(open(dec31, { initialMonth: "2027-01" }).shown()).toBe("2027-1");
    expect(open(dec31, { initialMonth: "2026-12" }).shown()).toBe("2027-1");
    expect(open(dec31, { initialMonth: "2026-11" }).shown()).toBe("2027-1");
  });

  it("with an arrival picked it opens where it did", () => {
    const dec29 = new Date(2026, 11, 29, 12);
    expect(open(dec29, { checkIn: "2026-12-29", initialMonth: "2026-12" }).shown()).toBe("2026-12");
    expect(open(dec29, { checkIn: "2027-02-05", initialMonth: "2027-02" }).shown()).toBe("2027-2");
    expect(open(dec29, { checkIn: "2026-12-29", checkOut: "2026-12-30" }).shown()).toBe("2026-12");
  });

  it.each([
    ["31 Dec, 2-4 Jan", new Date(2026, 11, 31, 12), "2027-01-02", "2027-01-04", "2027-1"],
    ["31 Dec, 31 Dec-2 Jan", new Date(2026, 11, 31, 12), "2026-12-31", "2027-01-02", "2026-12"],
    ["15 Jan, 12-14 Feb", new Date(2027, 0, 15), "2027-02-12", "2027-02-14", "2027-2"],
    ["15 Jan, a stay already over", new Date(2027, 0, 15), "2026-12-20", "2026-12-22", "2027-1"],
    ["15 Jan, a stay that began last month", new Date(2027, 0, 15), "2026-12-30", "2027-01-20", "2027-1"],
    ["31 Dec, an arrival in the past", new Date(2026, 11, 31, 12), "2026-11-28", "2026-11-30", "2026-12"],
  ])("with both dates picked it opens on the arrival's month: %s", (_, today, checkIn, checkOut, month) => {
    expect(open(today, { checkIn, checkOut }).shown()).toBe(month);
    expect(open(today, { checkIn, checkOut, initialMonth: "2027-06" }).shown()).toBe(month);
  });

  it("from a picked stay the back arrow goes to the current month and no further", () => {
    const { shown, back } = open(new Date(2026, 11, 31, 12), { checkIn: "2027-02-12", checkOut: "2027-02-14" });
    back().onClick!();
    expect(shown()).toBe("2027-1");
    back().onClick!();
    expect(shown()).toBe("2026-12");
    expect(back().disabled).toBe(true);
  });
});

describe("restartMessage", () => {
  it("names one booked night and the new arrival", () => {
    expect(restartMessage({ "2027-01-11": 0 }, "2027-01-05", "2027-02-12", 1)).toBe(
      "11 Jan is booked, so your stay now starts 12 Feb. Tap the day you leave."
    );
  });
  it("names a run of booked nights", () => {
    const nights = { "2026-12-26": 0, "2026-12-27": 0, "2026-12-28": 0 };
    expect(restartMessage(nights, "2026-12-25", "2026-12-31", 1)).toBe(
      "26–28 Dec are booked, so your stay now starts 31 Dec. Tap the day you leave."
    );
  });
  it("is empty when every night has room", () => {
    expect(restartMessage({ "2026-12-26": 1 }, "2026-12-25", "2026-12-31", 1)).toBe("");
  });
});

describe("taps", () => {
  let checkIn = "";
  let checkOut = "";
  let closed = 0;
  let roomsNeeded = 1;

  function render() {
    at = 0;
    const tree = Calendar({
      checkIn,
      checkOut,
      roomsNeeded,
      onSelectCheckIn: (d) => (checkIn = d),
      onSelectCheckOut: (d) => (checkOut = d),
      onClose: () => closed++,
    });
    type El = ReactElement<{ children?: ReactNode; role?: string; disabled?: boolean; onClick?: () => void; "aria-label"?: string }>;
    const all = (node: ReactNode): El[] =>
      Children.toArray(node).flatMap((el) => (isValidElement(el) ? [el as El, ...all((el as El).props.children)] : []));
    return all(tree);
  }
  /** Taps a day of the shown month like a browser: a disabled one does nothing. */
  function tap(date: string) {
    const [y, m, d] = date.split("-").map(Number);
    [states[0], states[1]] = [y, m - 1];
    const button = render().find((el) => new RegExp(`^\\w+ ${d}, ${y}`).test(el.props["aria-label"] ?? ""))!;
    if (!button.props.disabled) button.props.onClick!();
    return { stay: [checkIn, checkOut], disabled: !!button.props.disabled };
  }
  const line = (role: string) => render().find((el) => el.props.role === role)?.props.children;
  const selected = () => render().flatMap((el) => /^(.*) \(selected\)$/.exec(el.props["aria-label"] ?? "")?.[1] ?? []);

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
    states = [2027, 0, { "2027-01-11": 0, "2027-01-20": 1 }];
    checkIn = checkOut = "";
    closed = 0;
    roomsNeeded = 1;
  });
  afterEach(() => void vi.useRealTimers());

  it("an open day past a booked night becomes the arrival, says why, and the next tap completes the stay", () => {
    tap("2027-01-05");
    expect(tap("2027-02-12").stay).toEqual(["2027-02-12", ""]);
    expect(selected()).toEqual(["February 12, 2027"]);
    expect(line("alert")).toBe("11 Jan is booked, so your stay now starts 12 Feb. Tap the day you leave.");
    expect(line("status")).toBe("Now tap the day you leave");
    expect(closed).toBe(0);
    expect(tap("2027-02-14").stay).toEqual(["2027-02-12", "2027-02-14"]);
    expect(closed).toBe(1);
    expect(line("alert")).toBeUndefined();
  });

  it("the arrival tapped again is cleared, and the next tap picks a new one", () => {
    tap("2027-01-05");
    expect(tap("2027-01-05").stay).toEqual(["", ""]);
    expect(selected()).toEqual([]);
    expect(line("status")).toBe("Select check-in date");
    expect(tap("2027-01-07").stay).toEqual(["2027-01-07", ""]);
  });

  it("never crosses a booked night: no day after it completes the stay, the booked day itself can be the leaving day", () => {
    for (let day = 12; day <= 31; day++) {
      checkIn = checkOut = "";
      states[3] = false;
      tap("2027-01-10");
      expect(tap(`2027-01-${day}`).stay).toEqual([`2027-01-${day}`, ""]);
    }
    checkIn = "2027-01-10";
    expect(tap("2027-01-11").stay).toEqual(["2027-01-10", "2027-01-11"]);
  });

  it("a booked day past another booked night, and a past day, stay untappable", () => {
    states[2] = { "2027-01-11": 0, "2027-01-15": 0 };
    tap("2027-01-05");
    expect(tap("2027-01-15")).toEqual({ stay: ["2027-01-05", ""], disabled: true });
    expect(tap("2026-12-30")).toEqual({ stay: ["2027-01-05", ""], disabled: true });
  });

  it("an open day before the arrival starts over there, without a line", () => {
    tap("2027-01-08");
    expect(tap("2027-01-06").stay).toEqual(["2027-01-06", ""]);
    expect(line("alert")).toBeUndefined();
  });

  it("2 Rooms: a night with one room left counts as booked", () => {
    roomsNeeded = 2;
    tap("2027-01-18");
    expect(tap("2027-01-22").stay).toEqual(["2027-01-22", ""]);
    roomsNeeded = 1;
    checkIn = "2027-01-18";
    expect(tap("2027-01-22").stay).toEqual(["2027-01-18", "2027-01-22"]);
  });
});
