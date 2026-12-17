import { beforeEach, describe, expect, it, vi } from "vitest";

const list = vi.fn();
const del = vi.fn();
vi.mock("googleapis", () => ({
  google: {
    auth: { JWT: class {} },
    calendar: () => ({ events: { list, delete: del } }),
  },
}));

const NOW = Date.parse("2026-12-17T12:00:00Z");
const holdEvent = (id: string, expiresAt: string) => ({
  id,
  extendedProperties: { private: { source: "aracuya-site", status: "hold", expiresAt } },
});

describe("sweepExpiredHolds", () => {
  beforeEach(() => {
    vi.resetModules();
    list.mockReset();
    del.mockReset();
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = "sa@example.com";
    process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = "key";
    process.env.GOOGLE_BOOKING_CALENDAR_ID = "cal";
    delete process.env.BOOKING_CALENDAR_MOCK;
  });

  it("deletes only expired site holds, at most every 5 minutes", async () => {
    list.mockResolvedValue({
      data: {
        items: [
          holdEvent("old", "2026-12-17T11:00:00Z"),
          holdEvent("live", "2026-12-17T12:20:00Z"),
          { id: "paid", extendedProperties: { private: { source: "aracuya-site", status: "confirmed" } } },
        ],
      },
    });
    del.mockResolvedValue({});
    const { sweepExpiredHolds } = await import("./calendar");

    await sweepExpiredHolds(NOW);
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ privateExtendedProperty: ["source=aracuya-site", "status=hold"] })
    );
    expect(del.mock.calls.map(([a]) => a.eventId)).toEqual(["old"]);

    await sweepExpiredHolds(NOW + 60_000); // throttled
    expect(list).toHaveBeenCalledTimes(1);
    await sweepExpiredHolds(NOW + 5 * 60_000);
    expect(list).toHaveBeenCalledTimes(2);
  });
});
