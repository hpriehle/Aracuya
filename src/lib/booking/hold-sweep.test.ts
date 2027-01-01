import { beforeEach, describe, expect, it, vi } from "vitest";

const list = vi.fn();
const del = vi.fn();
const get = vi.fn();
vi.mock("googleapis", () => ({
  google: {
    auth: { JWT: class {} },
    calendar: () => ({ events: { list, delete: del, get } }),
  },
}));

const event = (id: string, status: string, expiresAt: string, provider = "stripe") => ({
  id,
  extendedProperties: { private: { source: "aracuya-site", status, expiresAt, provider } },
});
const minutesFromNow = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

// The scheduled function Netlify runs every 5 minutes (netlify/functions/hold-sweep.mts).
const load = async () => (await import("../../../netlify/functions/hold-sweep.mjs")).default;

describe("scheduled hold sweep", () => {
  beforeEach(() => {
    vi.resetModules();
    list.mockReset();
    del.mockReset().mockResolvedValue({});
    // The sweep reads each hold again: unchanged since the list.
    get.mockReset().mockImplementation(async ({ eventId }) => ({ data: event(eventId, "hold", minutesFromNow(-1)) }));
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = "sa@example.com";
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = "key";
    process.env.GOOGLE_BOOKING_CALENDAR_ID = "cal";
    delete process.env.BOOKING_CALENDAR_MOCK;
  });

  it("deletes expired card and Mobile Money holds, never a live hold or a confirmed booking", async () => {
    list.mockResolvedValue({
      data: {
        items: [
          event("oldcard", "hold", minutesFromNow(-1)),
          event("oldmomo", "hold", minutesFromNow(-1), "momo"),
          event("oldpstack", "hold", minutesFromNow(-1), "paystack"),
          event("live", "hold", minutesFromNow(5), "momo"),
          event("paid", "confirmed", ""),
        ],
      },
    });
    await (await load())();
    expect(del.mock.calls.map(([a]) => a.eventId).sort()).toEqual(["oldcard", "oldmomo", "oldpstack"]);
  });

  it("is not skipped by the 5 minute throttle of the availability sweep", async () => {
    list.mockResolvedValue({ data: { items: [] } });
    const run = await load();
    const { sweepExpiredHolds } = await import("./calendar");
    await sweepExpiredHolds(); // an availability read just swept in this process
    await run();
    await run();
    expect(list).toHaveBeenCalledTimes(3);
  });

  it("is fine when another sweep already deleted the hold", async () => {
    list.mockResolvedValue({ data: { items: [event("gone1", "hold", minutesFromNow(-1))] } });
    del.mockRejectedValue(Object.assign(new Error("Resource has been deleted"), { code: 410 }));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await (await load())();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("does not throw when the calendar fails", async () => {
    list.mockRejectedValue(new Error("calendar down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect((await load())()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("does nothing on the mock calendar", async () => {
    process.env.BOOKING_CALENDAR_MOCK = "1";
    await (await load())();
    expect(list).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });

  it("runs every 5 minutes", async () => {
    const { config } = await import("../../../netlify/functions/hold-sweep.mjs");
    expect(config.schedule).toBe("*/5 * * * *");
  });
});
