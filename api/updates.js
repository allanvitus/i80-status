/**
 * GET /api/updates
 * Aggregates real-time Sierra corridor updates across:
 *   - i80  : I-80 (Colfax <-> Truckee) + Kings Beach (SR-267 / SR-89 / SR-28)
 *   - us50 : US-50 (Placerville <-> Heavenly) + SR-89 Luther Pass (to SR-88 Kirkwood)
 *   - sr88 : SR-88 (Jackson <-> Kirkwood <-> Carson Pass) + SR-89 Luther Pass (to US-50 Heavenly)
 *
 * Sources:
 *  1. Official CHP Live CAD XML feed (TKCC: Truckee & South Lake, SACC: Gold Run & Placerville, STCC: Amador)
 *  2. Optional live X/Twitter API v2 posts from @CHP_Truckee, @CHPPlacerville, @CHPSouthLake,
 *     @CaltransDist3, and @CaltransDist10 when X_BEARER_TOKEN is set.
 */

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHP_XML_URL = 'https://media.chp.ca.gov/sa_xml/sa.xml';

const I80_KEYWORD_RE =
  /\b(i-?80|hwy\s*80|\b80\s*(eb|wb)\b|sr-?267|hwy\s*267|\b267\s+(kings|northstar|truckee|brockway|nb|sb|eb|wb)\b|sr-?28|colfax|gold\s*run|alta|baxter|drum|whitmore|blue\s*canyon|emigrant|nyack|yuba\s*gap|cisco|kingvale|soda\s*springs|donner|castle\s*peak|truckee|northstar|brockway|kings\s*beach|tahoe\s*city|dollar\s*hill|olympic\s*valley|applegate)\b/i;

const US50_KEYWORD_RE =
  /\b(us-?\s*50|hwy\s*50|\b50\s*(eb|wb|e|w)\b|\b(eb|wb)\s*50\b|\b50\s*r[123]\b|placerville|camino|pollock\s*pines|sly\s*park|fresh\s*pond|riverton|ice\s*house|kyburz|sand\s*fl?t|fred'?s\s*place|wright'?s\s*lake|strawberry|twin\s*bridges|sierra[\s-]at[\s-]tahoe|echo\s*summit|meyers|pioneer\s*tr|south\s*lake|heavenly|ski\s*run|stateline|sawmill|christmas\s*valley|luther\s*pass)\b/i;

const SR88_KEYWORD_RE =
  /\b(sr-?\s*88|hwy\s*88|\b88\s*(eb|wb|e|w|r[123])\b|\b(eb|wb)\s*88\b|jackson|pine\s*grove|red\s*corral|buckhorn|shake\s*ridge|panther\s*creek|dew\s*drop|dewdrop|cook'?s\s*station|ham'?s\s*station|lumber\s*yard|peddler|iron\s*m(?:t|tn)|silver\s*lake|martin\s*meadow|carson\s*spur|kirkwood|caples\s*lake|carson\s*pass|red\s*lake|pickett'?s?\s*jct|hope\s*valley|woodfords|luther\s*pass)\b/i;

const SR89_LUTHER_RE =
  /\b(luther\s*pass|christmas\s*valley|pickett'?s?\s*jct|meyers.*89|89.*meyers|89.*88|88.*89)\b/i;

const OUT_GLOBAL_RE =
  /\b(bay\s*bridge|san\s*francisco|solano|shasta|mccloud|siskiyou|plumas|sattley|sierraville|woodland|north\s*sac|south\s*sac|west\s*sac|east\s*sac|norwood|madison|causeway|richards\s*blvd|mather\s*field|sunrise\s*blvd|zinfandel|harbor\s*blvd|26th\s*st|sr-?4\b|big\s*trees|mt\s*reba|arnold|monitor\s*pass|emerald\s*bay|bliss\s*state|bliss\s*park|ebrights|marysville|sr-?20|sr-?99|i-?5\b)\b/i;

const TRUCK_ONLY_RE =
  /\b(tractor[/\s-](?:semi(?:trailer)?|trlr|trailer)|semi'?s|big\s*rig|double\s*trailer|commercial\s*(veh|truck)|(?:still\s+)?holding\s+trucks\b|trucks?\s*(?:screens?|being\s*turned|screened|(?:at\s+)?maximum|max|prohibited|brake\s*check|to\s*be\s*turned)|permit\s*loads?)\b/i;

function isTruckOnlyUpdate(text) {
  const s = String(text || '');
  if (!TRUCK_ONLY_RE.test(s)) return false;
  if (/\b(all\s+other\s+veh|passenger|rel(?:eased)?\s+for\s+all\s+other)\b/i.test(s)) return false;
  return true;
}

function unquote(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/^"+|"+$/g, '')
    .trim();
}

function extractTag(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? unquote(m[1]) : '';
}

function parseChpTimestamp(str) {
  const clean = String(str || '').replace(/\s+/g, ' ').trim();
  const m = clean.match(/^([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})\s+(\d{1,2}):(\d{2})(AM|PM)$/i);
  if (!m) return 0;
  let hr = parseInt(m[4], 10);
  const min = parseInt(m[5], 10);
  const ampm = m[6].toUpperCase();
  if (ampm === 'PM' && hr < 12) hr += 12;
  if (ampm === 'AM' && hr === 12) hr = 0;
  const isoGuess = `${m[1]} ${m[2]}, ${m[3]} ${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}:00 GMT-0800`;
  const ms = Date.parse(isoGuess);
  return Number.isNaN(ms) ? 0 : ms;
}

function classifyCorridors(text, area = '') {
  if (OUT_GLOBAL_RE.test(text)) return [];
  const corridors = new Set();

  if (I80_KEYWORD_RE.test(text) && !/\b(us-?\s*50|hwy\s*50|sr-?\s*88|hwy\s*88|carson\s*pass|carson\s*spur|luther\s*pass|echo\s*summit|meyers|placerville|kirkwood)\b/i.test(text)) {
    corridors.add('i80');
  }
  if (US50_KEYWORD_RE.test(text) && !/\b(i-?80|hwy\s*80|sr-?267|donner|kingvale|colfax|truckee|sr-?\s*88|hwy\s*88|carson\s*spur|dew\s*drop|pine\s*grove)\b/i.test(text)) {
    corridors.add('us50');
  }
  if (SR88_KEYWORD_RE.test(text) && !/\b(i-?80|hwy\s*80|sr-?267|donner|kingvale|colfax|truckee|us-?\s*50|hwy\s*50|echo\s*summit|placerville)\b/i.test(text)) {
    corridors.add('sr88');
  }
  // SR-89 Luther Pass & Carson Pass / Picketts Jct connectors apply to BOTH US-50 (Heavenly) and SR-88 (Kirkwood)
  if (SR89_LUTHER_RE.test(text) || /\bcarson\s*pass\b/i.test(text)) {
    corridors.add('us50');
    corridors.add('sr88');
  }

  // Fallback for SR-89 North (Truckee <-> Tahoe City) only when Truckee area
  if (corridors.size === 0 && /\b(sr-?89|89s|89n)\b/i.test(text)) {
    if (/truckee|olympic|tahoe\s*city|squaw|alpine\s*meadows/i.test(`${area} ${text}`)) {
      corridors.add('i80');
    } else if (/south\s*lake|meyers|alpine|woodfords|luther/i.test(`${area} ${text}`)) {
      corridors.add('us50');
      corridors.add('sr88');
    }
  }

  return Array.from(corridors);
}

function chpMetaFor(area, corridors) {
  const a = String(area || '').toLowerCase();
  if (a.includes('placerville')) {
    return { sourceLabel: 'CHP Placerville CAD', handle: '@CHPPlacerville' };
  }
  if (a.includes('south lake')) {
    return { sourceLabel: 'CHP South Lake CAD', handle: '@CHPSouthLake' };
  }
  if (a.includes('amador') || a.includes('san andreas')) {
    return { sourceLabel: 'CHP Amador CAD', handle: 'CHP Amador (CAD)' };
  }
  if (a.includes('gold run')) {
    return { sourceLabel: 'CHP Gold Run CAD', handle: '@CHP_Truckee' };
  }
  if (corridors.includes('sr88') && !corridors.includes('i80')) {
    return { sourceLabel: 'CHP Amador / SLT CAD', handle: '@CHPSouthLake' };
  }
  if (corridors.includes('us50') && !corridors.includes('i80')) {
    return { sourceLabel: 'CHP South Lake / PVL CAD', handle: '@CHPSouthLake' };
  }
  return { sourceLabel: 'CHP Truckee CAD', handle: '@CHP_Truckee' };
}

async function fetchChpAllCorridors() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(CHP_XML_URL, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal
    });
    clearTimeout(timeout);
    if (!resp.ok) throw new Error(`CHP XML HTTP ${resp.status}`);
    const xml = await resp.text();

    const dispatchBlocks = [];
    for (const dispId of ['TKCC', 'SACC', 'STCC']) {
      const re = new RegExp(`<Dispatch\\s+ID\\s*=\\s*"${dispId}"[^>]*>([\\s\\S]*?)</Dispatch>`, 'i');
      const m = xml.match(re);
      if (m) dispatchBlocks.push({ dispId, body: m[1] });
    }

    const items = [];
    const dedupeSet = new Set();

    for (const { dispId, body } of dispatchBlocks) {
      const logMatches = body.matchAll(/<Log\s+ID\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)<\/Log>/gi);
      for (const lm of logMatches) {
        const logId = lm[1];
        const logXml = lm[2];
        const logTime = extractTag(logXml, 'LogTime');
        const logType = extractTag(logXml, 'LogType');
        const location = extractTag(logXml, 'Location');
        const locationDesc = extractTag(logXml, 'LocationDesc');
        const area = extractTag(logXml, 'Area');

        const details = [];
        for (const dm of logXml.matchAll(/<details>([\s\S]*?)<\/details>/gi)) {
          const dTime = extractTag(dm[1], 'DetailTime');
          const dText = extractTag(dm[1], 'IncidentDetail')
            .replace(/^\[\d+\]\s*/, '')
            .replace(/^\[Notification\]\s*\[CHP\]-?/i, '')
            .replace(/^\^/, '')
            .trim();
          if (dText) {
            details.push({ time: dTime, epoch: parseChpTimestamp(dTime), text: dText });
          }
        }

        // Consolidated master logs: Truckee (**12/29 CHAINS**), South Lake (**12/29 CLOSURES** / 2063 Hopi),
        // Placerville (3031 Lo Hi Way / *** PVL ... ***), Amador (Amador / Calaveras Co)
        const isMasterLog =
          /\*\*\d+\/\d+\s+(CHAINS|CLOSURES)\*\*/i.test(locationDesc) ||
          /\*\*\*\s*PVL/i.test(locationDesc) ||
          /3031 Lo Hi Way|2063 Hopi Ave|10475 Pioneer Trl|Amador\s*\/\s*Calaveras/i.test(location);

        if (isMasterLog) {
          for (const d of details) {
            if (/^OLD HWY 40\b|PV#\s*\d+|BM\s*\d+/i.test(d.text)) continue;
            const corridors = classifyCorridors(d.text, area);
            if (corridors.length === 0) continue;

            const normKey = `${corridors.join(',')}|${d.text.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 38)}`;
            if (dedupeSet.has(normKey)) continue;
            dedupeSet.add(normKey);

            const meta = chpMetaFor(area, corridors);
            items.push({
              id: `chp-${logId}-${d.epoch}-${d.text.slice(0, 14)}`,
              corridors,
              source: 'chp',
              sourceLabel: meta.sourceLabel,
              handle: meta.handle,
              category: /closed|closure|holding\s*traf/i.test(`${logType} ${d.text}`) ? 'closure' : 'chains',
              isTruckOnly: isTruckOnlyUpdate(d.text),
              title: `${logType.replace(/^[^-]+-/, '')} · ${area || dispId}`,
              text: d.text,
              timestamp: d.time || logTime,
              epoch: d.epoch || parseChpTimestamp(logTime),
              url: 'https://cad.chp.ca.gov/'
            });
          }
          continue;
        }

        // Skip internal yard logs with no useful details
        if (/^SNOW Information$/i.test(logType) && details.length === 0) continue;
        if (/CALTRANS YARD|MEYERS CAL TRANS/i.test(locationDesc) && details.length === 0) continue;

        const isSacMetroArea = /north\s*sac|south\s*sac|east\s*sac|woodland|sacramento|west\s*sac|davis|dixon|vacaville|stockton|tracy|modesto/i.test(area);
        if (isSacMetroArea) continue;

        const incidentText = `${location} ${locationDesc} ${details.map((d) => d.text).join(' ')}`;
        const combined = `${area} ${incidentText}`;
        if (OUT_GLOBAL_RE.test(`${location} ${locationDesc}`)) continue;

        const corridors = classifyCorridors(incidentText, area);
        if (corridors.length === 0) continue;

        // Extra geographic guard for SACC Placerville incidents so urban El Dorado Hills / Bass Lake west of Placerville aren't mixed in
        if (dispId === 'SACC' && corridors.includes('us50') && /bass\s*lake|latrobe|sophia|green\s*valley|el\s*dorado\s*hills|cameron\s*park|shingle\s*springs/i.test(combined)) {
          continue;
        }
        if (dispId === 'SACC' && corridors.includes('i80') && !/colfax|gold\s*run|applegate|baxter|whitmore|blue\s*canyon|kingvale|nyack|emigrant|cisco|soda\s*springs|donner/i.test(combined)) {
          continue;
        }

        const usefulNotes = details
          .filter((d) => !OUT_GLOBAL_RE.test(d.text) && !/PV#\s*\d+|BM\s*\d+/i.test(d.text))
          .slice(0, 2);

        const latestEpoch = usefulNotes[0]?.epoch || parseChpTimestamp(logTime);
        const latestTime = usefulNotes[0]?.time || logTime;
        const cleanType = logType.replace(/^\d+-/, '');
        const summaryText = usefulNotes.length > 0
          ? `${location}${locationDesc && !locationDesc.startsWith('**') ? ` (${locationDesc})` : ''} — ${usefulNotes.map((n) => n.text).join(' · ')}`
          : `${location}${locationDesc && !locationDesc.startsWith('**') ? ` · ${locationDesc}` : ''}`;

        const meta = chpMetaFor(area, corridors);
        items.push({
          id: `chp-${logId}`,
          corridors,
          source: 'chp',
          sourceLabel: meta.sourceLabel,
          handle: meta.handle,
          category: /closure/i.test(logType) ? 'closure' : /collision|spinout|hazard|slide/i.test(logType) ? 'incident' : 'snow',
          isTruckOnly: isTruckOnlyUpdate(summaryText),
          title: cleanType,
          text: summaryText,
          timestamp: latestTime,
          epoch: latestEpoch,
          url: 'https://cad.chp.ca.gov/'
        });
      }
    }

    return { ok: true, items };
  } catch (err) {
    clearTimeout(timeout);
    return { ok: false, error: String(err?.message || err), items: [] };
  }
}

async function fetchXApiUpdates() {
  const token = process.env.X_BEARER_TOKEN;
  if (!token) {
    return { configured: false, items: [] };
  }

  const query = encodeURIComponent(
    '(from:CHP_Truckee OR from:CHPPlacerville OR from:CHPSouthLake OR from:CaltransDist3 OR from:CaltransDist10) -is:retweet'
  );
  const url = `https://api.x.com/2/tweets/search/recent?query=${query}&max_results=30&tweet.fields=created_at,author_id&expansions=author_id&user.fields=username,name`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal
    });
    clearTimeout(timeout);
    if (!resp.ok) throw new Error(`X API HTTP ${resp.status}`);
    const json = await resp.json();

    const users = new Map((json.includes?.users || []).map((u) => [u.id, u]));
    const items = [];
    for (const tw of json.data || []) {
      const text = tw.text || '';
      const user = users.get(tw.author_id);
      const username = user?.username || 'CaltransDist3';
      const uLow = username.toLowerCase();
      const corridors = classifyCorridors(text, uLow.includes('placerville') ? 'Placerville' : uLow.includes('southlake') ? 'South Lake' : '');
      if (corridors.length === 0) continue;

      const isChp = uLow.includes('chp');
      const createdMs = Date.parse(tw.created_at) || 0;
      items.push({
        id: `x-${tw.id}`,
        corridors,
        source: isChp ? 'chp_x' : 'caltrans_x',
        sourceLabel: `${user?.name || username} (X)`,
        handle: `@${username}`,
        category: /closed|closure/i.test(text) ? 'closure' : /chain|r-?1|r-?2|r-?3/i.test(text) ? 'chains' : 'social',
        isTruckOnly: isTruckOnlyUpdate(text),
        title: `@${username}`,
        text,
        timestamp: tw.created_at,
        epoch: createdMs,
        url: `https://x.com/${username}/status/${tw.id}`
      });
    }

    return { configured: true, ok: true, items };
  } catch (err) {
    return { configured: true, ok: false, error: String(err?.message || err), items: [] };
  }
}

export default async function handler(_req, res) {
  const [chpRes, xRes] = await Promise.all([fetchChpAllCorridors(), fetchXApiUpdates()]);

  const items = [...xRes.items, ...chpRes.items]
    .sort((a, b) => (b.epoch || 0) - (a.epoch || 0))
    .slice(0, 60);

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
  res.status(200).json({
    fetchedAt: Date.now(),
    xApiConfigured: xRes.configured,
    chpOk: chpRes.ok,
    items
  });
}
