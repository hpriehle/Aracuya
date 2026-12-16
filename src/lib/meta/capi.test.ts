// The server-side Purchase: what Meta receives, and that Meta can never break a booking.

import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { metaBrowserProps, sendMetaPurchase } from "./capi";

const sha = (v: string) => createHash("sha256").update(v).digest("hex");
const fetchMock = vi.fn();

const BOOKING = {
  bookingId: "ARC-1A2B3C4D",
  guestName: "Ama  Serwaa Mensah",
  guestEmail: " Ama@Example.com",
  guestPhone: "+233 24 000 0000",
  metaUrl: "https://aracuya.com/reserve/confirmed",
  metaIp: "41.66.1.2",
  metaUa: "Mozilla/5.0",
  metaFbp: "fb.1.1700000000000.123",
  metaFbc: "fb.1.1700000000000.AbCd",
};
const PAID = { value: 59.75, currency: "USD" };

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
  process.env.META_PIXEL_ID = "123456";
  process.env.META_CAPI_TOKEN = "tok";
  delete process.env.META_TEST_EVENT_CODE;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const sent = () => JSON.parse(fetchMock.mock.calls[0][1].body);

describe("sendMetaPurchase", () => {
  it("sends one Purchase with the booking ref as event_id and hashed guest details", async () => {
    await sendMetaPurchase(BOOKING, PAID);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://graph.facebook.com/v26.0/123456/events");
    expect(init.headers.Authorization).toBe("Bearer tok");
    const body = sent();
    expect(body.test_event_code).toBeUndefined();
    expect(body.data).toHaveLength(1);
    const e = body.data[0];
    expect(e).toMatchObject({
      event_name: "Purchase",
      event_id: "ARC-1A2B3C4D",
      action_source: "website",
      event_source_url: "https://aracuya.com/reserve/confirmed",
      custom_data: { value: 59.75, currency: "USD", order_id: "ARC-1A2B3C4D" },
    });
    expect(Math.abs(e.event_time - Date.now() / 1000)).toBeLessThan(5);
    expect(e.user_data).toEqual({
      em: [sha("ama@example.com")],
      ph: [sha("233240000000")],
      fn: [sha("ama")],
      ln: [sha("mensah")],
      country: [sha("gh")],
      client_ip_address: "41.66.1.2",
      client_user_agent: "Mozilla/5.0",
      fbp: "fb.1.1700000000000.123",
      fbc: "fb.1.1700000000000.AbCd",
    });
  });

  it("leaves out what the booking does not have", async () => {
    await sendMetaPurchase({ bookingId: "ARC-1A2B3C4D", guestName: "Ama", guestEmail: "a@b.co" }, PAID);
    expect(sent().data[0].user_data).toEqual({ em: [sha("a@b.co")], fn: [sha("ama")] });
  });

  it("adds the booking's utm_* fields to custom_data", async () => {
    await sendMetaPurchase({ ...BOOKING, utm_source: "meta", utm_campaign: "siteboard-rounds", fbclid: "X" }, PAID);
    expect(sent().data[0].custom_data).toEqual({
      value: 59.75,
      currency: "USD",
      order_id: "ARC-1A2B3C4D",
      utm_source: "meta",
      utm_campaign: "siteboard-rounds",
    });
  });

  it("adds test_event_code when META_TEST_EVENT_CODE is set", async () => {
    process.env.META_TEST_EVENT_CODE = "TEST123";
    await sendMetaPurchase(BOOKING, { ...PAID, test: true });
    expect(sent().test_event_code).toBe("TEST123");
  });

  it("does not report a test payment as a real purchase", async () => {
    await sendMetaPurchase(BOOKING, { ...PAID, test: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("makes no call without the pixel id or the token", async () => {
    delete process.env.META_CAPI_TOKEN;
    await sendMetaPurchase(BOOKING, PAID);
    process.env.META_CAPI_TOKEN = "tok";
    delete process.env.META_PIXEL_ID;
    await sendMetaPurchase(BOOKING, PAID);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("swallows a Meta outage and a Meta rejection", async () => {
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    await expect(sendMetaPurchase(BOOKING, PAID)).resolves.toBeUndefined();
    fetchMock.mockResolvedValueOnce(new Response("bad token", { status: 400 }));
    await expect(sendMetaPurchase(BOOKING, PAID)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledTimes(2);
  });
});

describe("metaBrowserProps", () => {
  it("reads ip, user agent, the _fbp/_fbc cookies and the ad click at checkout", () => {
    const request = new NextRequest("https://x.netlify.app/api/booking", {
      headers: {
        host: "aracuya.com",
        "x-nf-client-connection-ip": "41.66.1.2",
        "user-agent": "Mozilla/5.0",
        cookie: "_fbp=fb.1.1.2; _fbc=fb.1.1.Ab; aracuya_utm=utm_source%3Dmeta%26utm_campaign%3Dsiteboard-rounds",
      },
    });
    expect(metaBrowserProps(request)).toEqual({
      metaUrl: "https://aracuya.com/reserve/confirmed",
      metaIp: "41.66.1.2",
      metaUa: "Mozilla/5.0",
      metaFbp: "fb.1.1.2",
      metaFbc: "fb.1.1.Ab",
      utm_source: "meta",
      utm_campaign: "siteboard-rounds",
    });
  });

  it("keeps only what the browser sent", () => {
    const request = new NextRequest("https://aracuya.com/api/booking", { headers: { host: "aracuya.com" } });
    expect(metaBrowserProps(request)).toEqual({ metaUrl: "https://aracuya.com/reserve/confirmed" });
  });
});
