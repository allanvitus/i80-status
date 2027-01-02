/**
 * Cloudflare Pages Function: /api/alerts
 * Manages per-device Native Web Push subscriptions & per-route toggles in Cloudflare KV (ALERTS_KV)
 * and sends encrypted RFC 8291 test push notifications directly via Google FCM / Apple APNs.
 */

import { sendWebPush, hashSubscriptionEndpoint } from './_webpush.js';

const VALID_CORRIDORS = ['i80', 'us50', 'sr88'];
const VALID_DIRS = new Set(['eb', 'wb', 'both']);
const SITE_URL = 'https://tahoeroads.pages.dev';
const TTL_180_DAYS = 60 * 60 * 24 * 180;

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

function validateSubscription(sub) {
  if (!sub || typeof sub !== 'object') return null;
  const endpoint = String(sub.endpoint || '').trim();
  const p256dh = String(sub.keys?.p256dh || '').trim();
  const auth = String(sub.keys?.auth || '').trim();
  if (!endpoint.startsWith('https://') || endpoint.length > 2048) return null;
  if (p256dh.length < 40 || auth.length < 16) return null;
  return { endpoint, keys: { p256dh, auth } };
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
  const id = (url.searchParams.get('id') || '').trim();

  if (!env.ALERTS_KV || !env.VAPID_PUBLIC_KEY) {
    return jsonResponse({ ok: false, error: 'Web Push configuration is missing on server.' }, 500);
  }

  const [saved, snapshot] = await Promise.all([
    /^[a-f0-9]{16,64}$/i.test(id) ? env.ALERTS_KV.get(`push:${id}`, 'json') : Promise.resolve(null),
    env.ALERTS_KV.get('state:corridors', 'json'),
  ]);

  return jsonResponse({
    ok: true,
    vapidPublicKey: env.VAPID_PUBLIC_KEY,
    exists: Boolean(saved),
    routes: saved ? sanitizeRoutes(saved.routes) : defaultRoutes(),
    updatedAt: saved?.updatedAt || null,
    lastCheckAt: snapshot?._updatedAt || null,
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ALERTS_KV || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_JWK) {
    return jsonResponse({ ok: false, error: 'Web Push server secrets are not configured.' }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON request body.' }, 400);
  }

  const subscription = validateSubscription(body?.subscription);
  if (!subscription) {
    return jsonResponse({ ok: false, error: 'Missing or invalid browser push subscription.' }, 400);
  }

  const subId = await hashSubscriptionEndpoint(subscription.endpoint);
  const kvKey = `push:${subId}`;
  const action = String(body?.action || 'save');

  const existing = await env.ALERTS_KV.get(kvKey, 'json');
  const cleanRoutes = body?.routes
    ? sanitizeRoutes(body.routes)
    : existing?.routes
      ? sanitizeRoutes(existing.routes)
      : defaultRoutes();

  const record = {
    id: subId,
    subscription,
    routes: cleanRoutes,
    updatedAt: new Date().toISOString(),
  };

  // Pack compact subscription + route prefs into KV metadata (<= 1024B limit) so the 5-min cron
  // can read up to 1,000 subscribers per list() call with 0 per-subscriber KV get() reads.
  const compactMeta = { subscription, routes: cleanRoutes };
  const putOpts = { expirationTtl: TTL_180_DAYS };
  if (JSON.stringify(compactMeta).length <= 950) {
    putOpts.metadata = compactMeta;
  }

  await env.ALERTS_KV.put(kvKey, JSON.stringify(record), putOpts);

  if (action === 'test') {
    const activeCorridor = VALID_CORRIDORS.includes(body?.corridor) ? body.corridor : 'i80';
    const activeDir = body?.dir === 'wb' ? 'wb' : 'eb';

    const enabledLabels = VALID_CORRIDORS
      .filter((id) => cleanRoutes[id]?.enabled)
      .map((id) => {
        const d = cleanRoutes[id].dir === 'eb' ? 'Eastbound' : cleanRoutes[id].dir === 'wb' ? 'Westbound' : 'Both Ways';
        return `${id === 'i80' ? 'I-80' : id === 'us50' ? 'US-50' : 'SR-88'} (${d})`;
      });

    const liveNote = String(body?.summaryText || '').trim().slice(0, 220);
    const watchingLine = enabledLabels.length > 0
      ? `Watching: ${enabledLabels.join(', ')}`
      : 'Toggle any route bell ON to get 5-min road & chain alerts.';

    const clickUrl = `${SITE_URL}/?corridor=${activeCorridor}&dir=${activeDir}`;
    const bodyText = [
      liveNote ? `Current view: ${liveNote}` : '',
      watchingLine,
      'Checking Caltrans every 5 min for closures, reopenings & chain changes.',
    ].filter(Boolean).join('\n');

    try {
      const pushRes = await sendWebPush(
        subscription,
        {
          title: 'TahoeRoads Alerts Active',
          body: bodyText,
          url: clickUrl,
          tag: 'tahoeroads-test',
          urgent: false,
        },
        {
          publicKey: env.VAPID_PUBLIC_KEY,
          privateJwk: env.VAPID_PRIVATE_JWK,
          subject: env.VAPID_SUBJECT || 'mailto:alerts@tahoeroads.pages.dev',
        },
        { urgency: 'high', ttl: 300 }
      );

      if (pushRes.gone) {
        await env.ALERTS_KV.delete(kvKey);
        return jsonResponse({ ok: false, gone: true, error: 'Push subscription expired — please tap Alerts again to re-subscribe.' }, 410);
      }
      if (!pushRes.ok) {
        return jsonResponse({ ok: false, error: `Push service returned HTTP ${pushRes.status}${pushRes.text ? `: ${pushRes.text}` : ''}` }, 502);
      }
    } catch (err) {
      return jsonResponse({ ok: false, error: `Failed to send Web Push: ${String(err)}` }, 502);
    }

    return jsonResponse({
      ok: true,
      tested: true,
      id: subId,
      routes: cleanRoutes,
    });
  }

  return jsonResponse({
    ok: true,
    saved: true,
    id: subId,
    routes: cleanRoutes,
    updatedAt: record.updatedAt,
  });
}
