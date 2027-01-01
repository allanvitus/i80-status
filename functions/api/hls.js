/**
 * Cloudflare Pages Function: GET /api/hls?url=...(&resolve=1)
 * - Default: redirects directly to Caltrans wzmedia.dot.ca.gov (0 response bytes).
 * - ?resolve=1: resolves ONLY a tiny (~120-byte) playlist.m3u8 handshake into its
 *   direct chunklist_w*.m3u8 URL (retrying Caltrans' intermittent 403 nodes up to 6x).
 *   Zero .ts video bytes ever pass through Cloudflare Functions.
 */
const ALLOWED_HOSTS = new Set(['wzmedia.dot.ca.gov']);

function extractChunklistUrl(playlistText, baseUrl) {
  const lines = String(playlistText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  const child = lines.find((l) => /\.m3u8(\?|$)/i.test(l));
  if (!child) return null;
  try {
    return new URL(child, baseUrl).toString();
  } catch {
    return null;
  }
}

export async function onRequestGet(context) {
  const reqUrl = new URL(context.request.url);
  const targetUrl = String(reqUrl.searchParams.get('url') || '');
  const resolveOnly = reqUrl.searchParams.get('resolve') === '1';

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

  if (resolveOnly) {
    if (!/\.m3u8$/i.test(parsed.pathname)) {
      return new Response(
        JSON.stringify({ error: 'Only .m3u8 playlist URLs can be resolved.' }),
        { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      );
    }

    let lastStatus = 502;
    for (let i = 0; i < 6; i++) {
      try {
        const res = await fetch(parsed.toString(), {
          headers: { 'User-Agent': 'TahoeRoads-HLS-Resolver/1.0' }
        });
        lastStatus = res.status;
        if (res.ok) {
          const text = (await res.text()).slice(0, 4096);
          if (text.includes('#EXTM3U')) {
            const chunklistUrl = extractChunklistUrl(text, parsed.toString()) || parsed.toString();
            return new Response(JSON.stringify({ ok: true, chunklistUrl }), {
              status: 200,
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store'
              }
            });
          }
        }
      } catch {
        lastStatus = 502;
      }
      if (i < 5) await new Promise((r) => setTimeout(r, 120 + i * 80));
    }

    return new Response(
      JSON.stringify({ ok: false, error: 'Caltrans stream handshake temporarily unavailable.', upstreamStatus: lastStatus }),
      {
        status: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
      }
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
