// The contact form's alert: Siteboard first, the email only as the backup or for a message Siteboard would cut.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const send = vi.fn(async (_msg: { html: string; replyTo?: string }) => ({ data: { id: "mail_1" }, error: null }));
vi.mock("resend", () => ({ Resend: class { emails = { send }; } }));

const sendToHub = vi.fn(async (_lead: { message: string; isTest?: boolean }) => {});
vi.mock("@/lib/booking/email", () => ({ sendToHub }));
const isStripeTestMode = vi.fn(() => false);
vi.mock("@/lib/payments/stripe", () => ({ isStripeTestMode }));

const { POST } = await import("./route");

let ip = 0;
const ghl = vi.fn(async (_url: string, _init: { body: string }) => Response.json({ contact: { id: "contact_1" } }));
const post = (message: string, extra: object = {}) =>
  POST(new NextRequest("https://aracuya.com/api/contact", {
    method: "POST",
    headers: { "x-forwarded-for": `10.1.0.${++ip}` },
    body: JSON.stringify({ name: "Ama Test", email: "ama@example.com", phone: "+233 24 123 4567", subject: "A question", message, _t: String(Date.now() - 10_000), ...extra }),
  }));

beforeEach(() => {
  send.mockClear();
  ghl.mockClear();
  vi.stubGlobal("fetch", ghl);
  vi.stubEnv("GHL_API_TOKEN", "t");
  vi.stubEnv("GHL_LOCATION_ID", "loc");
  sendToHub.mockClear();
});

describe("POST /api/contact", () => {
  it("goes to Siteboard with no email, and is not a test on live keys", async () => {
    expect((await post("Is the villa free in June?")).status).toBe(200);
    expect(sendToHub.mock.calls[0][0]).toMatchObject({ name: "Ama Test", message: "A question\n\nIs the villa free in June?", page: "/contact", isTest: false });
    expect(send).not.toHaveBeenCalled();
  });

  it("is marked as a test on Stripe test keys", async () => {
    isStripeTestMode.mockReturnValueOnce(true);
    await post("Is the villa free in June?");
    expect(sendToHub.mock.calls[0][0].isTest).toBe(true);
  });

  it("also emails a message longer than Siteboard keeps, in full", async () => {
    const long = "x".repeat(2400) + " END-MARKER";
    expect((await post(long)).status).toBe(200);
    expect(sendToHub).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].html).toContain("END-MARKER");
  });

  it("emails the enquiry when Siteboard fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    sendToHub.mockRejectedValueOnce(new Error("hub 503"));
    expect((await post("Is the villa free in June?")).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([{ email: "" }, { email: undefined }, { email: null }, { email: "  " }])("works without an email (%o), also in the backup", async (none) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    sendToHub.mockRejectedValueOnce(new Error("hub 503"));
    expect((await post("Is the villa free in June?", none)).status).toBe(200);
    expect(JSON.parse(ghl.mock.calls[0][1].body)).toMatchObject({ phone: "+233 24 123 4567" });
    expect(JSON.parse(ghl.mock.calls[0][1].body)).not.toHaveProperty("email");
    expect(sendToHub.mock.calls[0][0]).toMatchObject({ email: "", phone: "+233 24 123 4567" });
    expect(send.mock.calls[0][0]).not.toHaveProperty("replyTo");
    expect(send.mock.calls[0][0].html).not.toContain("Email:");
  });

  it.each(["", undefined, 5, "0241234567", "+233 24 123 456"])("refuses a number nobody can answer (%s)", async (phone) => {
    expect((await post("Is the villa free in June?", { phone })).status).toBe(400);
    expect(sendToHub).not.toHaveBeenCalled();
    expect(ghl).not.toHaveBeenCalled();
  });
});
