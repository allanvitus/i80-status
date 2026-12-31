/**
 * Cloudflare Pages Function: /api/alerts
 * Manages per-route ntfy notification preferences in Cloudflare KV (ALERTS_KV)
 * and sends on-demand test notifications via ntfy.sh.
 */

const TOPIC_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const VALID_CORRIDORS = ['i80', 'us50', 'sr88'];
const VALID_DIRS = new Set(['eb', 'wb', 'both']);
const SITE_URL = 'https://tahoeroads.pages.dev';
const TTL_90_DAYS = 60 * 60 * 24 * 90;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}

function defaultRoutes() {
  return {
    i80: { enabled: false, dir: 'eb' },
    us50: { enabled: false, dir: 'eb' },
    sr88: { enabled: false, dir: 'eb' },
  };
}

function sanitizeRoutes(rawRoutes) {
  const clean = defaultRoutes();
  if (!rawRoutes || typeof rawRoutes !== 'object') return clean;
  for (const id of VALID_CORRIDORS) {
    const entry = rawRoutes[id];
    if (entry && typeof entry === 'object') {
      clean[id] = {
        enabled: Boolean(entry.enabled),
        dir: VALID_DIRS.has(entry.dir) ? entry.dir : 'eb',
      };
    }
  }
  return clean;
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const topic = (url.searchParams.get('topic') || '').trim();

  if (!TOPIC_RE.test(topic)) {
    return jsonResponse({ ok: false, error: 'Invalid topic (use 8-64 letters, numbers, dashes, or underscores).' }, 400);
  }
  if (!env.ALERTS_KV) {
    return jsonResponse({ ok: false, error: 'ALERTS_KV binding is not configured.' }, 500);
  }

  const [saved, snapshot] = await Promise.all([
    env.ALERTS_KV.get(`sub:${topic}`, 'json'),
    env.ALERTS_KV.get('state:corridors', 'json'),
  ]);

  return jsonResponse({
    ok: true,
    topic,
    exists: Boolean(saved),
    routes: saved ? sanitizeRoutes(saved.routes) : defaultRoutes(),
    updatedAt: saved?.updatedAt || null,
    lastCheckAt: snapshot?._updatedAt || null,
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ALERTS_KV) {
    return jsonResponse({ ok: false, error: 'ALERTS_KV binding is not configured.' }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON request body.' }, 400);
  }

  const topic = String(body?.topic || '').trim();
  if (!TOPIC_RE.test(topic)) {
    return jsonResponse({ ok: false, error: 'Topic must be 8-64 characters (letters, numbers, - or _).' }, 400);
  }

  const action = String(body?.action || 'save');
  let routesToReturn = null;

  if (body?.routes) {
    const cleanRoutes = sanitizeRoutes(body.routes);
    const record = {
      topic,
      routes: cleanRoutes,
      updatedAt: new Date().toISOString(),
    };
    await env.ALERTS_KV.put(`sub:${topic}`, JSON.stringify(record), {
      expirationTtl: TTL_90_DAYS,
    });
    routesToReturn = cleanRoutes;
  }

  if (action === 'test') {
    const activeCorridor = VALID_CORRIDORS.includes(body?.corridor) ? body.corridor : 'i80';
    const activeDir = body?.dir === 'wb' ? 'wb' : 'eb';
    const routes = routesToReturn || (await env.ALERTS_KV.get(`sub:${topic}`, 'json'))?.routes || defaultRoutes();

    const enabledLabels = VALID_CORRIDORS
      .filter((id) => routes[id]?.enabled)
      .map((id) => {
        const d = routes[id].dir === 'eb' ? 'Eastbound' : routes[id].dir === 'wb' ? 'Westbound' : 'Both Ways';
        return `${id.toUpperCase().replace('I80', 'I-80').replace('US50', 'US-50').replace('SR88', 'SR-88')} (${d})`;
      });

    const liveNote = String(body?.summaryText || '').trim().slice(0, 260);
    const watchingLine = enabledLabels.length > 0
      ? `Watching: ${enabledLabels.join(', ')}`
      : 'Tip: Toggle any route bell ON to receive live 5-min road & chain alerts.';

    const clickUrl = `${SITE_URL}/?corridor=${activeCorridor}&dir=${activeDir}`;
    const msgLines = [
      'Your TahoeRoads ntfy alerts are connected!',
      liveNote ? `Current view: ${liveNote}` : '',
      watchingLine,
      'Checks Caltrans every 5 min for closures, reopenings & chain control changes.',
    ].filter(Boolean);

    try {
      const ntfyRes = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
        method: 'POST',
        headers: {
          Title: 'TahoeRoads Alerts Connected',
          Priority: '3',
          Tags: 'bell,car,mountain',
          Click: clickUrl,
          Actions: `view, Open TahoeRoads, ${clickUrl}`,
        },
        body: msgLines.join('\n'),
      });
      if (!ntfyRes.ok) {
        return jsonResponse({ ok: false, error: `ntfy.sh returned HTTP ${ntfyRes.status}` }, 502);
      }
    } catch (err) {
      return jsonResponse({ ok: false, error: `Failed to reach ntfy.sh: ${String(err)}` }, 502);
    }

    return jsonResponse({
      ok: true,
      tested: true,
      topic,
      routes: sanitizeRoutes(routes),
    });
  }

  return jsonResponse({
    ok: true,
    saved: true,
    topic,
    routes: routesToReturn || defaultRoutes(),
    updatedAt: new Date().toISOString(),
  });
}
