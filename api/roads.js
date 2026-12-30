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
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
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
    return { route: routeNum, ok: false, error: String(err?.message || err), lines: [] };
  }
}

export default async function handler(_req, res) {
  const routeNums = ['80', '267', '89', '28', '50', '88'];
  const results = await Promise.all(routeNums.map(fetchSingleRoad));
  const routes = {};
  for (const item of results) {
    routes[item.route] = item;
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
  res.status(200).json({
    fetchedAt: Date.now(),
    buildId: process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || 'local',
    routes
  });
}
