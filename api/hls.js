/**
 * GET /api/hls?url=...
 * Caltrans wzmedia.dot.ca.gov serves HLS playlists & .ts video segments with
 * Access-Control-Allow-Origin: *, so clients stream directly from Caltrans.
 * Redirect any stale cached clients directly to wzmedia.dot.ca.gov so 0 bytes
 * of video transfer pass through Vercel Serverless Functions (preserving the
 * 10 GB/month Hobby Fast Origin Transfer allowance).
 */

const ALLOWED_HOSTS = new Set(['wzmedia.dot.ca.gov']);

export default function handler(req, res) {
  const targetUrl = String(req.query?.url || '');
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    res.status(400).json({ error: 'Missing or invalid url parameter.' });
    return;
  }

  if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname)) {
    res.status(403).json({ error: 'Only Caltrans wzmedia.dot.ca.gov HLS streams are allowed.' });
    return;
  }

  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
  res.setHeader('Location', parsed.toString());
  res.status(307).end();
}
