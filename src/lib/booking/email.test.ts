// The owner's booking email names the ad that brought the guest.

import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn(async (_msg: { to: string; subject: string; text: string }, _opts?: { idempotencyKey?: string }) => ({ error: null }));
vi.mock("resend", () => ({ Resend: class { emails = { send }; } }));

const { sendBookingEmails, sendLeadEmail } = await import("./email");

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

describe("owner Mobile Money request email", () => {
  const LEAD = {
    eventId: "LEAD-ABC123", name: "Ama Test", phone: "+233 24 123 4567", email: "ama@example.com", guests: 2,
    roomsLabel: "1 Room", checkIn: "2027-06-01", checkOut: "2027-06-03", totalGhs: 1400, source: "meta / couples",
  };

  it("goes to the booking recipient with the request in the subject", async () => {
    process.env.BOOKING_NOTIFY_EMAIL = "sink@example.com";
    await sendLeadEmail(LEAD, false);
    delete process.env.BOOKING_NOTIFY_EMAIL;
    const [msg] = send.mock.calls[0];
    expect(msg.to).toBe("sink@example.com");
    expect(msg.subject).toBe("New Mobile Money request: Ama Test, Tue, Jun 1, 2027 → Thu, Jun 3, 2027, 1 Room, GH₵1,400");
  });

  it("has a wa.me link to the guest with a reply filled in, guests, email and Source", async () => {
    await sendLeadEmail(LEAD, false);
    const { text } = send.mock.calls[0][0];
    const link = text.split("\n").find((l) => l.startsWith("https://wa.me/"))!;
    expect(link.startsWith("https://wa.me/233241234567?text=Hello%20Ama%20Test")).toBe(true);
    expect(decodeURIComponent(link)).toContain("1 Room, Tue, Jun 1, 2027 → Thu, Jun 3, 2027, GH₵1,400 by Mobile Money");
    expect(text).toContain("Guests: 2");
    expect(text).toContain("Phone: +233 24 123 4567");
    expect(text).toContain("Email: ama@example.com");
    expect(text).toContain("Source: meta / couples");
  });

  it("leaves out the email and Source lines when there are none, and marks test mode", async () => {
    await sendLeadEmail({ ...LEAD, email: "", source: "" }, true);
    const [msg] = send.mock.calls[0];
    expect(msg.subject.startsWith("[TEST] New Mobile Money request:")).toBe(true);
    expect(msg.text).not.toContain("Email:");
    expect(msg.text).not.toContain("Source:");
  });

  it("carries the event id as Resend's idempotency key, so one request is one email", async () => {
    await sendLeadEmail(LEAD, false);
    await sendLeadEmail(LEAD, false);
    expect(send.mock.calls.map((c) => c[1])).toEqual([{ idempotencyKey: "lead-LEAD-ABC123" }, { idempotencyKey: "lead-LEAD-ABC123" }]);
  });
});
