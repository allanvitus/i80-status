/* ==========================================================================
   Directional Filtering, Closures, 4-Leg Monitor & Conditions Drawer
   Supports I-80 (Colfax <-> Kings Beach), US-50 (Placerville <-> Heavenly + SR-89),
   and SR-88 (Jackson <-> Kirkwood + SR-89)
   ========================================================================== */
function humanizeCaltransPlace(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s
    .replace(/\bJWO\b/gi, 'W of')
    .replace(/\bJEO\b/gi, 'E of')
    .replace(/\bWO\b/gi, 'W of')
    .replace(/\bEO\b/gi, 'E of')
    .replace(/\bJCT\b/gi, 'Jct')
    .replace(/\bHWY\b/gi, 'Hwy')
    .replace(/\s+-\s+/g, ' – ');
  // Only title-case when the string is predominantly ALL-CAPS Caltrans telemetry
  const letters = s.replace(/[^a-zA-Z]/g, '');
  const upperCount = (s.match(/[A-Z]/g) || []).length;
  if (letters.length >= 4 && upperCount / letters.length > 0.72) {
    const keepUpper = new Set(['I-80', 'US-50', 'SR-88', 'SR-89', 'SR-267', 'SR-28', 'EB', 'WB', 'NB', 'SB', 'R-1', 'R-2', 'R-3', 'R-0', 'W', 'E', 'N', 'S', 'CA', 'CHP']);
    const lowerWords = new Set(['of', 'at', 'to', 'in', 'on', 'the', 'and', 'for', 'or', 'by', 'from', 'near', 'via']);
    s = s
      .toLowerCase()
      .replace(/\b([a-z0-9'-]+)\b/g, (word, _g, idx) => {
        const up = word.toUpperCase();
        if (keepUpper.has(up)) return up;
        if (idx > 0 && lowerWords.has(word)) return word;
        return word.charAt(0).toUpperCase() + word.slice(1);
      });
  }
  return s.replace(/\s+/g, ' ').trim();
}

function formatClosureBannerText(c) {
  const cleanTitle = humanizeCaltransPlace(stripLeadingRoutePrefix(c.title, c.route).replace(/^CLOSED\s+at\s+/i, ''));
  let detail = humanizeCaltransPlace(c.detail || '');
  // Strip duplicated location prefix (e.g. "Peddler Vista (East) — Closed to traffic.")
  if (cleanTitle) {
    const escaped = cleanTitle.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
    detail = detail.replace(new RegExp(`^${escaped}\\s*(?:\\(([^)]+)\\))?\\s*[—–:-]*\\s*`, 'i'), (_m, dir) =>
      dir ? `${dir}bound · ` : ''
    );
  }
  detail = detail.replace(/\b(East|West|North|South)boundbound\b/gi, '$1bound').trim();
  return { title: cleanTitle || c.route, detail: detail || 'Closed to traffic.' };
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

function matchesTravelDirection(route, rawDir, order = state.order, corridorId = state.corridor) {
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
      // Placerville -> Heavenly (US-50 EB), then SR-89 SB (Luther Pass) -> SR-88 WB (Carson Pass -> Kirkwood)
      if (r === 'US-50') return code === 'e';
      if (r === 'SR-89') return code === 's';
      if (r === 'SR-88') return code === 'w';
    } else {
      // Kirkwood -> SR-88 EB (Carson Pass) -> SR-89 NB (Luther Pass) -> Heavenly -> Placerville (US-50 WB)
      if (r === 'US-50') return code === 'w';
      if (r === 'SR-89') return code === 'n';
      if (r === 'SR-88') return code === 'e';
    }
  } else if (corridorId === 'sr88') {
    if (order === 'eb') {
      // Jackson -> Kirkwood -> Carson Pass (SR-88 EB) -> Picketts Jct -> SR-89 NB (Luther Pass) -> Heavenly
      if (r === 'SR-88') return code === 'e';
      if (r === 'SR-89') return code === 'n';
    } else {
      // Heavenly -> SR-89 SB (Luther Pass) -> Picketts Jct -> Carson Pass -> Kirkwood -> Jackson (SR-88 WB)
      if (r === 'SR-88') return code === 'w';
      if (r === 'SR-89') return code === 's';
    }
  }
  return true;
}

function parseChinTimestampToSortable(text) {
  // Matches Caltrans CHIN inline timestamps like "at 1332 hrs on 12/31/26"
  const m = String(text || '').match(/\bat\s+(\d{2})(\d{2})\s*hrs?\s+on\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/i);
  if (!m) return null;
  const hh = m[1];
  const mm = m[2];
  const mo = m[3].padStart(2, '0');
  const dd = m[4].padStart(2, '0');
  const yr = m[5].length === 2 ? `20${m[5]}` : m[5];
  return `${yr}-${mo}-${dd} ${hh}:${mm}:00`;
}

function sortableToMinutes(tsStr) {
  if (!tsStr) return null;
  const m = String(tsStr).match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000;
}

function buildClosuresAndLegsForCorridor(roadsData, corridorId, order = state.order) {
  const isEB = order === 'eb';
  const ccBucket = state.chainControlsByCorridor[corridorId] || { main: [], conn: [] };
  const lcsList = state.lcsByCorridor[corridorId] || [];
  const closures = [];

  const allDirCC = [...ccBucket.main, ...ccBucket.conn].filter((cc) => {
    if (matchesTravelDirection(cc.route, cc.direction, order, corridorId)) return true;
    // SR-88 east of Pine Grove is a 2-lane undivided highway; a ROAD CLOSED checkpoint closes both directions
    if (corridorId === 'sr88' && cc.route === 'SR-88' && cc.isClosed && cc.milepost >= 60 && cc.milepost <= 96.5) return true;
    return false;
  });

  // 1. Add RC / ROAD CLOSED checkpoints from Caltrans CC for active direction
  allDirCC
    .filter((cc) => cc.isClosed)
    .forEach((cc) => {
      const nicePlace = humanizeCaltransPlace(cc.name);
      const dirText = cc.direction ? `${humanizeCaltransPlace(cc.direction)}bound` : cc.route;
      closures.push({
        source: corridorId === 'i80' ? 'Caltrans D3 CC' : 'Caltrans CC',
        route: cc.route,
        severity: 'full',
        direction: cc.direction,
        milepost: cc.milepost,
        beginMP: cc.milepost,
        endMP: cc.milepost,
        lat: cc.lat,
        lon: cc.lon,
        title: `${cc.route} Closed at ${nicePlace}`,
        detail: `${dirText} · ${cc.passengerDesc || 'Closed to traffic.'}`
      });
    });

  // 2. Add active LCS full/lane/facility closures for active direction
  lcsList
    .filter((lcs) => !lcs.isShoulderOnly && matchesTravelDirection(lcs.route, lcs.direction, order, corridorId))
    .forEach((lcs) => {
      const span = lcs.endName && lcs.endName !== lcs.beginName ? `${lcs.beginName} → ${lcs.endName}` : lcs.beginName;
      const severity = lcs.isFacilityOnly ? 'facility' : lcs.isFullRoad ? 'full' : 'lane';
      const title = lcs.isFacilityOnly
        ? `${lcs.route} ${lcs.facility || 'Facility'} Closed · ${lcs.endName || lcs.beginName}`
        : lcs.isFullRoad
          ? `${lcs.route} FULL CLOSURE · ${span}`
          : `${lcs.route} ${lcs.typeOfClosure} · ${span}`;
      closures.push({
        source: 'Caltrans LCS',
        route: lcs.route,
        severity,
        direction: lcs.direction,
        milepost: lcs.beginMP,
        beginMP: lcs.beginMP,
        endMP: lcs.endMP,
        lat: lcs.lat,
        lon: lcs.lon,
        title,
        detail: `${lcs.typeOfWork || 'Closure'}${lcs.isFacilityOnly ? '' : ` · Lanes closed: ${lcs.lanesClosed || 'Active'}${lcs.totalLanes ? '/' + lcs.totalLanes : ''}`} (${lcs.endTimeLabel})`
      });
    });

  // 3. Add CHIN bulletins for active direction (filter truck-only unless Truck Info is ON)
  // Reconcile legacy CHIN text against authoritative live Caltrans CWWP2 (CC + LCS / QuickMap):
  // When live CC checkpoints exist for that route+direction and ALL report open (zero RC) with zero
  // active full LCS closures, only trust a CHIN closure as blocking if it carries an explicit timestamp
  // strictly newer than the latest CC update (and <= 3h old). Stale or untimestamped zombie CHIN text
  // (such as Caltrans stripping the timestamp off an old closure hours after reopening) is demoted to
  // 'stale' (CHIN NOTICE in the drawer) so it never falsely overrides live QuickMap/CC status.
  const nowMinPacific = sortableToMinutes(
    new Date(Date.now() - 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
  );
  parseChinClosures(roadsData, corridorId)
    .filter((item) => matchesTravelDirection(item.route, item.direction, order, corridorId))
    .filter((item) => state.showTruckInfo || item.severity !== 'truck')
    .forEach((item) => {
      if (item.severity === 'full') {
        const routeCCs = allDirCC.filter((cc) => cc.route === item.route);
        const hasLiveClosedCC = routeCCs.some((cc) => cc.isClosed);
        const hasLiveFullLcs = closures.some((c) => c.source === 'Caltrans LCS' && c.route === item.route && c.severity === 'full');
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
            closures.push({
              ...item,
              severity: 'stale',
              title: `${item.route} Unconfirmed CHIN Notice`,
              detail: `${item.detail} (Live Caltrans QuickMap/CC checkpoints show this route open — legacy CHIN text may be stale; verify on cameras.)`
            });
            return;
          }
        }
      }
      closures.push(item);
    });

  const rank = { full: 4, lane: 3, truck: 2, facility: 1, stale: 0 };
  const routeOrders = {
    i80: isEB ? { 'I-80': 1, 'SR-267': 2, 'SR-89': 3, 'SR-28': 4 } : { 'SR-267': 1, 'SR-28': 2, 'SR-89': 3, 'I-80': 4 },
    us50: isEB ? { 'US-50': 1, 'SR-89': 2, 'SR-88': 3 } : { 'SR-88': 1, 'SR-89': 2, 'US-50': 3 },
    sr88: isEB ? { 'SR-88': 1, 'SR-89': 2 } : { 'SR-89': 1, 'SR-88': 2 }
  };
  const rOrder = routeOrders[corridorId] || routeOrders.i80;
  closures.sort((a, b) =>
    (rank[b.severity] || 0) - (rank[a.severity] || 0) ||
    (rOrder[a.route] || 9) - (rOrder[b.route] || 9)
  );

  // Separate connector closures/legs for US-50 (to Kirkwood) & SR-88 (to Heavenly)
  // so the main corridor status, banner & elevation profile stay strictly focused on the destination!
  const isMainCorridorClosure = (c) => {
    if (corridorId === 'i80') return true;
    if (corridorId === 'us50') return c.route === 'US-50';
    if (corridorId === 'sr88') {
      if (c.route !== 'SR-88') return false;
      const mp = c.beginMP || c.milepost || 0;
      if (mp > 96.5) return false;
      if (mp === 0 && /carson\s*pass|caples|red\s*lake|picketts|east\s+jct\s+of\s+sr\s*89/i.test(`${c.title} ${c.detail}`)) return false;
      return true;
    }
    return true;
  };
  const mainClosures = closures.filter(isMainCorridorClosure);
  const connectorClosures = closures.filter((c) => !isMainCorridorClosure(c));

  // Helper to filter CCs by direction + optional milepost window
  const dirCC = (list, routeFilter, mpMin = -Infinity, mpMax = Infinity, anyDir = false) =>
    list.filter(
      (c) =>
        (!routeFilter || c.route === routeFilter) &&
        (anyDir || matchesTravelDirection(c.route, c.direction, order, corridorId)) &&
        c.milepost >= mpMin &&
        c.milepost <= mpMax
    );

  // Helper to match closures to a specific leg (route + optional MP/keyword window)
  const closuresForLeg = (leg, sourceList = closures) =>
    sourceList.filter((c) => {
      if (c.route !== leg.route) return false;
      if (leg.mpMin === undefined && leg.mpMax === undefined) return true;
      const mp = c.beginMP || c.milepost || 0;
      if (mp > 0) return mp >= leg.mpMin && mp <= leg.mpMax;
      if (leg.matchRe) return leg.matchRe.test(`${c.title} ${c.detail}`);
      return true;
    });

  let rawLegs = [];
  let rawConnectorLegs = [];
  if (corridorId === 'i80') {
    rawLegs = isEB
      ? [
          { route: 'I-80', displayRoute: 'I-80 EB', span: 'Colfax → Donner Summit → Truckee', clearDetail: 'Eastbound clear · No closures or chain controls', ccs: dirCC(ccBucket.main, 'I-80') },
          { route: 'SR-267', displayRoute: 'SR-267 SB', span: 'Truckee → Brockway Summit → Kings Beach (Direct)', clearDetail: 'Southbound clear via Brockway Summit (7,179 ft)', ccs: dirCC(ccBucket.conn, 'SR-267') },
          { route: 'SR-89', displayRoute: 'SR-89 SB', span: 'Truckee → Olympic Valley → Tahoe City (Lake Alt)', clearDetail: 'Southbound clear toward Tahoe City & SR-28', ccs: dirCC(ccBucket.conn, 'SR-89') },
          { route: 'SR-28', displayRoute: 'SR-28 EB', span: 'Tahoe City → Dollar Hill → Kings Beach (Lake Alt)', clearDetail: 'Eastbound clear along North Shore to Kings Beach', ccs: dirCC(ccBucket.conn, 'SR-28') }
        ]
      : [
          { route: 'SR-267', displayRoute: 'SR-267 NB', span: 'Kings Beach → Brockway Summit → Truckee (Direct)', clearDetail: 'Northbound clear via Brockway Summit (7,179 ft)', ccs: dirCC(ccBucket.conn, 'SR-267') },
          { route: 'SR-28', displayRoute: 'SR-28 WB', span: 'Kings Beach → Dollar Hill → Tahoe City (Lake Alt)', clearDetail: 'Westbound clear along North Shore to Tahoe City', ccs: dirCC(ccBucket.conn, 'SR-28') },
          { route: 'SR-89', displayRoute: 'SR-89 NB', span: 'Tahoe City → Olympic Valley → Truckee (Lake Alt)', clearDetail: 'Northbound clear toward I-80 in Truckee', ccs: dirCC(ccBucket.conn, 'SR-89') },
          { route: 'I-80', displayRoute: 'I-80 WB', span: 'Truckee → Donner Summit → Colfax', clearDetail: 'Westbound clear · No closures or chain controls', ccs: dirCC(ccBucket.main, 'I-80') }
        ];
  } else if (corridorId === 'us50') {
    rawLegs = isEB
      ? [
          { route: 'US-50', displayRoute: 'US-50 EB (Foothills)', span: 'Placerville → Pollock Pines → Riverton', clearDetail: 'Eastbound clear through foothills', mpMin: 44, mpMax: 68, matchRe: /placerville|camino|pollock|sly park|fresh pond|riverton/i, ccs: dirCC(ccBucket.main, 'US-50', 44, 68) },
          { route: 'US-50', displayRoute: 'US-50 EB (Sierra)', span: 'Kyburz → Strawberry → Twin Bridges', clearDetail: 'Eastbound clear climbing to Echo Summit', mpMin: 68.1, mpMax: 90, matchRe: /kyburz|sand flat|fred|wright|strawberry|twin bridges|sierra/i, ccs: dirCC(ccBucket.main, 'US-50', 68.1, 90) },
          { route: 'US-50', displayRoute: 'US-50 EB (Summit)', span: 'Echo Summit (7,377\') → Meyers → Heavenly', clearDetail: 'Eastbound clear over Echo Summit into Heavenly', mpMin: 90.1, mpMax: 110, matchRe: /echo|meyers|pioneer|south lake|heavenly|ski run|stateline/i, ccs: dirCC(ccBucket.main, 'US-50', 90.1, 110) }
        ]
      : [
          { route: 'US-50', displayRoute: 'US-50 WB (Summit)', span: 'Heavenly → Meyers → Echo Summit (7,377\')', clearDetail: 'Westbound clear leaving Heavenly over Echo Summit', mpMin: 90.1, mpMax: 110, matchRe: /echo|meyers|pioneer|south lake|heavenly|ski run|stateline/i, ccs: dirCC(ccBucket.main, 'US-50', 90.1, 110) },
          { route: 'US-50', displayRoute: 'US-50 WB (Sierra)', span: 'Twin Bridges → Strawberry → Kyburz', clearDetail: 'Westbound clear descending Sierra grade', mpMin: 68.1, mpMax: 90, matchRe: /kyburz|sand flat|fred|wright|strawberry|twin bridges|sierra/i, ccs: dirCC(ccBucket.main, 'US-50', 68.1, 90) },
          { route: 'US-50', displayRoute: 'US-50 WB (Foothills)', span: 'Riverton → Pollock Pines → Placerville', clearDetail: 'Westbound clear to Placerville', mpMin: 44, mpMax: 68, matchRe: /placerville|camino|pollock|sly park|fresh pond|riverton/i, ccs: dirCC(ccBucket.main, 'US-50', 44, 68) }
        ];
    rawConnectorLegs = [
      { route: 'SR-89', displayRoute: 'SR-89 Luther Pass', span: 'Meyers (US-50) ↔ Picketts Jct', clearDetail: 'Open over Luther Pass (7,740\')', ccs: dirCC(ccBucket.conn, 'SR-89', -Infinity, Infinity, true) },
      { route: 'SR-88', displayRoute: 'SR-88 Carson Pass', span: 'Picketts Jct ↔ Kirkwood', clearDetail: 'Open over Carson Pass (8,573\') to Kirkwood', mpMin: 96.6, mpMax: 116, matchRe: /carson\s*pass|caples|red lake|pickett|hope/i, ccs: dirCC(ccBucket.conn, 'SR-88', 96.6, 116, true) }
    ];
  } else if (corridorId === 'sr88') {
    rawLegs = isEB
      ? [
          { route: 'SR-88', displayRoute: 'SR-88 EB (Foothills)', span: 'Jackson → Pine Grove → Dew Drop', clearDetail: 'Eastbound clear climbing to Dew Drop', mpMin: 40, mpMax: 68, matchRe: /jackson|pine grove|red corral|buckhorn|dew\s*drop|cook/i, ccs: dirCC(ccBucket.main, 'SR-88', 40, 68) },
          { route: 'SR-88', displayRoute: 'SR-88 EB (Peddler Hill)', span: 'Ham\'s Station → Peddler Hill (7,200\') → Silver Lake', clearDetail: 'Eastbound clear over Peddler Hill', mpMin: 68.1, mpMax: 90.9, matchRe: /ham|lumber|peddler|iron|silver lake/i, ccs: dirCC(ccBucket.main, 'SR-88', 68.1, 90.9) },
          { route: 'SR-88', displayRoute: 'SR-88 EB (Carson Spur)', span: 'Silver Lake → Carson Spur (7,990\') → Kirkwood', clearDetail: 'Eastbound clear across Carson Spur into Kirkwood', mpMin: 91.0, mpMax: 96.5, matchRe: /martin|carson\s*spur|kirkwood/i, ccs: dirCC(ccBucket.main, 'SR-88', 91.0, 96.5) }
        ]
      : [
          { route: 'SR-88', displayRoute: 'SR-88 WB (Carson Spur)', span: 'Kirkwood → Carson Spur (7,990\') → Silver Lake', clearDetail: 'Westbound clear across Carson Spur', mpMin: 91.0, mpMax: 96.5, matchRe: /martin|carson\s*spur|kirkwood/i, ccs: dirCC(ccBucket.main, 'SR-88', 91.0, 96.5) },
          { route: 'SR-88', displayRoute: 'SR-88 WB (Peddler Hill)', span: 'Silver Lake → Peddler Hill (7,200\') → Ham\'s Station', clearDetail: 'Westbound clear over Peddler Hill', mpMin: 68.1, mpMax: 90.9, matchRe: /ham|lumber|peddler|iron|silver lake/i, ccs: dirCC(ccBucket.main, 'SR-88', 68.1, 90.9) },
          { route: 'SR-88', displayRoute: 'SR-88 WB (Foothills)', span: 'Dew Drop → Pine Grove → Jackson', clearDetail: 'Westbound clear descending to Jackson', mpMin: 40, mpMax: 68, matchRe: /jackson|pine grove|red corral|buckhorn|dew\s*drop|cook/i, ccs: dirCC(ccBucket.main, 'SR-88', 40, 68) }
        ];
    rawConnectorLegs = [
      { route: 'SR-88', displayRoute: 'SR-88 Carson Pass', span: 'Kirkwood ↔ Picketts Jct', clearDetail: 'Open over Carson Pass (8,573\')', mpMin: 96.6, mpMax: 116, matchRe: /carson\s*pass|caples|red lake|pickett|hope/i, ccs: dirCC(ccBucket.conn, 'SR-88', 96.6, 116, true) },
      { route: 'SR-89', displayRoute: 'SR-89 Luther Pass', span: 'Picketts Jct ↔ Meyers / Heavenly', clearDetail: 'Open over Luther Pass (7,740\') to Heavenly', ccs: dirCC(ccBucket.conn, 'SR-89', -Infinity, Infinity, true) }
    ];
  }

  const formatLeg = (leg, srcClosures) => {
    const legClosures = closuresForLeg(leg, srcClosures);
    const fullClosure = legClosures.find((c) => c.severity === 'full');
    const laneClosure = legClosures.find((c) => c.severity === 'lane');
    const truckClosure = legClosures.find((c) => c.severity === 'truck');

    const activeCC = leg.ccs.filter((c) => c.passengerCode !== 'R-0' && c.passengerCode !== 'RC');
    const highestCC = activeCC.length > 0
      ? activeCC.map((c) => c.passengerCode).sort().reverse()[0]
      : null;

    if (fullClosure) {
      return { ...leg, level: 'closed', badge: 'ROAD CLOSED', badgeClass: 'badge-closed', detail: fullClosure.detail };
    }
    if (laneClosure) {
      const isOneWay = /one-?way/i.test(`${laneClosure.title} ${laneClosure.detail}`);
      const laneBadge = isOneWay ? 'ONE-WAY TRAFFIC' : 'LANE CLOSURE';
      return {
        ...leg,
        level: 'lane',
        badge: highestCC ? `${highestCC} · ${isOneWay ? '1-WAY' : 'LANE'}` : laneBadge,
        badgeClass: 'badge-chains',
        detail: `${laneClosure.title} — ${laneClosure.detail}`
      };
    }
    if (truckClosure && highestCC) {
      return { ...leg, level: 'truck', badge: `${highestCC} · TRUCK CLOSURE`, badgeClass: 'badge-truck', detail: `Passenger open (${highestCC}) · ${truckClosure.title}` };
    }
    if (truckClosure) {
      return { ...leg, level: 'truck', badge: 'TRUCK CLOSURE', badgeClass: 'badge-truck', detail: truckClosure.detail };
    }
    if (highestCC) {
      const places = Array.from(new Set(activeCC.map((c) => humanizeCaltransPlace(c.name.split(' - ')[0].split(' (')[0])))).slice(0, 2);
      return { ...leg, level: 'chains', badge: `${highestCC} CHAINS`, badgeClass: 'badge-chains', detail: `Chains required (${places.join(', ')})` };
    }
    return { ...leg, level: 'open', badge: 'OPEN', badgeClass: 'badge-open', detail: leg.clearDetail || 'No closures or chain controls reported' };
  };

  const routeLegStatus = rawLegs.map((leg) => formatLeg(leg, mainClosures));
  const connectorLegStatus = rawConnectorLegs.map((leg) => formatLeg(leg, connectorClosures.length ? connectorClosures : closures));

  return { closures: mainClosures, allClosures: closures, routeLegStatus, connectorLegStatus };
}

function getCorridorBlockageStatus(corridorId, routeLegStatus = []) {
  const byRoute = (r) => routeLegStatus.filter((l) => l.route === r);
  const anyClosed = (legs) => legs.some((l) => l.level === 'closed');

  if (corridorId === 'i80') {
    const i80Closed = anyClosed(byRoute('I-80'));
    const sr267Closed = anyClosed(byRoute('SR-267'));
    const lakeAltClosed = anyClosed(byRoute('SR-89')) || anyClosed(byRoute('SR-28'));

    const routeBlocked = i80Closed || (sr267Closed && lakeAltClosed);
    let altOpenNote = '';
    if (!routeBlocked && sr267Closed && !lakeAltClosed) {
      altOpenNote = 'Kings Beach reachable via SR-89 / SR-28';
    } else if (!routeBlocked && lakeAltClosed && !sr267Closed) {
      altOpenNote = 'Kings Beach reachable via SR-267';
    }
    return {
      routeBlocked,
      hasAltClosure: !routeBlocked && (sr267Closed || lakeAltClosed),
      altOpenNote
    };
  }

  // US-50 (Placerville <-> Heavenly) and SR-88 (Jackson <-> Kirkwood):
  // routeLegStatus contains strictly the main destination legs; connector status lives separately.
  return { routeBlocked: anyClosed(routeLegStatus), hasAltClosure: false, altOpenNote: '' };
}

function computeClosuresAndRouteLegs(roadsData) {
  // Compute active corridor
  const activeRes = buildClosuresAndLegsForCorridor(roadsData, state.corridor, state.order);
  state.roadClosures = activeRes.closures;
  state.routeLegStatus = activeRes.routeLegStatus;
  state.connectorLegStatus = activeRes.connectorLegStatus || [];

  // Update live status badges on Desktop/iPad top segmented pill AND Mobile Bottom Dock dots
  ['i80', 'us50', 'sr88'].forEach((corId) => {
    const el = document.getElementById(`corridorStatus_${corId}`);
    const dockDot = document.getElementById(`dockDot_${corId}`);
    const res = corId === state.corridor
      ? activeRes
      : buildClosuresAndLegsForCorridor(roadsData, corId, state.order);
    const blockage = getCorridorBlockageStatus(corId, res.routeLegStatus);
    const chainLeg = res.routeLegStatus.find((l) => l.level === 'chains' || l.level === 'truck');
    const laneLeg = res.routeLegStatus.find((l) => l.level === 'lane');

    let stClass = 'st-open';
    let stText = 'OPEN';
    if (blockage.routeBlocked) {
      stClass = 'st-closed';
      stText = 'CLOSED';
    } else if (chainLeg) {
      stClass = 'st-chains';
      const codeMatch = chainLeg.badge.match(/R-[123]/);
      stText = codeMatch ? codeMatch[0] : 'CHAINS';
    } else if (blockage.hasAltClosure || laneLeg) {
      stClass = 'st-chains';
      stText = 'ADVISORY';
    }

    if (el) {
      el.className = `corridor-tab-status ${stClass}`;
      el.textContent = stText;
    }
    if (dockDot) {
      dockDot.className = `dock-status-dot ${stClass}`;
    }
  });
}

/* ==========================================================================
   Header, Closure Banner, Route Strip & Conditions Drawer Rendering
   ========================================================================== */
function updateHeaderStats() {
  const total = state.cameras.length;
  const available = typeof getAvailableCameras === 'function' ? getAvailableCameras() : state.cameras;
  const availCount = available.length;
  if (dom.liveCameraCount) {
    dom.liveCameraCount.textContent = availCount < total ? `${availCount}/${total} live` : `${availCount} live`;
  }

  const eastCount = available.filter((c) => c.direction.toLowerCase() === 'east').length;
  const westCount = available.filter((c) => c.direction.toLowerCase() === 'west').length;
  const summitCount = available.filter((c) => c.elevation >= 6000).length;
  if (dom.countEast) dom.countEast.textContent = eastCount;
  if (dom.countWest) dom.countWest.textContent = westCount;
  dom.countAll.textContent = availCount;
  dom.countSummit.textContent = summitCount;
  dom.countFav.textContent = available.filter((c) => state.favorites.has(c.id)).length;
  if (typeof updateDirectionSummary === 'function') updateDirectionSummary();
}

function getActiveChainRange(corridorId = state.corridor) {
  const cfg = getCorridorConfig(corridorId);
  const ccBucket = state.chainControlsByCorridor[corridorId] || { main: [], conn: [] };
  const activePassenger = ccBucket.main.filter(
    (c) => matchesTravelDirection(cfg.primaryRoute, c.direction, state.order, corridorId) && c.passengerCode !== 'R-0' && c.passengerCode !== 'RC'
  );
  if (activePassenger.length === 0) return null;
  const minMP = Math.min(...activePassenger.map((c) => c.milepost));
  const maxMP = Math.max(...activePassenger.map((c) => c.milepost));
  const codes = Array.from(new Set(activePassenger.map((c) => c.passengerCode))).sort().reverse();
  const westMost = activePassenger.find((c) => c.milepost === minMP);
  const eastMost = activePassenger.find((c) => c.milepost === maxMP);
  return {
    minMP,
    maxMP,
    highestCode: codes[0],
    westName: westMost?.name || 'Corridor',
    eastName: eastMost?.name || 'Summit',
    count: activePassenger.length
  };
}

function getMainClosureSpans(corridorId = state.corridor) {
  const cfg = getCorridorConfig(corridorId);
  const raw = [];
  state.roadClosures
    .filter((c) => c.route === cfg.primaryRoute && (c.severity === 'full' || c.severity === 'lane'))
    .forEach((c) => {
      if (c.beginMP && c.endMP && c.endMP > c.beginMP) {
        raw.push({ minMP: Math.max(cfg.mpMin, c.beginMP), maxMP: Math.min(cfg.mainMpMax, c.endMP), label: c.title, severity: c.severity });
      } else if (c.milepost || c.beginMP) {
        const mp = c.milepost || c.beginMP;
        if (mp <= cfg.mainMpMax + 1) {
          raw.push({ minMP: Math.max(cfg.mpMin, mp - 2.5), maxMP: Math.min(cfg.mainMpMax, mp + 2.5), label: c.title, severity: c.severity });
        }
      } else {
        raw.push({ minMP: cfg.mpMin, maxMP: cfg.mainMpMax, label: c.title, severity: c.severity });
      }
    });
  if (raw.length <= 1) return raw;
  // Merge overlapping or nearby closure spans so the elevation profile renders clean solid red zones
  raw.sort((a, b) => a.minMP - b.minMP);
  const merged = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = raw[i];
    if (cur.minMP <= prev.maxMP + 1.2) {
      prev.maxMP = Math.max(prev.maxMP, cur.maxMP);
      if (cur.severity === 'full') prev.severity = 'full';
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

function getClosureForCamera(cam) {
  if (cam.isConnector) {
    return state.roadClosures.find((c) => c.route === 'SR-89' && (c.severity === 'full' || c.severity === 'lane')) || null;
  }
  const spans = getMainClosureSpans();
  return spans.find((s) => cam.milepost >= s.minMP - 1.2 && cam.milepost <= s.maxMP + 1.2) || null;
}

function getChainStatusForCamera(cam) {
  if (cam.isConnector) {
    const leg89 = state.routeLegStatus.find((l) => l.route === 'SR-89' && l.level === 'chains');
    return leg89 ? (leg89.badge.match(/R-[123]/)?.[0] || 'R-2') : null;
  }
  const range = getActiveChainRange();
  if (!range) return null;
  if (cam.milepost >= range.minMP - 1.5 && cam.milepost <= range.maxMP + 1.5) {
    return range.highestCode;
  }
  return null;
}

function stripLeadingRoutePrefix(title, route) {
  if (!title || !route) return title || '';
  const escaped = route.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
  return String(title).replace(new RegExp(`^${escaped}\\s+`, 'i'), '').trim();
}

function renderClosureBannerAndRouteStrip() {
  const cfg = getCorridorConfig();
  const isEB = state.order === 'eb';
  const dirWord = isEB ? 'Eastbound' : 'Westbound';
  const dirShort = isEB ? 'EB' : 'WB';
  const routeSpanText = isEB ? cfg.tripArrowEB : cfg.tripArrowWB;

  dom.routeLegCards.classList.toggle('legs-3', state.routeLegStatus.length === 3);
  dom.routeLegCards.innerHTML = state.routeLegStatus
    .map((leg) => `
      <div class="route-leg-card leg-${leg.level}" data-open-conditions="${leg.level === 'closed' ? 'closures' : 'chains'}" role="button" tabindex="0" title="${escapeHtml(leg.detail)}">
        <div class="route-leg-top">
          <span class="route-leg-hwy">${escapeHtml(leg.displayRoute || leg.route)}</span>
          <span class="route-leg-badge ${leg.badgeClass}">${escapeHtml(leg.badge)}</span>
        </div>
        <div class="route-leg-span">${escapeHtml(leg.span)}</div>
        <div class="route-leg-detail">${escapeHtml(leg.detail)}</div>
      </div>
    `)
    .join('');

  // Render separate inter-resort connector strip for US-50 (to Kirkwood) & SR-88 (to Heavenly)
  if (dom.connectorStatusBar) {
    const connLegs = state.connectorLegStatus || [];
    if (connLegs.length > 0) {
      const anyConnClosed = connLegs.some((l) => l.level === 'closed');
      const anyConnChains = connLegs.some((l) => l.level === 'chains' || l.level === 'lane' || l.level === 'truck');
      const connStateClass = anyConnClosed ? 'conn-closed' : anyConnChains ? 'conn-chains' : 'conn-open';
      const overallBadge = anyConnClosed ? 'CLOSED' : anyConnChains ? 'OPEN · CHAINS' : 'OPEN';
      const overallBadgeClass = anyConnClosed ? 'badge-closed' : anyConnChains ? 'badge-chains' : 'badge-open';
      const connTitle = state.corridor === 'us50'
        ? 'Connector to Kirkwood (SR-89 ↔ SR-88)'
        : 'Connector to Heavenly (SR-88 ↔ SR-89)';

      dom.connectorStatusBar.className = `connector-status-bar ${connStateClass}`;
      dom.connectorStatusBar.innerHTML = `
        <div class="connector-bar-left">
          <span class="connector-bar-eyebrow">INTER-RESORT CONNECTOR</span>
          <span class="connector-bar-title">${escapeHtml(connTitle)}</span>
          <span class="route-leg-badge ${overallBadgeClass}">${overallBadge}</span>
        </div>
        <div class="connector-bar-legs">
          ${connLegs.map((cl) => {
            const chipCls = cl.level === 'closed' ? 'chip-closed' : cl.level === 'open' ? 'chip-open' : 'chip-chains';
            return `<span class="connector-leg-chip ${chipCls}" title="${escapeHtml(cl.detail)}">${escapeHtml(cl.displayRoute)}: <strong>${escapeHtml(cl.badge)}</strong></span>`;
          }).join('')}
        </div>
      `;
    } else {
      dom.connectorStatusBar.className = 'connector-status-bar hidden';
      dom.connectorStatusBar.innerHTML = '';
    }
  }

  dom.routeLegCards.querySelectorAll('[data-open-conditions]').forEach((card) => {
    const targetTab = card.getAttribute('data-open-conditions') || 'closures';
    card.addEventListener('click', () => openConditionsDrawer(targetTab));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openConditionsDrawer(targetTab);
      }
    });
  });

  const blockage = getCorridorBlockageStatus(state.corridor, state.routeLegStatus);
  const fullClosures = state.roadClosures.filter((c) => c.severity === 'full');
  const laneClosures = state.roadClosures.filter((c) => c.severity === 'lane');
  const truckOnly = state.showTruckInfo ? state.roadClosures.filter((c) => c.severity === 'truck') : [];
  const isCompactViewport = window.matchMedia && window.matchMedia('(max-width: 640px)').matches;
  const defaultVisibleCount = isCompactViewport ? 1 : 2;

  if (blockage.routeBlocked && fullClosures.length > 0) {
    const maxCount = state.closureBannerExpanded ? Math.min(fullClosures.length, 6) : defaultVisibleCount;
    const shown = fullClosures.slice(0, maxCount);
    const hasMore = fullClosures.length > defaultVisibleCount;
    dom.closureAlertBanner.className = 'closure-alert-banner';
    dom.closureAlertBanner.innerHTML = `
      <div class="closure-banner-top">
        <div class="closure-banner-title">
          <span class="closure-pill-tag">${cfg.primaryRoute} ${dirShort} CLOSED</span>
          <span>${fullClosures.length} active ${dirWord.toLowerCase()} road closure${fullClosures.length === 1 ? '' : 's'} (${routeSpanText})</span>
        </div>
        <div class="closure-banner-actions">
          ${hasMore ? `<button type="button" class="closure-expand-btn" id="bannerExpandBtn">${state.closureBannerExpanded ? 'Show fewer ▴' : `Show all ${fullClosures.length} ▾`}</button>` : ''}
          <button type="button" class="icon-btn small" id="bannerDetailsBtn">Bulletins ↓</button>
        </div>
      </div>
      <div class="closure-banner-list">
        ${shown.map((c) => {
          const fmt = formatClosureBannerText(c);
          return `
            <div class="closure-banner-item">
              <span class="closure-route-chip">${escapeHtml(c.route)}</span>
              <span class="closure-banner-item-text"><strong>${escapeHtml(fmt.title)}</strong> · ${escapeHtml(fmt.detail)}</span>
            </div>
          `;
        }).join('')}
      </div>
    `;
    dom.closureAlertBanner.querySelector('#bannerExpandBtn')?.addEventListener('click', () => {
      state.closureBannerExpanded = !state.closureBannerExpanded;
      renderClosureBannerAndRouteStrip();
    });
    dom.closureAlertBanner.querySelector('#bannerDetailsBtn')?.addEventListener('click', () => openConditionsDrawer('closures'));
  } else if (blockage.hasAltClosure && fullClosures.length > 0) {
    const maxCount = state.closureBannerExpanded ? Math.min(fullClosures.length, 5) : defaultVisibleCount;
    const shown = fullClosures.slice(0, maxCount);
    const hasMore = fullClosures.length > defaultVisibleCount;
    dom.closureAlertBanner.className = 'closure-alert-banner severity-truck';
    dom.closureAlertBanner.innerHTML = `
      <div class="closure-banner-top">
        <div class="closure-banner-title">
          <span class="closure-pill-tag">ALT ROUTE CLOSED</span>
          <span>${escapeHtml(blockage.altOpenNote || `${cfg.primaryRoute} ${dirWord} open · Alternate connector closed`)}</span>
        </div>
        <div class="closure-banner-actions">
          ${hasMore ? `<button type="button" class="closure-expand-btn" id="bannerExpandBtn">${state.closureBannerExpanded ? 'Show fewer ▴' : `Show all ${fullClosures.length} ▾`}</button>` : ''}
          <button type="button" class="icon-btn small" id="bannerDetailsBtn">Bulletins ↓</button>
        </div>
      </div>
      <div class="closure-banner-list">
        ${shown.map((c) => {
          const fmt = formatClosureBannerText(c);
          return `
            <div class="closure-banner-item">
              <span class="closure-route-chip">${escapeHtml(c.route)}</span>
              <span class="closure-banner-item-text"><strong>${escapeHtml(fmt.title)}</strong> · ${escapeHtml(fmt.detail)}</span>
            </div>
          `;
        }).join('')}
      </div>
    `;
    dom.closureAlertBanner.querySelector('#bannerExpandBtn')?.addEventListener('click', () => {
      state.closureBannerExpanded = !state.closureBannerExpanded;
      renderClosureBannerAndRouteStrip();
    });
    dom.closureAlertBanner.querySelector('#bannerDetailsBtn')?.addEventListener('click', () => openConditionsDrawer('closures'));
  } else if (truckOnly.length > 0) {
    const maxCount = state.closureBannerExpanded ? Math.min(truckOnly.length, 4) : defaultVisibleCount;
    const shown = truckOnly.slice(0, maxCount);
    const hasMore = truckOnly.length > defaultVisibleCount;
    dom.closureAlertBanner.className = 'closure-alert-banner severity-truck';
    dom.closureAlertBanner.innerHTML = `
      <div class="closure-banner-top">
        <div class="closure-banner-title">
          <span class="closure-pill-tag">${cfg.primaryRoute} ${dirShort} TRUCKS</span>
          <span>Passenger lanes open · Commercial truck restrictions active</span>
        </div>
        <div class="closure-banner-actions">
          ${hasMore ? `<button type="button" class="closure-expand-btn" id="bannerExpandBtn">${state.closureBannerExpanded ? 'Show fewer ▴' : `Show all ${truckOnly.length} ▾`}</button>` : ''}
          <button type="button" class="icon-btn small" id="bannerDetailsBtn">Details ↓</button>
        </div>
      </div>
      <div class="closure-banner-list">
        ${shown.map((c) => `
          <div class="closure-banner-item">
            <span class="closure-route-chip">${escapeHtml(c.route)}</span>
            <span class="closure-banner-item-text">${escapeHtml(c.detail)}</span>
          </div>
        `).join('')}
      </div>
    `;
    dom.closureAlertBanner.querySelector('#bannerExpandBtn')?.addEventListener('click', () => {
      state.closureBannerExpanded = !state.closureBannerExpanded;
      renderClosureBannerAndRouteStrip();
    });
    dom.closureAlertBanner.querySelector('#bannerDetailsBtn')?.addEventListener('click', () => openConditionsDrawer('closures'));
  } else if (laneClosures.length > 0 && laneClosures.some((c) => c.route === cfg.primaryRoute)) {
    // Only show an amber lane-control advisory banner if it's on the primary highway itself
    const primaryLanes = laneClosures.filter((c) => c.route === cfg.primaryRoute);
    dom.closureAlertBanner.className = 'closure-alert-banner severity-truck';
    dom.closureAlertBanner.innerHTML = `
      <div class="closure-banner-top">
        <div class="closure-banner-title">
          <span class="closure-pill-tag">${cfg.primaryRoute} ${dirShort} LANE WORK</span>
          <span>Route open · Active lane / traffic control reported</span>
        </div>
        <div class="closure-banner-actions">
          <button type="button" class="icon-btn small" id="bannerDetailsBtn">Details ↓</button>
        </div>
      </div>
      <div class="closure-banner-list">
        ${primaryLanes.slice(0, 2).map((c) => `
          <div class="closure-banner-item">
            <span class="closure-route-chip">${escapeHtml(c.route)}</span>
            <span class="closure-banner-item-text"><strong>${escapeHtml(stripLeadingRoutePrefix(c.title, c.route))}:</strong> ${escapeHtml(c.detail)}</span>
          </div>
        `).join('')}
      </div>
    `;
    dom.closureAlertBanner.querySelector('#bannerDetailsBtn')?.addEventListener('click', () => openConditionsDrawer('closures'));
  } else {
    dom.closureAlertBanner.className = 'closure-alert-banner hidden';
    dom.closureAlertBanner.innerHTML = '';
  }
}

function renderChainControlsAndCms() {
  const cfg = getCorridorConfig();
  const isEB = state.order === 'eb';
  const dirShortLabel = isEB ? 'EB' : 'WB';
  const dirWord = isEB ? 'Eastbound' : 'Westbound';
  const tripArrow = isEB ? cfg.tripArrowEB : cfg.tripArrowWB;

  const range = getActiveChainRange();
  const connChainLeg = state.routeLegStatus.find((l) => l.route !== cfg.primaryRoute && l.level === 'chains');
  const laneLeg = state.routeLegStatus.find((l) => l.level === 'lane');
  const blockage = getCorridorBlockageStatus(state.corridor, state.routeLegStatus);
  const pill = dom.chainBannerPill;
  const pillText = pill.querySelector('.status-pill-text');

  pill.classList.remove('status-loading', 'status-clear', 'status-chains', 'status-severe', 'status-closed');
  dom.conditionsDrawer.classList.remove('has-chains', 'has-closure');

  const destLabel = state.corridor === 'i80'
    ? (isEB ? 'Kings Beach' : 'Colfax')
    : state.corridor === 'us50'
      ? (isEB ? 'Heavenly' : 'Placerville')
      : (isEB ? 'Kirkwood' : 'Jackson');

  if (blockage.routeBlocked) {
    const first = state.roadClosures.find((c) => c.severity === 'full') || state.roadClosures[0];
    const fmtFirst = first ? formatClosureBannerText(first) : null;
    pill.classList.add('status-severe');
    pillText.textContent = `${dirShortLabel} Closed · ${first ? first.route : cfg.primaryRoute}`;
    document.documentElement.setAttribute('data-corridor-state', 'closed');
    if (dom.heroVerdictTitle) {
      dom.heroVerdictTitle.textContent = fmtFirst?.title ? `Closed at ${fmtFirst.title}` : `${cfg.primaryRoute} ${dirWord} Closed`;
    }
    dom.conditionsDrawer.classList.add('has-closure');
    dom.conditionsDrawerBadge.textContent = `${dirShortLabel} CLOSED`;
    dom.conditionsSummaryText.textContent = `${first ? first.title : `${cfg.primaryRoute} ${dirWord} Closed`} — tap to view all ${dirWord.toLowerCase()} closures, chain controls & highway signs.`;
  } else if (range) {
    const isSevere = range.highestCode === 'R-3';
    pill.classList.add(isSevere ? 'status-severe' : 'status-chains');
    pillText.textContent = `${dirShortLabel} ${range.highestCode} Chains`;
    document.documentElement.setAttribute('data-corridor-state', isSevere ? 'closed' : 'chains');
    if (dom.heroVerdictTitle) {
      dom.heroVerdictTitle.textContent = `${range.highestCode} Chains to ${destLabel}`;
    }
    dom.conditionsDrawer.classList.add(isSevere ? 'has-closure' : 'has-chains');
    dom.conditionsDrawerBadge.textContent = `${dirShortLabel} ${range.highestCode} ACTIVE`;
    const spanText = isEB
      ? `${humanizeCaltransPlace(range.westName)} → ${humanizeCaltransPlace(range.eastName)}`
      : `${humanizeCaltransPlace(range.eastName)} → ${humanizeCaltransPlace(range.westName)}`;
    const altSuffix = blockage.altOpenNote ? ` · ${blockage.altOpenNote}` : '';
    dom.conditionsSummaryText.textContent = `${cfg.primaryRoute} ${dirWord} open with ${range.highestCode} chains (${spanText})${altSuffix}.`;
  } else if (blockage.hasAltClosure) {
    pill.classList.add('status-chains');
    pillText.textContent = `${dirShortLabel} Open · Alt Closed`;
    document.documentElement.setAttribute('data-corridor-state', 'chains');
    if (dom.heroVerdictTitle) {
      dom.heroVerdictTitle.textContent = `Open to ${destLabel} · Alt Closed`;
    }
    dom.conditionsDrawer.classList.add('has-chains');
    dom.conditionsDrawerBadge.textContent = `ALT ROUTE CLOSED`;
    dom.conditionsSummaryText.textContent = `${blockage.altOpenNote || `${cfg.primaryRoute} ${dirWord} open`} — tap to view connector closure bulletins & signs.`;
  } else if (connChainLeg) {
    pill.classList.add('status-chains');
    pillText.textContent = `${connChainLeg.route} ${connChainLeg.badge}`;
    document.documentElement.setAttribute('data-corridor-state', 'chains');
    if (dom.heroVerdictTitle) {
      dom.heroVerdictTitle.textContent = `Chains on ${connChainLeg.displayRoute}`;
    }
    dom.conditionsDrawer.classList.add('has-chains');
    dom.conditionsDrawerBadge.textContent = `${connChainLeg.displayRoute} CHAINS`;
    dom.conditionsSummaryText.textContent = `${cfg.primaryRoute} ${dirWord} clear, while ${connChainLeg.displayRoute} (${connChainLeg.span}) has active chain controls.`;
  } else if (laneLeg) {
    pill.classList.add('status-clear');
    pillText.textContent = `${dirShortLabel} Open · ${laneLeg.route} 1-Way`;
    document.documentElement.setAttribute('data-corridor-state', 'clear');
    if (dom.heroVerdictTitle) {
      dom.heroVerdictTitle.textContent = `Open to ${destLabel} · Lane Control`;
    }
    dom.conditionsDrawer.classList.add('has-chains');
    dom.conditionsDrawerBadge.textContent = `${dirShortLabel} OPEN · LANE WORK`;
    dom.conditionsSummaryText.textContent = `${tripArrow} open · Minor traffic control on ${laneLeg.displayRoute} (${laneLeg.badge}).`;
  } else {
    pill.classList.add('status-clear');
    pillText.textContent = `${dirShortLabel} Open`;
    document.documentElement.setAttribute('data-corridor-state', 'clear');
    if (dom.heroVerdictTitle) {
      dom.heroVerdictTitle.textContent = `All Clear to ${destLabel}`;
    }
    dom.conditionsDrawerBadge.textContent = `${dirShortLabel} OPEN · R-0`;
    dom.conditionsSummaryText.textContent = `No ${dirWord.toLowerCase()} road closures or chain controls posted along ${tripArrow}.`;
  }

  dom.legendChainItem.classList.toggle('hidden', !range);
  dom.legendClosureItem.classList.toggle('hidden', getMainClosureSpans().length === 0);

  const ccBucket = state.chainControlsByCorridor[state.corridor] || { main: [], conn: [] };
  const dirCC = (state.corridor === 'i80' ? [...ccBucket.main, ...ccBucket.conn] : [...ccBucket.main])
    .filter((cc) => matchesTravelDirection(cc.route, cc.direction));
  const dirCmsSigns = state.cmsSigns
    .filter((sign) => matchesTravelDirection(sign.route || cfg.primaryRoute, sign.direction))
    .filter((sign) => {
      if (state.showTruckInfo) return true;
      const allText = sign.pages.flat().join(' ');
      return !/\b(turning all trucks|trucks only|truck screen|brake check)\b/i.test(allText);
    })
    .sort((a, b) => (isEB ? a.milepost - b.milepost : b.milepost - a.milepost));

  dom.conditionsCounts.textContent = `${state.roadClosures.length} closures · ${dirCC.length} checkpoints · ${dirCmsSigns.length} signs`;
  if (dom.tabCountClosures) dom.tabCountClosures.textContent = state.roadClosures.length;
  if (dom.tabCountChains) dom.tabCountChains.textContent = dirCC.length;
  if (dom.tabCountSigns) dom.tabCountSigns.textContent = dirCmsSigns.length;

  // Smart default mobile/iPad tab based on live conditions unless user manually clicked one
  if (!state.userPickedConditionsTab && typeof setActiveConditionsTab === 'function') {
    const hasMainRoadClosure = state.roadClosures.some((c) => c.severity !== 'facility' && c.severity !== 'stale');
    const autoTab = blockage.routeBlocked
      ? 'closures'
      : (range || connChainLeg) ? 'chains' : hasMainRoadClosure ? 'closures' : dirCmsSigns.length > 0 ? 'signs' : 'closures';
    setActiveConditionsTab(autoTab, false);
  }

  // 1. Road Closures column
  if (state.roadClosures.length === 0) {
    dom.roadClosuresList.innerHTML = `
      <div class="chain-row">
        <div>
          <div class="chain-loc">No Active ${dirWord} Road Closures</div>
          <div class="chain-meta">${escapeHtml(isEB ? cfg.breadcrumbEB : cfg.breadcrumbWB)} — all monitored legs open.</div>
        </div>
        <div class="chain-pills"><span class="cc-tag">OPEN</span></div>
      </div>
    `;
  } else {
    dom.roadClosuresList.innerHTML = state.roadClosures
      .map((c) => {
        const isFull = c.severity === 'full';
        const isLane = c.severity === 'lane';
        const isTruck = c.severity === 'truck';
        const isStale = c.severity === 'stale';
        const rowClass = isFull ? 'closure-row' : (isLane || isTruck) ? 'truck-closure-row' : '';
        const tagClass = isFull ? 'cc-danger' : (isLane || isTruck) ? 'cc-warn' : 'cc-truck';
        const tagLabel = isFull ? 'CLOSED' : isLane ? '1-WAY / LANE' : isTruck ? 'TRUCKS' : isStale ? 'STALE CHIN' : 'FACILITY';
        return `
          <div class="chain-row ${rowClass}">
            <div>
              <div class="chain-loc">${escapeHtml(c.title)}</div>
              <div class="chain-meta">${escapeHtml(c.detail)}</div>
              <div class="chain-meta mono muted">${escapeHtml(c.source)}</div>
            </div>
            <div class="chain-pills">
              <span class="cc-tag ${tagClass}">${tagLabel}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // 2. Chain Controls column
  if (dirCC.length === 0) {
    dom.chainControlList.innerHTML = `<div class="empty-note">No ${dirWord.toLowerCase()} chain control checkpoints reported.</div>`;
  } else {
    const isRowActive = (cc) =>
      cc.passengerCode !== 'R-0' || (state.showTruckInfo && cc.truckCodes.length > 0);
    const routeRankMap = {
      i80: isEB ? { 'I-80': 1, 'SR-267': 2, 'SR-89': 3, 'SR-28': 4 } : { 'SR-267': 1, 'SR-28': 2, 'SR-89': 3, 'I-80': 4 },
      us50: isEB ? { 'US-50': 1, 'SR-89': 2, 'SR-88': 3 } : { 'SR-88': 1, 'SR-89': 2, 'US-50': 3 },
      sr88: isEB ? { 'SR-88': 1, 'SR-89': 2 } : { 'SR-89': 1, 'SR-88': 2 }
    };
    const rRank = routeRankMap[state.corridor] || routeRankMap.i80;
    const sorted = [...dirCC].sort(
      (a, b) =>
        Number(b.isClosed) - Number(a.isClosed) ||
        Number(isRowActive(b)) - Number(isRowActive(a)) ||
        (rRank[a.route] || 9) - (rRank[b.route] || 9) ||
        (isEB ? a.milepost - b.milepost : b.milepost - a.milepost)
    );
    dom.chainControlList.innerHTML = sorted
      .map((cc) => {
        const dirShort = cc.direction ? cc.direction.slice(0, 1).toUpperCase() + 'B' : '';
        const codeClass = cc.passengerCode === 'RC' || cc.passengerCode === 'R-3'
          ? 'cc-danger'
          : cc.passengerCode !== 'R-0' ? 'cc-warn' : '';
        const truckBadges = state.showTruckInfo
          ? cc.truckCodes.map((t) => `<span class="cc-tag cc-truck">TRUCKS: ${escapeHtml(t)}</span>`).join('')
          : '';
        const activeRow = isRowActive(cc);
        return `
          <div class="chain-row ${cc.isClosed ? 'closure-row' : activeRow ? 'active-chain' : ''}">
            <div>
              <div class="chain-loc"><span class="mono small muted">${escapeHtml(cc.route)}</span> · ${escapeHtml(cc.name)} ${dirShort ? `<span class="muted mono small">(${dirShort})</span>` : ''}</div>
              <div class="chain-meta mono">MP ${cc.milepost.toFixed(1)}${cc.elevation > 0 ? ` · ${cc.elevation.toLocaleString()} ft` : ''}</div>
            </div>
            <div class="chain-pills">
              <span class="cc-tag ${codeClass}">${cc.passengerCode === 'RC' ? 'CLOSED' : escapeHtml(cc.passengerCode)}</span>
              ${truckBadges}
            </div>
          </div>
        `;
      })
      .join('');
  }

  // 3. CMS Electronic Highway Signs
  if (dirCmsSigns.length === 0) {
    dom.cmsSignList.innerHTML = `<div class="empty-note">No active ${dirWord.toLowerCase()} overhead highway messages currently posted.</div>`;
  } else {
    dom.cmsSignList.innerHTML = dirCmsSigns
      .map((sign) => {
        const rawPage = sign.pages[state.cmsPhaseIndex % sign.pages.length];
        const page = state.showTruckInfo
          ? rawPage
          : rawPage.filter((line) => !/trucks?\s*(maximum|max|screen|turn)/i.test(line));
        const displayLines = page.length > 0 ? page : rawPage;
        const dirShort = sign.direction ? sign.direction.slice(0, 1).toUpperCase() + 'B' : '';
        return `
          <div class="cms-sign" data-cms-id="${escapeHtml(sign.id)}">
            <div class="cms-sign-loc">
              <span>${escapeHtml(sign.name)}</span>
              <span>${escapeHtml(sign.route)} ${dirShort} · MP ${sign.milepost.toFixed(0)}</span>
            </div>
            <div class="cms-led-display">
              ${displayLines.map((line) => `<div>${escapeHtml(line)}</div>`).join('')}
            </div>
          </div>
        `;
      })
      .join('');
  }
}
