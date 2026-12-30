// The report that makes Abeiku send the guest a WhatsApp right after the booking form.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BookingDetails } from "./calendar";

const waiting: Promise<unknown>[] = [];
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  after: (work: Promise<unknown>) => void waiting.push(work),
}));

const { buildFormMessage, greetingName, sendFormMessage, stayDates } = await import("./form-message");

const details: BookingDetails = {
  bookingId: "ARC-1A2B3C4D",
  rooms: 1,
  roomsLabel: "1 Room",
  checkIn: "2027-01-01",
  checkOut: "2027-01-03",
  guestName: "Isaac Mensah",
  guestEmail: "isaac@example.com",
  guestPhone: "+233 024 123 4567",
  guests: 2,
  totalGhs: 1400,
  provider: "paystack",
};

const fetchMock = vi.fn();
const logged = vi.fn();
/** Send and wait for the work handed to after(). */
async function send(d = details, test = false) {
  sendFormMessage(d, test);
  await Promise.all(waiting.splice(0));
}

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => Response.json({ sent: true }));
  logged.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(logged);
  vi.stubEnv("FORM_WHATSAPP", "on");
  vi.stubEnv("ABEIKU_REFERRAL_SECRET", "unit-secret");
  vi.stubEnv("ABEIKU_FORM_MESSAGE_URL", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("what is sent", () => {
  it("matches the approved message's example", () => {
    expect(buildFormMessage(details)).toEqual({
      booking_ref: "ARC-1A2B3C4D",
      phone: "233241234567",
      name: "Isaac",
      rooms: "1 Room",
      dates: "1 to 3 January",
      total: "GH₵1,400",
      link: "https://aracuya.com/pay/ARC-1A2B3C4D?s=1-270101-270103",
    });
    expect(buildFormMessage({ ...details, rooms: 3, roomsLabel: "Entire House" }).rooms).toBe("the Entire House");
  });

  it.each([
    ["2027-01-30", "2027-02-02", "30 January to 2 February"],
    ["2026-12-30", "2027-01-02", "30 December to 2 January"],
    ["2027-01-05", "2028-01-04", "5 January to 4 January"],
  ])("dates %s to %s", (a, b, text) => expect(stayDates(a, b)).toBe(text));

  it.each([
    ["  Isaac   Mensah", "Isaac"],
    ["Mr. Kofi Boateng", "Kofi"],
    ["Rev Dr Ama Owusu", "Ama"],
    ["Drew Barry", "Drew"],
    ["Zoë-Anne N'Dour", "Zoë-Anne"],
    ["K. Mensah", "there"],
    ["0241234567", "there"],
    ["https://spam.example", "there"],
    ["Mr", "there"],
    ["😀😀", "there"],
  ])("greets %j as %s", (typed, name) => expect(greetingName(typed)).toBe(name));
});

describe("sending", () => {
  it("posts once to Abeiku with the shared secret", async () => {
    await send();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://abeiku.com/api/public/referral/aracuya/form-message");
    expect(init.headers.Authorization).toBe("Bearer unit-secret");
    expect(JSON.parse(init.body)).toEqual(buildFormMessage(details));
    expect(logged).not.toHaveBeenCalled();
  });

  it("ABEIKU_FORM_MESSAGE_URL overrides the address", async () => {
    vi.stubEnv("ABEIKU_FORM_MESSAGE_URL", "http://127.0.0.1:9/x");
    await send();
    expect(fetchMock.mock.calls[0][0]).toBe("http://127.0.0.1:9/x");
  });

  it.each(["", "off", "true"])("FORM_WHATSAPP=%j sends nothing", async (value) => {
    vi.stubEnv("FORM_WHATSAPP", value);
    await send();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a test-mode payment sends nothing", async () => {
    await send(details, true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("a receiver in trouble", () => {
  /** Every log line, to prove the guest's phone and name stay out. */
  const log = () => logged.mock.calls.flat().map(String).join(" ");
  afterEach(() => expect(log()).not.toMatch(/Isaac|241234567|24 123/));

  it.each([
    ["a network error", () => Promise.reject(new TypeError("fetch failed"))],
    ["a 503", async () => new Response("Isaac 233241234567", { status: 503 })],
  ])("%s is tried once more, with the same booking_ref", async (_name, first) => {
    fetchMock.mockImplementationOnce(first);
    await send();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].body).toBe(fetchMock.mock.calls[0][1].body);
    expect(logged).not.toHaveBeenCalled();
  });

  it("down both times: two tries, one log line, no throw", async () => {
    fetchMock.mockImplementation(async () => new Response("Isaac", { status: 500 }));
    await send();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(log()).toBe("[form-whatsapp] not sent ARC-1A2B3C4D 500");
  });

  it("a refusal (4xx) is not tried again", async () => {
    fetchMock.mockImplementation(async () => new Response("Isaac", { status: 401 }));
    await send();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(log()).toContain("401");
  });

  it("sent: false is logged without the reason", async () => {
    fetchMock.mockImplementation(async () => Response.json({ sent: false, reason: "Isaac 233241234567" }));
    await send();
    expect(log()).toContain("sent: false");
  });

  it("silent: given up at the 4 s limit, no second try", async () => {
    const limit = AbortSignal.timeout(20);
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit);
    fetchMock.mockImplementation((_url, init) => new Promise((_ok, no) => init.signal.addEventListener("abort", () => no(init.signal.reason))));
    await send();
    expect(timeout).toHaveBeenCalledWith(4000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(log()).toContain("TimeoutError");
  });

  it("no secret: logged, nothing sent", async () => {
    vi.stubEnv("ABEIKU_REFERRAL_SECRET", "");
    await send();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(log()).toContain("ABEIKU_REFERRAL_SECRET");
  });
});
