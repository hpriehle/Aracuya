// Local walk of the Paystack flow without a Paystack key or account, and with nothing leaving this
// machine: preload it into the dev server. Paystack's API is answered here (initialize sends the
// guest straight back as paid; verify returns that payment); every other outside call (Siteboard,
// Abeiku, Meta, GHL, Resend) is written as one JSON line to PAYSTACK_MOCK_FILE and answered 200.
// It is not Paystack's hosted page: that needs a real sk_test_ key.
//
//   PAYSTACK_SECRET_KEY=sk_test_mock BOOKING_CALENDAR_MOCK=1 \
//     NODE_OPTIONS="--require ./scripts/paystack-mock.cjs" npx next dev --webpack -p 3962
//   PAYSTACK_MOCK_STATUS=abandoned  → verify answers an unpaid payment

const fs = require("fs");
const file = process.env.PAYSTACK_MOCK_FILE || "/tmp/aracuya-paystack-mock.jsonl";
const realFetch = globalThis.fetch;
const started = new Map();

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  if (["localhost", "127.0.0.1", "open.er-api.com"].includes(url.hostname)) return realFetch(input, init);
  const body = init?.body ? JSON.parse(init.body) : undefined;
  fs.appendFileSync(file, JSON.stringify({ host: url.hostname, path: url.pathname, body }) + "\n");
  if (url.hostname !== "api.paystack.co") return Response.json({});
  if (url.pathname === "/transaction/initialize") {
    started.set(body.reference, body);
    return Response.json({ status: true, data: { authorization_url: `${body.callback_url}?reference=${body.reference}` } });
  }
  const sent = started.get(decodeURIComponent(url.pathname.split("/").pop()));
  if (!sent) return Response.json({ status: false, message: "Transaction reference not found" }, { status: 400 });
  return Response.json({
    status: true,
    data: {
      id: 1,
      status: process.env.PAYSTACK_MOCK_STATUS || "success",
      reference: sent.reference,
      amount: sent.amount,
      currency: sent.currency,
      channel: "mobile_money",
      paid_at: new Date().toISOString(),
      customer: { email: sent.email },
      metadata: sent.metadata,
    },
  });
};
