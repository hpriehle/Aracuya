// Preloaded into the local site by run.sh: Conversions API posts are written to a log instead of reaching Meta.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a plain Node preload
const { appendFileSync } = require("node:fs");
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (!url.startsWith("https://graph.facebook.com/")) return real(input, init);
  for (const e of JSON.parse(String(init?.body ?? "{}")).data ?? [])
    appendFileSync(process.env.META_CAPTURE_LOG, JSON.stringify({ event_name: e.event_name, event_id: e.event_id, event_source_url: e.event_source_url, custom_data: e.custom_data }) + "\n");
  return new Response("{}", { status: 200 });
};
