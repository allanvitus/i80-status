/**
 * Cloudflare Pages Function: GET /api/hls?url=...
 * Redirects any stale cached clients directly to Caltrans wzmedia.dot.ca.gov
 * (which serves Access-Control-Allow-Origin: *) with 0 response bytes.
 */
const ALLOWED_HOSTS = new Set(['wzmedia.dot.ca.gov']);

export async function onRequestGet(context) {
  const reqUrl = new URL(context.request.url);
  const targetUrl = String(reqUrl.searchParams.get('url') || '');

  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return new Response(JSON.stringify({ error: 'Missing or invalid url parameter.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname)) {
    return new Response(
      JSON.stringify({ error: 'Only Caltrans wzmedia.dot.ca.gov HLS streams are allowed.' }),
      { status: 403, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
    );
  }

  return new Response(null, {
    status: 307,
    headers: {
      Location: parsed.toString(),
      'Cache-Control': 'public, max-age=300, s-maxage=300'
    }
  });
}
