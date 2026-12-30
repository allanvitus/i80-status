const ALLOWED_HOSTS = new Set(['wzmedia.dot.ca.gov']);
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchWithRetry(targetUrl) {
  let lastStatus = 502;
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const upstream = await fetch(targetUrl, {
        headers: { 'User-Agent': USER_AGENT, Accept: '*/*' },
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (upstream.ok) {
        const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
        const arrayBuf = await upstream.arrayBuffer();
        return { contentType, buffer: Buffer.from(arrayBuf) };
      }
      lastStatus = upstream.status;
      if ([403, 429, 500, 502, 503, 504].includes(upstream.status) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        continue;
      }
      const err = new Error(`Upstream HTTP ${upstream.status}`);
      err.statusCode = upstream.status;
      throw err;
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
        continue;
      }
      if (!err.statusCode) err.statusCode = lastStatus;
      throw err;
    }
  }
  throw lastErr;
}

export default async function handler(req, res) {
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

  try {
    const { contentType, buffer } = await fetchWithRetry(targetUrl);
    const isPlaylist =
      parsed.pathname.endsWith('.m3u8') || contentType.toLowerCase().includes('mpegurl');

    if (isPlaylist) {
      const text = buffer.toString('utf8');
      const rewritten = text
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trim();
          if (trimmed && !trimmed.startsWith('#')) {
            const absUrl = new URL(trimmed, targetUrl).toString();
            return `/api/hls?url=${encodeURIComponent(absUrl)}`;
          }
          return line;
        })
        .join('\n');

      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', 'public, s-maxage=2, stale-while-revalidate=4');
      res.status(200).send(rewritten);
      return;
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, s-maxage=10, stale-while-revalidate=20');
    res.status(200).send(buffer);
  } catch (err) {
    const code = err?.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 502;
    res.status(code).json({ error: err?.message || 'HLS proxy failed' });
  }
}
