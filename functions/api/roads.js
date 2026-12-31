/**
 * Cloudflare Pages Function: GET /api/roads
 * Fetches official Caltrans CHIN highway bulletins for I-80, SR-267, SR-89,
 * SR-28, US-50, and SR-88.
 */
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function cleanRoadsHtml(htmlText) {
  const match = htmlText.match(/This highway information[\s\S]*?(?=-->|$)/i);
  let chunk = match ? match[0] : htmlText;
  chunk = chunk
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>|<\/div>|<\/h\d>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#160;|&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
  return chunk
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line && !/^-+$/.test(line));
}

async function fetchSingleRoad(routeNum) {
  const url = `https://roads.dot.ca.gov/roadscell.php?roadnumber=${encodeURIComponent(routeNum)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
      signal: controller.signal
    });
    clearTimeout(timeout);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const raw = await resp.text();
    const lines = cleanRoadsHtml(raw);
    const reportedAt = lines[0] && lines[0].toLowerCase().startsWith('this highway') ? lines[0] : '';
    const bodyLines = reportedAt ? lines.slice(1) : lines;
    return { route: routeNum, ok: true, reportedAt, lines: bodyLines };
  } catch (err) {
    clearTimeout(timeout);
    return { route: routeNum, ok: false, error: String(err?.message || err), lines: [] };
  }
}

export async function onRequestGet(context) {
  const routeNums = ['80', '267', '89', '28', '50', '88'];
  const results = await Promise.all(routeNums.map(fetchSingleRoad));
  const routes = {};
  for (const item of results) {
    routes[item.route] = item;
  }

  return new Response(
    JSON.stringify({
      fetchedAt: Date.now(),
      buildId: context.env?.CF_PAGES_COMMIT_SHA || 'cf-pages',
      routes
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=45, s-maxage=60, stale-while-revalidate=120'
      }
    }
  );
}
