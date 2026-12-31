// Owner alerts go to the Siteboard inbox; the email (which names the ad that brought the guest) is the backup.

import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn(async (_msg: { to: string; subject: string; text: string }, _opts?: { idempotencyKey?: string }) => ({ error: null }));
vi.mock("resend", () => ({ Resend: class { emails = { send }; } }));

// Never the real hub: every test's fetch is this stub. By default the hub is down, so the backup email goes out.
const hub = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response("down", { status: 503 }));
vi.stubGlobal("fetch", hub);
const hubBody = (call = 0) => JSON.parse(hub.mock.calls[call][1]!.body as string);

const { sendBookingEmails, sendLeadEmail, sendOwnerAlert, sendStartedAlert } = await import("./email");

const BOOKING = {
  bookingId: "ARC-1", roomsLabel: "1 Room", checkIn: "2027-04-05", checkOut: "2027-04-07",
  guests: "2", totalGhs: "1400", guestName: "Ama", guestEmail: "a@b.co", guestPhone: "+233", paymentRef: "pi_1",
};

beforeEach(() => {
  process.env.RESEND_API_KEY = "re_test";
  process.env.HUB_INGEST_TOKEN = "hub_test";
  send.mockClear();
  hub.mockClear();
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

describe("owner alerts in the Siteboard inbox", () => {
  const LEAD = {
    eventId: "LEAD-ABC123", name: "Ama Test", phone: "+233 24 123 4567", email: "ama@example.com", guests: 2,
    roomsLabel: "1 Room", checkIn: "2027-06-01", checkOut: "2027-06-03", totalGhs: 1400, source: "meta / couples",
  };
  const ok = () => hub.mockImplementation(async () => new Response("{}"));
  const down = () => hub.mockImplementation(async () => new Response("down", { status: 503 }));

  it("a Mobile Money request lands under the guest's name with the full phone, and no email goes out", async () => {
    ok();
    await sendLeadEmail(LEAD, false);
    down();
    expect(send).not.toHaveBeenCalled();
    expect(hub.mock.calls[0][0]).toBe("https://hub.clntacq.com/api/ingest/lead");
    expect((hub.mock.calls[0][1]!.headers as Record<string, string>).Authorization).toBe("Bearer hub_test");
    const body = hubBody();
    expect(body).toMatchObject({
      site: "aracuya", external_id: "LEAD-ABC123", name: "Ama Test", phone: "+233241234567", email: "ama@example.com", page: "/reserve", is_test: false,
    });
    for (const part of [
      "New Mobile Money request: Ama Test", "https://wa.me/233241234567?text=Hello%20Ama%20Test",
      "Stay: Tue, Jun 1, 2027 → Thu, Jun 3, 2027", "Rooms: 1 Room", "Guests: 2", "Total: GH₵1,400 (not paid)", "Source: meta / couples",
    ]) expect(body.message).toContain(part);
  });

  it("a number typed in the form lands as started, not paid, with no name yet; the backup email says the same", async () => {
    const { email: _email, guests: _guests, ...lead } = { ...LEAD, eventId: "START-ABC123", name: "" };
    ok();
    await sendStartedAlert(lead, true);
    down();
    expect(send).not.toHaveBeenCalled();
    const body = hubBody();
    expect(body).toMatchObject({ external_id: "START-ABC123", name: "", phone: "+233241234567", page: "/reserve", is_test: true });
    expect(body).not.toHaveProperty("email");
    for (const part of [
      "Started booking, not paid yet: +233 24 123 4567", "Stay: Tue, Jun 1, 2027 → Thu, Jun 3, 2027", "Rooms: 1 Room",
      "Total: GH₵1,400 (not paid)", "https://wa.me/233241234567?text=Hello%2C%20this%20is%20Aracuya",
    ]) expect(body.message).toContain(part);
    expect(body.message).not.toMatch(/Guest:|Email:/);

    vi.spyOn(console, "error").mockImplementation(() => {});
    await sendStartedAlert({ ...lead, name: "Ama Test" }, false);
    expect(send.mock.calls[0][0].subject).toMatch(/^Started booking, not paid yet: Ama Test, /);
    expect(send.mock.calls[0][1]).toEqual({ idempotencyKey: "started-START-ABC123" });
  });

  it("a paid booking lands under its booking id, marked as a test in test mode", async () => {
    ok();
    await sendBookingEmails({ ...BOOKING, guestPhone: "+233 24 123 4567", utm_source: "meta" }, "$117 USD by card", true);
    await sendBookingEmails({ ...BOOKING, guestPhone: "+233 24 123 4567" }, "$117 USD by card", false);
    down();
    expect(send).not.toHaveBeenCalled();
    expect(hubBody(0)).toMatchObject({ external_id: "ARC-1", name: "Ama", phone: "+233241234567", email: "a@b.co", is_test: true });
    expect(hubBody(0).message).toContain("Total: GH₵1,400 (paid $117 USD by card)");
    expect(hubBody(0).message).toContain("Source: meta");
    expect(hubBody(1).is_test).toBe(false);
  });

  it("a retry carries the same id, so the hub keeps one lead", async () => {
    ok();
    await sendLeadEmail(LEAD, false);
    await sendLeadEmail(LEAD, false);
    down();
    expect([hubBody(0).external_id, hubBody(1).external_id]).toEqual(["LEAD-ABC123", "LEAD-ABC123"]);
  });

  it("an owner alert lands under the guest too", async () => {
    ok();
    await sendOwnerAlert("paid booking ARC-1 has no calendar hold", ["Check the calendar."], { externalId: "no-hold-ARC-1", name: "Ama", phone: "+233241234567", isTest: true });
    down();
    expect(send).not.toHaveBeenCalled();
    expect(hubBody()).toMatchObject({ external_id: "no-hold-ARC-1", name: "Ama", is_test: true, message: "ACTION NEEDED: paid booking ARC-1 has no calendar hold\n\nCheck the calendar." });
  });

  it("the backup email goes out when the hub refuses, cannot be reached, or has no token, and nothing throws", async () => {
    await sendLeadEmail(LEAD, false);
    hub.mockRejectedValueOnce(new Error("timeout"));
    await sendBookingEmails(BOOKING, "$117 USD by card", false);
    delete process.env.HUB_INGEST_TOKEN;
    await sendOwnerAlert("x", ["y"], { name: "Ama" });
    expect(hub).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map((c) => c[0].subject)).toEqual([
      expect.stringContaining("New Mobile Money request"), expect.stringContaining("New booking"), "ACTION NEEDED: x",
    ]);
    expect(send.mock.calls[0][0].to).toBe("harrison@riehle.co");
  });
});
