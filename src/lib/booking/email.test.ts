// The owner's booking email names the ad that brought the guest.

import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn(async (_msg: { text: string }) => ({ error: null }));
vi.mock("resend", () => ({ Resend: class { emails = { send }; } }));

const { sendBookingEmails } = await import("./email");

const BOOKING = {
  bookingId: "ARC-1", roomsLabel: "1 Room", checkIn: "2027-04-05", checkOut: "2027-04-07",
  guests: "2", totalGhs: "1400", guestName: "Ama", guestEmail: "a@b.co", guestPhone: "+233", paymentRef: "pi_1",
};

beforeEach(() => {
  process.env.RESEND_API_KEY = "re_test";
  send.mockClear();
});

describe("owner booking email", () => {
  it("has a Source line from the ad click", async () => {
    await sendBookingEmails({ ...BOOKING, utm_source: "meta", utm_campaign: "siteboard-rounds", utm_content: "test-ad" }, "$117 USD by card", true);
    expect(send.mock.calls[0][0].text).toContain("Source: meta / siteboard-rounds / test-ad");
  });

  it("has no Source line without one", async () => {
    await sendBookingEmails(BOOKING, "$117 USD by card", true);
    expect(send.mock.calls[0][0].text).not.toContain("Source:");
  });
});
