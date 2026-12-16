// Local check of the server-side Meta (CAPI) events without reaching Meta.
// Preload it into the dev server: every POST to graph.facebook.com is written as
// one JSON line to META_CAPTURE_FILE (default /tmp/aracuya-meta-capture.jsonl)
// and answered 200, so nothing leaves this machine.
//
//   NODE_OPTIONS="--require ./scripts/meta-capture.cjs" META_PIXEL_ID=local META_CAPI_TOKEN=local \
//     META_TEST_EVENT_CODE=LOCAL npx next dev -p 3961

const fs = require("fs");
const file = process.env.META_CAPTURE_FILE || "/tmp/aracuya-meta-capture.jsonl";
const realFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  if (!url.startsWith("https://graph.facebook.com/")) return realFetch(input, init);
  for (const e of JSON.parse(init.body).data) {
    fs.appendFileSync(file, JSON.stringify({ event_name: e.event_name, event_id: e.event_id, custom_data: e.custom_data }) + "\n");
  }
  return new Response("{}", { status: 200 });
};
