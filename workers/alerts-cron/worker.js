/**
 * TahoeRoads Automated Road-Alert Cron Worker (Cloudflare Workers)
 * Runs every 5 minutes, checks live Caltrans D3/D10 CC, LCS & CHIN feeds
 * when at least one device has alerts enabled in ALERTS_KV, and delivers
 * change-only Native Web Push notifications (RFC 8291 aes128gcm + VAPID ES256)
 * directly to Chrome/Android (FCM) and Apple Safari PWA (APNs).
 */

const CALTRANS_D3_CC_URL = 'https://cwwp2.dot.ca.gov/data/d3/cc/ccStatusD03.json';
const CALTRANS_D3_LCS_URL = 'https://cwwp2.dot.ca.gov/data/d3/lcs/lcsStatusD03.json';
const CALTRANS_D10_CC_URL = 'https://cwwp2.dot.ca.gov/data/d10/cc/ccStatusD10.json';
const CALTRANS_D10_LCS_URL = 'https://cwwp2.dot.ca.gov/data/d10/lcs/lcsStatusD10.json';
const CHIN_ROUTES = ['80', '267', '89', '28', '50', '88'];
const SITE_URL = 'https://tahoeroads.pages.dev';
const textEncoder = new TextEncoder();

const CORRIDOR_LABELS = {
  i80: {
    route: 'I-80',
    eb: 'I-80 Eastbound (Colfax → Kings Beach)',
    wb: 'I-80 Westbound (Kings Beach → Colfax)',
    primaryChin: '80',
    requiresD3: true,
    requiresD10: false,
  },
  us50: {
    route: 'US-50',
    eb: 'US-50 Eastbound (Placerville → Heavenly)',
    wb: 'US-50 Westbound (Heavenly → Placerville)',
    primaryChin: '50',
    requiresD3: true,
    requiresD10: false,
  },
  sr88: {
    route: 'SR-88',
    eb: 'SR-88 Eastbound (Jackson → Kirkwood)',
    wb: 'SR-88 Westbound (Kirkwood → Jackson)',
    primaryChin: '88',
    requiresD3: false,
    requiresD10: true,
  },
};

const CHAIN_RANK = { 'R-0': 0, 'R-1': 1, 'R-2': 2, 'R-3': 3 };

/* ---------- RFC 8291 + RFC 8292 Native Web Push (Web Crypto) ---------- */
function base64UrlEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...arrays) {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, dataBytes));
}

async function hkdfExpandSingle(prk, info, length) {
  return (await hmacSha256(prk, concatBytes(info, new Uint8Array([1])))).slice(0, length);
}

async function buildVapidAuthHeader(endpoint, vapidPublicKey, vapidPrivateJwk, subject) {
  const origin = new URL(endpoint).origin;
  const headerB64 = base64UrlEncode(textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = base64UrlEncode(
    textEncoder.encode(
      JSON.stringify({
        aud: origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
        sub: subject || 'mailto:alerts@tahoeroads.pages.dev',
      })
    )
  );
  const signingInput = `${headerB64}.${payloadB64}`;
  const jwk = typeof vapidPrivateJwk === 'string' ? JSON.parse(vapidPrivateJwk) : vapidPrivateJwk;
  const privateKey = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, textEncoder.encode(signingInput));
  return `vapid t=${signingInput}.${base64UrlEncode(new Uint8Array(sig))}, k=${vapidPublicKey}`;
}

async function encryptWebPushPayload(subscription, payloadObj) {
  const uaPublicBytes = base64UrlDecode(subscription.keys.p256dh);
  const authSecret = base64UrlDecode(subscription.keys.auth);
  const plaintext = textEncoder.encode(typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj));
  const asKeyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
  const uaPublicKey = await crypto.subtle.importKey('raw', uaPublicBytes, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKeyPair.privateKey, 256));
  const prkKey = await hmacSha256(authSecret, sharedSecret);
  const ikm = await hkdfExpandSingle(prkKey, concatBytes(textEncoder.encode('WebPush: info\0'), uaPublicBytes, asPublicBytes), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpandSingle(prk, textEncoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdfExpandSingle(prk, textEncoder.encode('Content-Encoding: nonce\0'), 12);
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, concatBytes(plaintext, new Uint8Array([2]))));
  const header = new Uint8Array(16 + 4 + 1 + asPublicBytes.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublicBytes.length;
  header.set(asPublicBytes, 21);
  return concatBytes(header, ciphertext);
}

async function sendWebPush(subscription, payloadObj, env, urgency = 'high') {
  const [authHeader, encryptedBody] = await Promise.all([
    buildVapidAuthHeader(subscription.endpoint, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_JWK, env.VAPID_SUBJECT),
    encryptWebPushPayload(subscription, payloadObj),
  ]);
  const res = await fetchWithTimeout(
    subscription.endpoint,
    {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'aes128gcm',
        TTL: '3600',
        Urgency: urgency,
      },
      body: encryptedBody,
    },
    10000
  );
  return { ok: res.ok, status: res.status, gone: res.status === 404 || res.status === 410 };
}

/* ---------- Caltrans Feed Fetching & Parsing ---------- */
function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'");
}

function parseChinHtml(html, roadNum) {
  const match = String(html || '').match(/This highway information[\s\S]*?(?=-->|$)/i);
  let chunk = match ? match[0] : String(html || '');
  chunk = decodeHtmlEntities(
    chunk
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>|<\/div>|<\/h\d>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  );
  const lines = chunk
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l && !/^-+$/.test(l) && !/^\[?go back/i.test(l) && !/^caltrans highway information/i.test(l));
  const bodyLines = lines[0] && lines[0].toLowerCase().startsWith('this highway') ? lines.slice(1) : lines;
  return { route: roadNum, ok: true, lines: bodyLines };
}

function parseChinTimestampToSortable(text) {
  const m = String(text || '').match(/\bat\s+(\d{2})(\d{2})\s*hrs?\s+on\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/i);
  if (!m) return null;
  const yr = m[5].length === 2 ? `20${m[5]}` : m[5];
  return `${yr}-${m[3].padStart(2, '0')}-${m[4].padStart(2, '0')} ${m[1]}:${m[2]}:00`;
}

function sortableToMinutes(tsStr) {
  if (!tsStr) return null;
  const m = String(tsStr).match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonSafe(url) {
  try {
    const res = await fetchWithTimeout(url, { headers: { 'User-Agent': 'TahoeRoads-Alerts/1.0' } });
    if (!res.ok) return { ok: false, data: [] };
    const json = await res.json();
    return { ok: Array.isArray(json?.data), data: Array.isArray(json?.data) ? json.data : [] };
  } catch {
    return { ok: false, data: [] };
  }
}

async function fetchChinRoute(num) {
  try {
    const res = await fetchWithTimeout(
      `https://roads.dot.ca.gov/roadscell.php?roadnumber=${encodeURIComponent(num)}`,
      { headers: { 'User-Agent': 'TahoeRoads-Alerts/1.0' } }
    );
    if (!res.ok) return { route: num, ok: false, lines: [] };
    return parseChinHtml(await res.text(), num);
  } catch {
    return { route: num, ok: false, lines: [] };
  }
}

function normalizeDirCode(rawDir) {
  const d = String(rawDir || '').trim().toLowerCase();
  if (!d || d === 'both' || d === 'all' || d === 'none' || d === 'n/a' || d.includes('/')) return 'both';
  if (d.startsWith('e')) return 'e';
  if (d.startsWith('w')) return 'w';
  if (d.startsWith('n')) return 'n';
  if (d.startsWith('s')) return 's';
  return 'both';
}

function matchesTravelDirection(route, rawDir, order, corridorId) {
  const code = normalizeDirCode(rawDir);
  if (code === 'both') return true;
  const r = String(route || '').toUpperCase();
  if (corridorId === 'i80') {
    if (order === 'eb') {
      if (r === 'I-80') return code === 'e';
      if (r === 'SR-267') return code === 's' || code === 'e';
      if (r === 'SR-89') return code === 's';
      if (r === 'SR-28') return code === 'e' || code === 'n';
    } else {
      if (r === 'I-80') return code === 'w';
      if (r === 'SR-267') return code === 'n' || code === 'w';
      if (r === 'SR-89') return code === 'n';
      if (r === 'SR-28') return code === 'w' || code === 's';
    }
  } else if (corridorId === 'us50') {
    if (order === 'eb') {
      if (r === 'US-50') return code === 'e';
      if (r === 'SR-89') return code === 's';
      if (r === 'SR-88') return code === 'w';
    } else {
      if (r === 'US-50') return code === 'w';
      if (r === 'SR-89') return code === 'n';
      if (r === 'SR-88') return code === 'e';
    }
  } else if (corridorId === 'sr88') {
    if (order === 'eb') {
      if (r === 'SR-88') return code === 'e';
      if (r === 'SR-89') return code === 'n';
    } else {
      if (r === 'SR-88') return code === 'w';
      if (r === 'SR-89') return code === 's';
    }
  }
  return true;
}

function parseAllChainControls(rawList) {
  const severityRank = { RC: 5, 'R-3': 4, 'R-2': 3, 'R-1': 2, 'R-0': 0 };
  const buckets = { i80: { main: new Map(), conn: new Map() }, us50: { main: new Map(), conn: new Map() }, sr88: { main: new Map(), conn: new Map() } };
  function addToBucket(map, cc, route, mp, code, st) {
    const l = cc.location;
    const key = `${route}|${(l.locationName || '').trim()}|${(l.direction || '').trim()}`;
    if (!map.has(key)) {
      map.set(key, {
        route,
        name: (l.locationName || '').trim(),
        direction: (l.direction || '').trim(),
        milepost: Number.isNaN(mp) ? 0 : mp,
        passengerCode: 'R-0',
        passengerDesc: 'No chain controls in effect.',
        updated: '',
      });
    }
    const item = map.get(key);
    const tsStr = st.statusTimestamp ? `${st.statusTimestamp.statusDate} ${st.statusTimestamp.statusTime}` : '';
    if (code in severityRank) {
      if (tsStr && (!item.updated || tsStr > item.updated)) item.updated = tsStr;
      if (severityRank[code] > severityRank[item.passengerCode]) {
        item.passengerCode = code;
        item.passengerDesc = st.statusDescription || '';
      }
    }
  }
  rawList.map((e) => e?.cc).filter((cc) => cc && cc.location).forEach((cc) => {
    const l = cc.location;
    const route = String(l.route || '').toUpperCase();
    const mp = parseFloat(l.milepost);
    const lat = parseFloat(l.latitude);
    const st = cc.statusData || {};
    const rawCode = (st.status || 'R-0').trim().toUpperCase();
    const code = rawCode === 'ROAD CLOSED' || rawCode === 'CLOSED' ? 'RC' : rawCode;
    if (route === 'I-80' && mp >= 130 && mp <= 194) addToBucket(buckets.i80.main, cc, route, mp, code, st);
    else if (route === 'SR-267' || route === 'SR-28') addToBucket(buckets.i80.conn, cc, route, mp, code, st);
    else if (route === 'SR-89' && lat >= 39.15 && lat <= 39.35) addToBucket(buckets.i80.conn, cc, route, mp, code, st);
    if (route === 'US-50' && mp >= 44 && mp <= 110) addToBucket(buckets.us50.main, cc, route, mp, code, st);
    if (route === 'SR-88' && mp >= 40 && mp <= 116) {
      addToBucket(buckets.sr88.main, cc, route, mp, code, st);
      if (mp >= 95.5 && mp <= 111.0) addToBucket(buckets.us50.conn, cc, route, mp, code, st);
    }
    if (route === 'SR-89' && !Number.isNaN(mp) && mp >= 28.5 && mp <= 40.5 && !/monitor/i.test(l.locationName || '')) {
      addToBucket(buckets.us50.conn, cc, route, mp, code, st);
      addToBucket(buckets.sr88.conn, cc, route, mp, code, st);
    }
  });
  const finalize = (m) => Array.from(m.values()).map((item) => ({ ...item, isClosed: item.passengerCode === 'RC' }));
  return {
    i80: { main: finalize(buckets.i80.main), conn: finalize(buckets.i80.conn) },
    us50: { main: finalize(buckets.us50.main), conn: finalize(buckets.us50.conn) },
    sr88: { main: finalize(buckets.sr88.main), conn: finalize(buckets.sr88.conn) },
  };
}

function parseActiveLcsClosures(rawList) {
  const nowSec = Math.floor(Date.now() / 1000);
  const result = { i80: [], us50: [], sr88: [] };
  const seenPerCorridor = { i80: new Set(), us50: new Set(), sr88: new Set() };
  rawList.map((e) => e?.lcs).filter((lcs) => lcs && lcs.location?.begin && lcs.closure).forEach((lcs) => {
    const b = lcs.location.begin;
    const e = lcs.location.end || b;
    const route = String(b.beginRoute || '').toUpperCase();
    const mp = parseFloat(b.beginMilepost);
    const lat = parseFloat(b.beginLatitude);
    const targets = [];
    if (route === 'I-80' && mp >= 130 && mp <= 194) targets.push('i80');
    else if (route === 'SR-267' || route === 'SR-28') targets.push('i80');
    else if (route === 'SR-89' && lat >= 39.15 && lat <= 39.35) targets.push('i80');
    if (route === 'US-50' && mp >= 44 && mp <= 110) targets.push('us50');
    if (route === 'SR-88' && mp >= 40 && mp <= 116) {
      targets.push('sr88');
      if (mp >= 95.5 && mp <= 111.0) targets.push('us50');
    }
    if (route === 'SR-89' && !Number.isNaN(mp) && mp >= 28.5 && mp <= 40.5) targets.push('us50', 'sr88');
    if (targets.length === 0) return;
    const ts = lcs.closure.closureTimestamp || {};
    const startEpoch = parseInt(ts.closureStartEpoch, 10) || 0;
    const endEpoch = parseInt(ts.closureEndEpoch, 10) || 0;
    const indefinite = String(ts.isClosureEndIndefinite).toLowerCase() === 'true';
    if (!(startEpoch <= nowSec && (indefinite || endEpoch >= nowSec))) return;
    const facility = (lcs.closure.facility || '').trim();
    const typeOfClosure = (lcs.closure.typeOfClosure || 'Closure').trim();
    const lanesClosed = (lcs.closure.lanesClosed || '').trim();
    const beginName = b.beginLocationName || b.beginNearbyPlace || route;
    const endName = e.endLocationName || e.endNearbyPlace || '';
    const isFacilityOnly = /rest area|vista|park|off-?ramp|on-?ramp|connector|surface street|weigh|scale/i.test(facility)
      || /rest area/i.test(`${beginName} ${endName}`);
    const isFullRoad = !isFacilityOnly && (/full/i.test(typeOfClosure) || /all/i.test(lanesClosed));
    const isShoulderOnly = /^r?l?shoulder$/i.test(lanesClosed.replace(/\s+/g, ''));
    const record = { route, typeOfClosure, isFacilityOnly, isFullRoad, isShoulderOnly, direction: lcs.location.travelFlowDirection || b.beginDirection || '', beginName, endName, beginMP: Number.isNaN(mp) ? 0 : mp };
    const dedupeKey = `${route}|${beginName}|${endName}|${typeOfClosure}|${lanesClosed}`;
    targets.forEach((corId) => {
      if (seenPerCorridor[corId].has(dedupeKey)) return;
      seenPerCorridor[corId].add(dedupeKey);
      result[corId].push(record);
    });
  });
  return result;
}

function parseChinClosures(roadsRoutes, corridorId) {
  if (!roadsRoutes) return [];
  const findings = [];
  const routeMaps = {
    i80: [{ key: '80', label: 'I-80' }, { key: '267', label: 'SR-267' }, { key: '89', label: 'SR-89' }, { key: '28', label: 'SR-28' }],
    us50: [{ key: '50', label: 'US-50' }, { key: '89', label: 'SR-89' }, { key: '88', label: 'SR-88' }],
    sr88: [{ key: '88', label: 'SR-88' }, { key: '89', label: 'SR-89' }],
  };
  const outOfScopeByCorridor = {
    i80: /bay bridge|san francisco|solano|emerald bay|bliss park|bliss state|shasta|mccloud|siskiyou|greenville|plumas|sattley|sierraville|luther pass|picketts|sugar pine|yolo\/napa|monitor pass/i,
    us50: /capital city|sacramento|west sac|rancho cordova|folsom|emerald bay|bliss park|bliss state|shasta|mccloud|siskiyou|plumas|sattley|sierraville|monitor pass|dew drop|pine grove|jackson|silver lake|carson spur/i,
    sr88: /stockton|lodi|clements|lockeford|emerald bay|bliss park|bliss state|shasta|mccloud|siskiyou|plumas|sattley|sierraville|monitor pass|markleeville/i,
  };
  const outRe = outOfScopeByCorridor[corridorId];
  const routes = routeMaps[corridorId] || [];
  routes.forEach(({ key, label }) => {
    const info = roadsRoutes[key];
    if (!info || !info.ok || !Array.isArray(info.lines)) return;
    const sentences = [];
    let current = '';
    let currentDir = '';
    info.lines.forEach((rawLine) => {
      const line = rawLine.trim();
      if (!line || line === `I ${key}` || line === `SR ${key}` || line === `US ${key}`) return;
      if (line.startsWith('[')) { if (current) { sentences.push({ dir: currentDir, text: current }); current = ''; } return; }
      if (/^\*\*For\s+Eastbound/i.test(line)) { if (current) { sentences.push({ dir: currentDir, text: current }); current = ''; } currentDir = 'Eastbound'; return; }
      if (/^\*\*For\s+Westbound/i.test(line)) { if (current) { sentences.push({ dir: currentDir, text: current }); current = ''; } currentDir = 'Westbound'; return; }
      if (/^(Is closed|Route is closed|Highway is closed|Chains |Eastbound |Westbound |All |A high wind|No traffic|Please research)/i.test(line)) {
        if (current) sentences.push({ dir: currentDir, text: current });
        current = line;
      } else current = current ? `${current} ${line}` : line;
    });
    if (current) sentences.push({ dir: currentDir, text: current });
    sentences.forEach(({ dir, text }) => {
      if (/\(direction\)|\(location\)|\(reason\)/i.test(text)) return;
      if (outRe.test(text)) return;
      if (!/\b(is closed|closed to|road closed|traffic hold|all lanes closed)\b/i.test(text)) return;
      if (/tractor-semitrailer|big rig|commercial|double trailer|trucks/i.test(text)) return;
      if (corridorId === 'i80' && key === '89' && !/truckee|tahoe city|olympic|alpine|squaw|river|kings beach/i.test(text)) return;
      if ((corridorId === 'us50' || corridorId === 'sr88') && key === '89' && !/luther|picketts|christmas|meyers|us\s*50|sr\s*88/i.test(text)) return;
      if (corridorId === 'us50' && key === '88' && !/carson pass|kirkwood|caples|picketts|hope valley|woodfords/i.test(text)) return;
      let beginMP = 0;
      if (label === 'SR-88') {
        if (/dew\s*drop/i.test(text)) beginMP = 63.0;
        else if (/carson\s*spur|silver\s*lake/i.test(text)) beginMP = 93.0;
        else if (/carson\s*pass|caples|picketts/i.test(text)) beginMP = 97.5;
      }
      let effectiveDir = dir;
      if (!effectiveDir) {
        const hasBoth = /\b(both\s+directions|eastbound\s+and\s+westbound|westbound\s+and\s+eastbound|northbound\s+and\s+southbound|southbound\s+and\s+northbound)\b/i.test(text);
        if (!hasBoth) {
          const hasE = /\b(eastbound|eb)\b/i.test(text);
          const hasW = /\b(westbound|wb)\b/i.test(text);
          const hasN = /\b(northbound|nb)\b/i.test(text);
          const hasS = /\b(southbound|sb)\b/i.test(text);
          if (hasE && !hasW && !hasN && !hasS) effectiveDir = 'Eastbound';
          else if (hasW && !hasE && !hasN && !hasS) effectiveDir = 'Westbound';
          else if (hasN && !hasS && !hasE && !hasW) effectiveDir = 'Northbound';
          else if (hasS && !hasN && !hasE && !hasW) effectiveDir = 'Southbound';
        }
      }
      findings.push({ route: label, severity: 'full', direction: effectiveDir, beginMP, title: `${label} ROAD CLOSED`, detail: text });
    });
  });
  return findings;
}

function evaluateCorridorDirection(corridorId, order, ccByCorridor, lcsByCorridor, roadsRoutes) {
  const isEB = order === 'eb';
  const ccBucket = ccByCorridor[corridorId] || { main: [], conn: [] };
  const lcsList = lcsByCorridor[corridorId] || [];
  const closures = [];
  const allDirCC = [...ccBucket.main, ...ccBucket.conn].filter((cc) =>
    matchesTravelDirection(cc.route, cc.direction, order, corridorId)
  );

  allDirCC
    .filter((cc) => cc.isClosed)
    .forEach((cc) => closures.push({ route: cc.route, severity: 'full', beginMP: cc.milepost, title: `${cc.route} CLOSED at ${cc.name}`, detail: cc.passengerDesc || `Closed at ${cc.name}` }));
  lcsList
    .filter((lcs) => !lcs.isShoulderOnly && lcs.isFullRoad && matchesTravelDirection(lcs.route, lcs.direction, order, corridorId))
    .forEach((lcs) => {
      const span = lcs.endName && lcs.endName !== lcs.beginName ? `${lcs.beginName} to ${lcs.endName}` : lcs.beginName;
      closures.push({ source: 'lcs', route: lcs.route, severity: 'full', beginMP: lcs.beginMP, title: `${lcs.route} FULL CLOSURE (${span})`, detail: `${lcs.route} closed: ${span}` });
    });
  const nowMinPacific = sortableToMinutes(
    new Date(Date.now() - 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
  );
  parseChinClosures(roadsRoutes, corridorId)
    .filter((item) => matchesTravelDirection(item.route, item.direction, order, corridorId))
    .forEach((item) => {
      const routeCCs = allDirCC.filter((cc) => cc.route === item.route);
      const hasLiveClosedCC = routeCCs.some((cc) => cc.isClosed);
      const hasLiveFullLcs = closures.some((c) => c.source === 'lcs' && c.route === item.route);
      if (routeCCs.length > 0 && !hasLiveClosedCC && !hasLiveFullLcs) {
        const chinMin = sortableToMinutes(parseChinTimestampToSortable(item.detail));
        const newestCC = routeCCs.reduce((best, cc) => {
          const m = sortableToMinutes(cc.updated);
          return m !== null && (best === null || m > best) ? m : best;
        }, null);
        const isFreshTimestampedChin =
          chinMin !== null &&
          (newestCC === null || chinMin > newestCC) &&
          (nowMinPacific === null || Math.abs(nowMinPacific - chinMin) <= 180);
        if (!isFreshTimestampedChin) {
          return; // Unconfirmed/stale legacy CHIN text contradicted by live QuickMap/CC checkpoints
        }
      }
      closures.push(item);
    });

  const dirCC = (list, routeFilter, mpMin = -Infinity, mpMax = Infinity) =>
    list.filter((c) => (!routeFilter || c.route === routeFilter) && matchesTravelDirection(c.route, c.direction, order, corridorId) && c.milepost >= mpMin && c.milepost <= mpMax);
  const closuresForLeg = (leg) => closures.filter((c) => {
    if (c.route !== leg.route) return false;
    if (leg.mpMin === undefined && leg.mpMax === undefined) return true;
    const mp = c.beginMP || 0;
    if (mp > 0) return mp >= leg.mpMin && mp <= leg.mpMax;
    if (leg.matchRe) return leg.matchRe.test(`${c.title} ${c.detail}`);
    return true;
  });

  let rawLegs = [];
  if (corridorId === 'i80') {
    rawLegs = isEB
      ? [{ route: 'I-80', displayRoute: 'I-80 EB', ccs: dirCC(ccBucket.main, 'I-80') }, { route: 'SR-267', displayRoute: 'SR-267 SB', ccs: dirCC(ccBucket.conn, 'SR-267') }, { route: 'SR-89', displayRoute: 'SR-89 SB', ccs: dirCC(ccBucket.conn, 'SR-89') }, { route: 'SR-28', displayRoute: 'SR-28 EB', ccs: dirCC(ccBucket.conn, 'SR-28') }]
      : [{ route: 'SR-267', displayRoute: 'SR-267 NB', ccs: dirCC(ccBucket.conn, 'SR-267') }, { route: 'SR-28', displayRoute: 'SR-28 WB', ccs: dirCC(ccBucket.conn, 'SR-28') }, { route: 'SR-89', displayRoute: 'SR-89 NB', ccs: dirCC(ccBucket.conn, 'SR-89') }, { route: 'I-80', displayRoute: 'I-80 WB', ccs: dirCC(ccBucket.main, 'I-80') }];
  } else if (corridorId === 'us50') {
    rawLegs = isEB
      ? [{ route: 'US-50', displayRoute: 'US-50 EB (West)', mpMin: 44, mpMax: 96, matchRe: /placerville|camino|pollock|sly park|riverton|kyburz|fred|wright|strawberry|twin bridges|sierra|echo/i, ccs: dirCC(ccBucket.main, 'US-50', 44, 96) }, { route: 'US-50', displayRoute: 'US-50 EB (Tahoe)', mpMin: 95, mpMax: 110, matchRe: /echo|meyers|pioneer|south lake|heavenly|ski run|stateline/i, ccs: dirCC(ccBucket.main, 'US-50', 95, 110) }, { route: 'SR-89', displayRoute: 'SR-89 SB (Luther)', ccs: dirCC(ccBucket.conn, 'SR-89') }, { route: 'SR-88', displayRoute: 'SR-88 WB (To 88)', ccs: dirCC(ccBucket.conn, 'SR-88') }]
      : [{ route: 'SR-88', displayRoute: 'SR-88 EB (From 88)', ccs: dirCC(ccBucket.conn, 'SR-88') }, { route: 'SR-89', displayRoute: 'SR-89 NB (Luther)', ccs: dirCC(ccBucket.conn, 'SR-89') }, { route: 'US-50', displayRoute: 'US-50 WB (Tahoe)', mpMin: 95, mpMax: 110, matchRe: /echo|meyers|pioneer|south lake|heavenly|ski run|stateline/i, ccs: dirCC(ccBucket.main, 'US-50', 95, 110) }, { route: 'US-50', displayRoute: 'US-50 WB (West)', mpMin: 44, mpMax: 96, matchRe: /placerville|camino|pollock|sly park|riverton|kyburz|fred|wright|strawberry|twin bridges|sierra|echo/i, ccs: dirCC(ccBucket.main, 'US-50', 44, 96) }];
  } else if (corridorId === 'sr88') {
    rawLegs = isEB
      ? [{ route: 'SR-88', displayRoute: 'SR-88 EB (Lower)', mpMin: 40, mpMax: 85, matchRe: /jackson|pine grove|red corral|buckhorn|dew\s*drop|cook|ham|lumber|peddler|iron/i, ccs: dirCC(ccBucket.main, 'SR-88', 40, 85) }, { route: 'SR-88', displayRoute: 'SR-88 EB (Spur)', mpMin: 85.1, mpMax: 96.5, matchRe: /silver lake|martin|carson\s*spur|kirkwood/i, ccs: dirCC(ccBucket.main, 'SR-88', 85.1, 96.5) }, { route: 'SR-88', displayRoute: 'SR-88 EB (Pass)', mpMin: 96.6, mpMax: 116, matchRe: /carson\s*pass|caples|red lake|pickett|hope/i, ccs: dirCC(ccBucket.main, 'SR-88', 96.6, 116) }, { route: 'SR-89', displayRoute: 'SR-89 NB (To 50)', ccs: dirCC(ccBucket.conn, 'SR-89') }]
      : [{ route: 'SR-89', displayRoute: 'SR-89 SB (From 50)', ccs: dirCC(ccBucket.conn, 'SR-89') }, { route: 'SR-88', displayRoute: 'SR-88 WB (Pass)', mpMin: 96.6, mpMax: 116, matchRe: /carson\s*pass|caples|red lake|pickett|hope/i, ccs: dirCC(ccBucket.main, 'SR-88', 96.6, 116) }, { route: 'SR-88', displayRoute: 'SR-88 WB (Spur)', mpMin: 85.1, mpMax: 96.5, matchRe: /silver lake|martin|carson\s*spur|kirkwood/i, ccs: dirCC(ccBucket.main, 'SR-88', 85.1, 96.5) }, { route: 'SR-88', displayRoute: 'SR-88 WB (Lower)', mpMin: 40, mpMax: 85, matchRe: /jackson|pine grove|red corral|buckhorn|dew\s*drop|cook|ham|lumber|peddler|iron/i, ccs: dirCC(ccBucket.main, 'SR-88', 40, 85) }];
  }

  const legs = rawLegs.map((leg) => {
    const legClosures = closuresForLeg(leg);
    const fullClosure = legClosures.find((c) => c.severity === 'full');
    const activeCC = leg.ccs.filter((c) => c.passengerCode !== 'R-0' && c.passengerCode !== 'RC');
    const highestCC = activeCC.length > 0 ? activeCC.map((c) => c.passengerCode).sort((a, b) => (CHAIN_RANK[b] || 0) - (CHAIN_RANK[a] || 0))[0] : 'R-0';
    const places = Array.from(new Set(activeCC.map((c) => c.name.split(' - ')[0].split(' (')[0]))).slice(0, 2);
    return { route: leg.route, displayRoute: leg.displayRoute, closed: Boolean(fullClosure), closureDetail: fullClosure ? fullClosure.detail : '', chain: highestCC, places };
  });

  const byRoute = (r) => legs.filter((l) => l.route === r);
  const anyClosed = (arr) => arr.some((l) => l.closed);
  let blocked = false;
  let altClosed = false;
  let altNote = '';
  if (corridorId === 'i80') {
    const i80Closed = anyClosed(byRoute('I-80'));
    const sr267Closed = anyClosed(byRoute('SR-267'));
    const lakeAltClosed = anyClosed(byRoute('SR-89')) || anyClosed(byRoute('SR-28'));
    blocked = i80Closed || (sr267Closed && lakeAltClosed);
    altClosed = !blocked && (sr267Closed || lakeAltClosed);
    if (altClosed) altNote = sr267Closed ? 'SR-267 closed; Kings Beach still reachable via SR-89/SR-28.' : 'SR-89/SR-28 closed; Kings Beach still reachable via SR-267.';
  } else if (corridorId === 'us50') {
    const us50Closed = anyClosed(byRoute('US-50'));
    const connClosed = anyClosed(byRoute('SR-89')) || anyClosed(byRoute('SR-88'));
    blocked = us50Closed;
    altClosed = !blocked && connClosed;
    if (altClosed) altNote = 'US-50 Placerville ↔ Heavenly open; SR-89/SR-88 connector closed.';
  } else if (corridorId === 'sr88') {
    const toKirkwood = legs.filter((l) => l.route === 'SR-88' && /lower|spur/i.test(l.displayRoute));
    const eastConn = legs.filter((l) => l.route === 'SR-89' || /pass/i.test(l.displayRoute));
    blocked = anyClosed(toKirkwood);
    altClosed = !blocked && anyClosed(eastConn);
    if (altClosed) altNote = 'Jackson ↔ Kirkwood open; Carson Pass / SR-89 east of Kirkwood closed.';
  }
  const coreLegs = corridorId === 'us50' ? legs.filter((l) => l.route === 'US-50' || l.route === 'SR-89') : legs;
  const highestChain = coreLegs.reduce((best, l) => ((CHAIN_RANK[l.chain] || 0) > (CHAIN_RANK[best] || 0) ? l.chain : best), 'R-0');
  const closedLegs = legs.filter((l) => l.closed).map((l) => l.displayRoute);
  const chainLegs = coreLegs.filter((l) => l.chain !== 'R-0').map((l) => `${l.displayRoute}: ${l.chain}${l.places.length ? ` (${l.places.join(', ')})` : ''}`);
  const closureReason = legs.find((l) => l.closed && l.closureDetail)?.closureDetail || '';
  return { blocked, altClosed, altNote, chain: highestChain, closedLegs, chainLegs, closureReason: closureReason.slice(0, 220) };
}

function detectEvents(corridorId, order, prev, curr) {
  if (!prev) return [];
  const label = CORRIDOR_LABELS[corridorId][order];
  const deepLink = `${SITE_URL}/?corridor=${corridorId}&dir=${order}`;
  const events = [];
  if (!prev.blocked && curr.blocked) {
    const details = [curr.closedLegs.length ? `Closed: ${curr.closedLegs.join(', ')}` : '', curr.closureReason || ''].filter(Boolean).join('\n');
    events.push({
      title: `🚨 ROAD CLOSED: ${label}`,
      body: details || `${label} is now CLOSED to passenger traffic.`,
      url: deepLink,
      tag: `tahoeroads-${corridorId}-${order}-closure`,
      urgent: true,
      urgency: 'high',
    });
  } else if (prev.blocked && !curr.blocked) {
    const chainNote = curr.chain !== 'R-0' ? `${curr.chain} chains active (${curr.chainLegs.join('; ') || 'check cameras'}).` : 'No chain controls posted.';
    events.push({
      title: `✅ REOPENED: ${label}`,
      body: `${label} has reopened! ${chainNote}${curr.altNote ? `\n${curr.altNote}` : ''}`,
      url: deepLink,
      tag: `tahoeroads-${corridorId}-${order}-closure`,
      urgent: true,
      urgency: 'high',
    });
  } else if (!curr.blocked && prev.chain !== curr.chain) {
    const prevRank = CHAIN_RANK[prev.chain] || 0;
    const currRank = CHAIN_RANK[curr.chain] || 0;
    if (curr.chain === 'R-0') {
      events.push({
        title: `☀️ CHAINS LIFTED: ${label}`,
        body: `Chain controls lifted (${prev.chain} → Clear) on ${label}.`,
        url: deepLink,
        tag: `tahoeroads-${corridorId}-${order}-chain`,
        urgent: false,
        urgency: 'normal',
      });
    } else {
      events.push({
        title: `⛓️ CHAINS ${curr.chain}: ${label}`,
        body: `Chain controls changed (${prev.chain} → ${curr.chain}).\n${curr.chainLegs.join('\n') || label}`,
        url: deepLink,
        tag: `tahoeroads-${corridorId}-${order}-chain`,
        urgent: currRank > prevRank && currRank >= 2,
        urgency: currRank > prevRank && currRank >= 2 ? 'high' : 'normal',
      });
    }
  }
  if (!curr.blocked && prev.altClosed !== curr.altClosed) {
    events.push({
      title: `${curr.altClosed ? '⚠️ ALT ROUTE CLOSED' : '✅ ALT ROUTE OPEN'}: ${label}`,
      body: curr.altClosed
        ? `${curr.altNote || 'Alternate connector closed.'}${curr.closureReason ? `\n${curr.closureReason}` : ''}`
        : `Alternate connector routes for ${label} are open again.`,
      url: deepLink,
      tag: `tahoeroads-${corridorId}-${order}-alt`,
      urgent: false,
      urgency: 'normal',
    });
  }
  return events;
}

async function loadActivePushSubscribers(kv) {
  const subscribers = [];
  let cursor = undefined;
  do {
    const listed = await kv.list({ prefix: 'push:', cursor, limit: 100 });
    for (const key of listed.keys || []) {
      const raw = await kv.get(key.name, 'json');
      if (!raw || !raw.subscription?.endpoint || !raw.routes) continue;
      if (['i80', 'us50', 'sr88'].some((id) => Boolean(raw.routes[id]?.enabled))) {
        subscribers.push({ kvKey: key.name, ...raw });
      }
    }
    cursor = listed.list_complete ? undefined : listed.cursor;
  } while (cursor);
  return subscribers;
}

async function runAlertCheck(env) {
  if (!env.ALERTS_KV || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_JWK) {
    console.error(JSON.stringify({ event: 'missing_config' }));
    return { ok: false, reason: 'missing_config' };
  }

  const subscribers = await loadActivePushSubscribers(env.ALERTS_KV);
  if (subscribers.length === 0) {
    console.log(JSON.stringify({ event: 'cron_skip', reason: 'no_active_subscribers' }));
    return { ok: true, skipped: true, subscribers: 0 };
  }

  const [d3Cc, d10Cc, d3Lcs, d10Lcs, ...chinResults] = await Promise.all([
    fetchJsonSafe(CALTRANS_D3_CC_URL),
    fetchJsonSafe(CALTRANS_D10_CC_URL),
    fetchJsonSafe(CALTRANS_D3_LCS_URL),
    fetchJsonSafe(CALTRANS_D10_LCS_URL),
    ...CHIN_ROUTES.map((r) => fetchChinRoute(r)),
  ]);

  const roadsRoutes = {};
  for (const r of chinResults) roadsRoutes[r.route] = r;

  const ccByCorridor = parseAllChainControls([...d3Cc.data, ...d10Cc.data]);
  const lcsByCorridor = parseActiveLcsClosures([...d3Lcs.data, ...d10Lcs.data]);

  const prevState = (await env.ALERTS_KV.get('state:corridors', 'json')) || null;
  const nextState = { ...(prevState || {}) };
  const allEventsByKey = {};
  let stateChanged = !prevState;

  for (const corId of ['i80', 'us50', 'sr88']) {
    const meta = CORRIDOR_LABELS[corId];
    const feedsHealthy =
      (!meta.requiresD3 || d3Cc.ok) &&
      (!meta.requiresD10 || d10Cc.ok) &&
      Boolean(roadsRoutes[meta.primaryChin]?.ok);
    if (!feedsHealthy) {
      console.warn(JSON.stringify({ event: 'feed_degraded', corridor: corId }));
      continue;
    }
    for (const order of ['eb', 'wb']) {
      const key = `${corId}:${order}`;
      const curr = evaluateCorridorDirection(corId, order, ccByCorridor, lcsByCorridor, roadsRoutes);
      const prev = prevState ? prevState[key] : null;
      if (!prev || prev.blocked !== curr.blocked || prev.altClosed !== curr.altClosed || prev.chain !== curr.chain) {
        stateChanged = true;
        if (prev) allEventsByKey[key] = detectEvents(corId, order, prev, curr);
      }
      nextState[key] = curr;
    }
  }

  let notificationsSent = 0;
  let expiredRemoved = 0;

  for (const sub of subscribers) {
    let subGone = false;
    for (const corId of ['i80', 'us50', 'sr88']) {
      if (subGone) break;
      const pref = sub.routes[corId];
      if (!pref || !pref.enabled) continue;
      const dirs = pref.dir === 'eb' ? ['eb'] : pref.dir === 'wb' ? ['wb'] : ['eb', 'wb'];
      for (const d of dirs) {
        if (subGone) break;
        for (const evt of allEventsByKey[`${corId}:${d}`] || []) {
          try {
            const res = await sendWebPush(
              sub.subscription,
              { title: evt.title, body: evt.body, url: evt.url, tag: evt.tag, urgent: evt.urgent },
              env,
              evt.urgency
            );
            if (res.ok) {
              notificationsSent++;
            } else if (res.gone) {
              await env.ALERTS_KV.delete(sub.kvKey);
              expiredRemoved++;
              subGone = true;
              break;
            } else {
              console.warn(JSON.stringify({ event: 'webpush_http_error', status: res.status, corridor: corId }));
            }
          } catch (err) {
            console.error(JSON.stringify({ event: 'webpush_send_error', error: String(err) }));
          }
        }
      }
    }
  }

  if (stateChanged) {
    nextState._updatedAt = new Date().toISOString();
    await env.ALERTS_KV.put('state:corridors', JSON.stringify(nextState));
  }

  const summary = { event: 'cron_complete', subscribers: subscribers.length, stateChanged, notificationsSent, expiredRemoved };
  console.log(JSON.stringify(summary));
  return { ok: true, ...summary };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runAlertCheck(env));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      const cached = env.ALERTS_KV ? await env.ALERTS_KV.get('state:corridors', 'json') : null;
      return new Response(
        JSON.stringify({
          ok: true,
          worker: 'tahoeroads-alerts-cron',
          channel: 'web-push',
          schedule: '*/5 * * * *',
          lastSnapshotAt: cached?._updatedAt || null,
        }),
        { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      );
    }
    return new Response('TahoeRoads Web Push Alerts Cron Worker is running.', { status: 200 });
  },
};
