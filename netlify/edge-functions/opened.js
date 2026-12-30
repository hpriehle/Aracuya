// Answers the "page opened" ping (docs/page-opened-ping.md) and logs it through the
// rr-edge-log Worker as path "/opened<pathname>", the way rr-edge-log.js logs a served page.
// Never calls the site's server. Temporary: remove after the reading.
const ENDPOINT = 'https://rr-edge-log.hpriehle.workers.dev/ingest';

export default (request, context) => {
  const slug = Netlify.env.get('RR_SLUG'), token = Netlify.env.get('RR_EDGE_LOG_TOKEN');
  if (slug && token && request.method === 'POST') {
    const url = new URL(request.url);
    context.waitUntil(fetch(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug,
        path: url.pathname,
        host: url.hostname,
        referer: url.searchParams.get('from') ?? '',
        ua: request.headers.get('user-agent') ?? '',
        utmSource: url.searchParams.get('source') ?? '',
        country: context.geo?.country?.code ?? '',
      }),
    }).catch(() => {}));
  }
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
};

export const config = { path: '/opened/*' };
