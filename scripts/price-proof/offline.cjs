// Loaded into the app's server by run.mjs (NODE_OPTIONS=--require): every call the app makes to
// an outside host goes to the local stand-in instead, as http://127.0.0.1:<port>/<host><path>.
// A connection to any other machine is refused and written down, so the proof can never reach
// the live calendar, inbox, Siteboard, Abeiku, Paystack or Stripe.

const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const fs = require("node:fs");
const { syncBuiltinESMExports } = require("node:module");

const port = process.env.PROOF_STANDIN_PORT;
const local = (host) => !host || /^(localhost|127\.0\.0\.1|::1|\[::1\])$/.test(host);

if (port) {
  // fetch: Resend, the hub, Abeiku, Paystack, GHL, Google (gaxios), the exchange rate.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const plain = typeof input === "string" || input instanceof URL;
    const url = new URL(plain ? input : input.url);
    if (local(url.hostname)) return realFetch(input, init);
    const to = `http://127.0.0.1:${port}/${url.host}${url.pathname}${url.search}`;
    return realFetch(plain ? to : new Request(to, input), init);
  };

  // https.request: the Stripe SDK.
  const realRequest = https.request;
  https.request = (...args) => {
    const first = args[0];
    const u = typeof first === "string" || first instanceof URL ? new URL(first) : null;
    const o = u ? { hostname: u.hostname, path: u.pathname + u.search, ...(typeof args[1] === "object" ? args[1] : {}) } : first;
    const host = o.hostname || o.host;
    if (local(host)) return realRequest(...args);
    const req = http.request(
      { host: "127.0.0.1", port, method: o.method, headers: o.headers, path: `/${host}${o.path || "/"}` },
      args.find((a) => typeof a === "function")
    );
    // Stripe writes its body on the TLS socket's "secureConnect"; a plain socket only says "connect".
    req.once("socket", (s) => s.once("connect", () => s.emit("secureConnect")));
    return req;
  };
  https.get = (...args) => {
    const req = https.request(...args);
    req.end();
    return req;
  };

  // The last line of defence: no socket to another machine.
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...a) {
    const o = Array.isArray(a[0]) ? a[0][0] : typeof a[0] === "object" ? a[0] : { port: a[0], host: typeof a[1] === "string" ? a[1] : undefined };
    if (!o.path && !local(o.host)) {
      fs.appendFileSync(process.env.PROOF_ESCAPES, `${o.host}:${o.port}\n`);
      throw new Error(`price proof: refused a connection to ${o.host}:${o.port}`);
    }
    return connect.apply(this, a);
  };
  syncBuiltinESMExports();
}
