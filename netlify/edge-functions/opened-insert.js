// Puts the "page opened" ping script right after <head> (docs/page-opened-ping.md).
// Not in layout.tsx: React writes the stylesheet before anything a layout puts in <head>,
// and an inline script after a stylesheet waits for it.
// Temporary: remove after the reading.
import { openedScript } from '../../src/lib/opened.ts';

export default async (request, context) => {
  const res = await context.next();
  const type = res.headers.get('content-type') ?? '';
  if (request.method !== 'GET' || res.status !== 200 || !res.body || !type.startsWith('text/html')) return res;
  let start = '', done = false;
  const insert = new TransformStream({
    transform(chunk, out) {
      if (done) return out.enqueue(chunk);
      start += chunk;
      // <head> can be split over two chunks; a page without one goes through as it is.
      if (!start.includes('<head>') && start.length < 2000) return;
      done = true;
      out.enqueue(start.replace('<head>', () => `<head><script>${openedScript}</script>`));
    },
    flush(out) {
      if (!done) out.enqueue(start);
    },
  });
  const page = new Response(res.body.pipeThrough(new TextDecoderStream()).pipeThrough(insert).pipeThrough(new TextEncoderStream()), res);
  page.headers.delete('content-length');
  return page;
};

// The same pages as rr-edge-log.js. If this function fails, the page is served without it.
export const config = {
  path: '/*',
  excludedPath: ['/opened/*', '/api/*', '/.netlify/*', '/_next/*', '/*.js', '/*.css', '/*.png', '/*.jpg', '/*.jpeg', '/*.webp', '/*.avif', '/*.svg', '/*.ico', '/*.woff2', '/*.xml', '/*.txt', '/*.json'],
  onError: 'bypass',
};
