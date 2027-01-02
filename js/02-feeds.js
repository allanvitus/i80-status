/* ==========================================================================
   Data Fetching & Parsing (Caltrans Districts 3 & 10 CWWP2 + CHIN + CHP CAD)
   ========================================================================== */
async function fetchAllFeeds(isBackgroundMetaRefresh = false, forceProxyRefresh = false) {
  dom.refreshNowBtn.classList.add('spinning');
  state.cacheBust = Date.now();

  // Direct Caltrans JSON feeds (CCTV, CC, LCS, CMS) refresh every 60s at 0 Cloudflare quota.
  // Backend proxy calls (/api/roads CHIN + /api/updates CHP) refresh on initial load, manual refresh,
  // or every 4 minutes in background to cut Cloudflare Function usage by ~4x.
  const PROXY_REFRESH_INTERVAL_MS = 240000;
  const shouldFetchProxy =
    state.hasHlsProxy &&
    (!isBackgroundMetaRefresh ||
      forceProxyRefresh ||
      !state.lastProxySyncAt ||
      Date.now() - state.lastProxySyncAt >= PROXY_REFRESH_INTERVAL_MS);

  const roadsPromise = shouldFetchProxy
    ? fetchJson('/api/roads')
    : Promise.resolve(null);

  const updatesPromise = shouldFetchProxy
    ? fetchJson('/api/updates')
    : Promise.resolve(null);

  const [
    d3CctvRes, d3CcRes, d3LcsRes, d3CmsRes,
    d10CctvRes, d10CcRes, d10LcsRes, d10CmsRes,
    roadsRes, updatesRes
  ] = await Promise.allSettled([
    fetchJson(CALTRANS_D3_CCTV_URL),
    fetchJson(CALTRANS_D3_CC_URL),
    fetchJson(CALTRANS_D3_LCS_URL),
    fetchJson(CALTRANS_D3_CMS_URL),
    fetchJson(CALTRANS_D10_CCTV_URL),
    fetchJson(CALTRANS_D10_CC_URL),
    fetchJson(CALTRANS_D10_LCS_URL),
    fetchJson(CALTRANS_D10_CMS_URL),
    roadsPromise,
    updatesPromise
  ]);

  // 1. Parse Cameras for all 3 corridors (I-80, US-50, SR-88)
  const d3CamsRaw = d3CctvRes.status === 'fulfilled' && Array.isArray(d3CctvRes.value?.data) ? d3CctvRes.value.data : null;
  const d10CamsRaw = d10CctvRes.status === 'fulfilled' && Array.isArray(d10CctvRes.value?.data) ? d10CctvRes.value.data : null;

  if (d3CamsRaw) {
    state.camerasByCorridor.i80 = parseI80Cameras(d3CamsRaw);
    state.camerasByCorridor.us50 = parseUs50Cameras(d3CamsRaw);
  } else if (state.camerasByCorridor.i80.length === 0) {
    state.camerasByCorridor.i80 = FALLBACK_CAMERAS;
  }

  state.camerasByCorridor.sr88 = parseSr88Cameras(d10CamsRaw || [], state.camerasByCorridor.us50);

  // 2. Parse Chain Controls (D3 + D10 combined across I-80, US-50, SR-88, SR-89)
  const combinedCC = [
    ...(d3CcRes.status === 'fulfilled' && Array.isArray(d3CcRes.value?.data) ? d3CcRes.value.data : []),
    ...(d10CcRes.status === 'fulfilled' && Array.isArray(d10CcRes.value?.data) ? d10CcRes.value.data : [])
  ];
  if (combinedCC.length > 0) {
    state.chainControlsByCorridor = parseAllChainControls(combinedCC);
  }

  // 3. Parse Active LCS Lane & Road Closures (D3 + D10 combined)
  const combinedLcs = [
    ...(d3LcsRes.status === 'fulfilled' && Array.isArray(d3LcsRes.value?.data) ? d3LcsRes.value.data : []),
    ...(d10LcsRes.status === 'fulfilled' && Array.isArray(d10LcsRes.value?.data) ? d10LcsRes.value.data : [])
  ];
  if (combinedLcs.length > 0) {
    state.lcsByCorridor = parseActiveLcsClosures(combinedLcs);
  }

  // 4. Parse Electronic Highway Signs (CMS from D3 + D10)
  const combinedCms = [
    ...(d3CmsRes.status === 'fulfilled' && Array.isArray(d3CmsRes.value?.data) ? d3CmsRes.value.data : []),
    ...(d10CmsRes.status === 'fulfilled' && Array.isArray(d10CmsRes.value?.data) ? d10CmsRes.value.data : [])
  ];
  if (combinedCms.length > 0) {
    state.cmsByCorridor = parseAllCmsSigns(combinedCms);
  }

  // 5. Store raw CHIN bulletins & check if a newer production build was deployed
  if (shouldFetchProxy && roadsRes.status === 'fulfilled' && roadsRes.value) {
    state.lastProxySyncAt = Date.now();
    const incomingBuild = roadsRes.value.buildId;
    if (incomingBuild && incomingBuild !== 'local') {
      if (!state.buildId) {
        state.buildId = incomingBuild;
      } else if (state.buildId !== incomingBuild) {
        state.pendingReload = true;
        if (!document.hidden) {
          setTimeout(() => window.location.reload(), 400);
          return;
        }
      }
    }
    state.rawRoadsData = roadsRes.value;
  }
  syncActiveCorridorSlice();
  computeClosuresAndRouteLegs(state.rawRoadsData);

  // 6. Store CHP CAD + optional X API updates
  if (shouldFetchProxy && updatesRes.status === 'fulfilled' && updatesRes.value) {
    state.liveUpdates = Array.isArray(updatesRes.value.items) ? updatesRes.value.items : [];
    state.xApiConfigured = Boolean(updatesRes.value.xApiConfigured);
  }

  // Render UI (on initial load, check camera availability in parallel BEFORE rendering so unavailable placeholders never flash)
  const isInitialGridRender = !isBackgroundMetaRefresh || dom.cameraGrid.children.length === 0;
  if (isInitialGridRender && typeof probeCorridorCameraAvailability === 'function') {
    await probeCorridorCameraAvailability(state.cameras, { isRefresh: false, corridorId: state.corridor });
  }

  updateHeaderStats();
  renderClosureBannerAndRouteStrip();
  renderChainControlsAndCms();
  renderLiveUpdates();
  renderElevationProfile();

  if (isInitialGridRender) {
    renderCameras();
    // Quietly pre-check inactive corridors in the background so switching to US-50 / SR-88 hides unavailable cams immediately
    if (typeof probeInactiveCorridorsInBackground === 'function') {
      probeInactiveCorridorsInBackground();
    }
  } else {
    updateCardClosureBadges();
    if (typeof probeCorridorCameraAvailability === 'function') {
      probeCorridorCameraAvailability(state.cameras, { isRefresh: true, corridorId: state.corridor });
    }
  }

  if (state.view === 'map') renderMapMarkers();
  if (state.modalCameraId && state.modalMode === 'snapshot') {
    refreshModalSnapshot();
  }
  if (typeof renderStormGapView === 'function') {
    renderStormGapView();
  }

  state.lastFeedSyncAt = Date.now();
  const nowStr = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  dom.lastSyncedLabel.textContent = `Synced ${nowStr}`;
  dom.refreshNowBtn.classList.remove('spinning');
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function buildCameraRecord(c, corridor, shortNameFn, idPrefix = '') {
  const l = c.location;
  const st = c.imageData?.static || {};
  const refs = [];
  for (let i = 12; i >= 1; i--) {
    const key = i === 1 ? 'referenceImage1UpdateAgoURL' : `referenceImage${i}UpdatesAgoURL`;
    if (st[key]) {
      refs.push({
        url: st[key],
        minutesAgo: i * (parseInt(st.referenceImageUpdateFrequency, 10) || 15)
      });
    }
  }
  const rawName = (l.locationName || `${l.route || 'Highway'} Camera`).trim();
  const streamUrl = c.imageData?.streamingVideoURL || '';

  let dir = (l.direction || '').trim();
  if (!dir) {
    const hint = `${rawName} ${streamUrl}`;
    if (/(?:^|[\s_])WB(?:[\s_.]|\d|$)/i.test(hint)) dir = 'West';
    else if (/(?:^|[\s_])EB(?:[\s_.]|\d|$)/i.test(hint)) dir = 'East';
    else if (/(?:^|[\s_])NB(?:[\s_.]|\d|$)/i.test(hint)) dir = 'North';
    else if (/(?:^|[\s_])SB(?:[\s_.]|\d|$)/i.test(hint)) dir = 'South';
  }

  const mp = parseFloat(l.milepost) || 0;
  return {
    id: `${idPrefix}${String(c.index)}`,
    corridor,
    route: String(l.route || '').toUpperCase(),
    name: rawName,
    shortName: shortNameFn(rawName),
    place: l.nearbyPlace || l.county || '',
    county: l.county || '',
    direction: dir,
    elevation: parseInt(l.elevation, 10) || 0,
    milepost: mp,
    corridorMP: mp,
    postmile: l.postmile || '',
    lat: parseFloat(l.latitude),
    lon: parseFloat(l.longitude),
    inService: String(c.inService).toLowerCase() === 'true',
    updateFreq: parseInt(st.currentImageUpdateFrequency, 10) || 1,
    currentImageURL: st.currentImageURL || '',
    streamingVideoURL: streamUrl,
    referenceImages: refs,
    recordTime: c.recordTimestamp ? `${c.recordTimestamp.recordDate} ${c.recordTimestamp.recordTime}` : ''
  };
}

function parseI80Cameras(rawList) {
  return rawList
    .map((entry) => entry.cctv)
    .filter((c) => {
      if (!c || !c.location) return false;
      const idStr = String(c.index || '');
      const locName = String(c.location.locationName || '');
      if (EXCLUDED_CAMERA_IDS.has(idStr) || /kingvale\s+eb\s*1\b/i.test(locName)) {
        return false;
      }
      const route = String(c.location.route || '').toUpperCase();
      const mp = parseFloat(c.location.milepost);
      const lon = parseFloat(c.location.longitude);
      const inRange = !Number.isNaN(mp)
        ? mp >= CORRIDOR_MP_MIN && mp <= CORRIDOR_MP_MAX
        : lon >= -120.96 && lon <= -120.11;
      return route === 'I-80' && inRange;
    })
    .map((c) =>
      buildCameraRecord(c, 'i80', (rawName) =>
        rawName
          .replace(/^Hwy\s*80\s+at\s+/i, '')
          .replace(/^267$/i, 'Hwy 267 (Truckee)')
          .replace(/^Hwy 89$/i, 'Hwy 89 (Truckee)')
          .replace(/^Old Ag Sta$/i, 'Old Ag Station (Truckee)')
      )
    )
    .sort((a, b) => a.milepost - b.milepost || a.id.localeCompare(b.id));
}

function parseUs50Cameras(rawList) {
  return rawList
    .map((entry) => entry.cctv)
    .filter((c) => {
      if (!c || !c.location) return false;
      const route = String(c.location.route || '').toUpperCase();
      const mp = parseFloat(c.location.milepost);
      return route === 'US-50' && !Number.isNaN(mp) && mp >= 45.0 && mp <= 108.5;
    })
    .map((c) =>
      buildCameraRecord(
        c,
        'us50',
        (rawName) =>
          rawName
            .replace(/^Hwy\s*50\s+at\s+/i, '')
            .replace(/_JEO_ED50_(EB|WB)/i, ' ($1)')
            .replace(/_ED50_(EB|WB)/i, ' ($1)')
            .replace(/_/g, ' ')
            .replace(/^Ski Run$/i, 'Ski Run / Heavenly')
            .replace(/^Hwy 89$/i, 'Hwy 89 (South Lake Y)')
            .replace(/^Meyers$/i, 'Meyers (SR-89 Luther Pass Jct)')
            .replace(/^Sierra EB$/i, 'Sierra-at-Tahoe EB')
            .trim(),
        '50-'
      )
    )
    .sort((a, b) => a.milepost - b.milepost || a.id.localeCompare(b.id));
}

function parseSr88Cameras(d10RawList) {
  // Caltrans District 10 only operates 1 live camera between Jackson and Kirkwood (Pine Grove, MP 49.2).
  return d10RawList
    .map((entry) => entry.cctv)
    .filter((c) => {
      if (!c || !c.location) return false;
      const route = String(c.location.route || '').toUpperCase();
      const mp = parseFloat(c.location.milepost);
      return route === 'SR-88' && !Number.isNaN(mp) && mp >= 40.0 && mp <= 97.5;
    })
    .map((c) =>
      buildCameraRecord(
        c,
        'sr88',
        (rawName) =>
          rawName
            .replace(/^\d+\s*-\s*/i, '')
            .replace(/^(EB|WB)\s*SR\s*88\s*/i, 'SR-88 ')
            .trim(),
        '88-'
      )
    )
    .sort((a, b) => a.corridorMP - b.corridorMP || a.id.localeCompare(b.id));
}

function parseAllChainControls(rawList) {
  const severityRank = { 'RC': 5, 'R-3': 4, 'R-2': 3, 'R-1': 2, 'R-0': 0 };
  const buckets = {
    i80: { main: new Map(), conn: new Map() },
    us50: { main: new Map(), conn: new Map() },
    sr88: { main: new Map(), conn: new Map() }
  };

  function addToBucket(map, cc, route, mp, lat, code, st) {
    const l = cc.location;
    const key = `${route}|${(l.locationName || '').trim()}|${(l.direction || '').trim()}`;
    if (!map.has(key)) {
      map.set(key, {
        route,
        name: (l.locationName || '').trim(),
        direction: (l.direction || '').trim(),
        milepost: Number.isNaN(mp) ? 0 : mp,
        elevation: parseInt(l.elevation, 10) || 0,
        lat,
        lon: parseFloat(l.longitude),
        passengerCode: 'R-0',
        passengerDesc: 'No chain controls in effect.',
        truckCodes: new Set(),
        updated: st.statusTimestamp ? `${st.statusTimestamp.statusDate} ${st.statusTimestamp.statusTime}` : ''
      });
    }
    const item = map.get(key);
    const tsStr = st.statusTimestamp ? `${st.statusTimestamp.statusDate} ${st.statusTimestamp.statusTime}` : '';
    if (code in severityRank) {
      if (tsStr && (!item.updated || tsStr > item.updated)) {
        item.updated = tsStr;
      }
      if (severityRank[code] > severityRank[item.passengerCode]) {
        item.passengerCode = code;
        item.passengerDesc = st.statusDescription || '';
      }
    } else if (code && code !== 'NONE' && code !== 'R-0') {
      item.truckCodes.add(code);
    }
  }

  rawList
    .map((e) => e.cc)
    .filter((cc) => cc && cc.location)
    .forEach((cc) => {
      const l = cc.location;
      const route = String(l.route || '').toUpperCase();
      const mp = parseFloat(l.milepost);
      const lat = parseFloat(l.latitude);
      const st = cc.statusData || {};
      const rawCode = (st.status || 'R-0').trim().toUpperCase();
      const code = rawCode === 'ROAD CLOSED' || rawCode === 'CLOSED' ? 'RC' : rawCode;

      // I-80 Corridor (Colfax <-> Truckee + Kings Beach: SR-267, SR-28, North SR-89)
      if (route === 'I-80' && mp >= 130 && mp <= 194) {
        addToBucket(buckets.i80.main, cc, route, mp, lat, code, st);
      } else if (route === 'SR-267' || route === 'SR-28') {
        addToBucket(buckets.i80.conn, cc, route, mp, lat, code, st);
      } else if (route === 'SR-89' && lat >= 39.15 && lat <= 39.35) {
        addToBucket(buckets.i80.conn, cc, route, mp, lat, code, st);
      }

      // US-50 Corridor (Placerville <-> Heavenly)
      if (route === 'US-50' && mp >= 44 && mp <= 110) {
        addToBucket(buckets.us50.main, cc, route, mp, lat, code, st);
      }

      // SR-88 Main Corridor (Jackson <-> Kirkwood: MP 40..96.5) vs Connector east of Kirkwood (Carson Pass: MP 96.6..116)
      if (route === 'SR-88' && mp >= 40 && mp <= 116) {
        if (mp <= 96.5) {
          addToBucket(buckets.sr88.main, cc, route, mp, lat, code, st);
        } else {
          addToBucket(buckets.sr88.conn, cc, route, mp, lat, code, st);
          addToBucket(buckets.us50.conn, cc, route, mp, lat, code, st);
        }
      }

      // SR-89 Luther Pass Connector (Picketts Jct MP 28.5 <-> Meyers MP 40.5) — shared by US-50 and SR-88!
      if (route === 'SR-89' && !Number.isNaN(mp) && mp >= 28.5 && mp <= 40.5 && !/monitor/i.test(l.locationName || '')) {
        addToBucket(buckets.us50.conn, cc, route, mp, lat, code, st);
        addToBucket(buckets.sr88.conn, cc, route, mp, lat, code, st);
      }
    });

  const finalize = (m) =>
    Array.from(m.values())
      .map((item) => ({
        ...item,
        truckCodes: Array.from(item.truckCodes),
        isClosed: item.passengerCode === 'RC',
        isActive: item.passengerCode !== 'R-0' || item.truckCodes.length > 0
      }))
      .sort((a, b) => a.route.localeCompare(b.route) || a.milepost - b.milepost);

  return {
    i80: { main: finalize(buckets.i80.main), conn: finalize(buckets.i80.conn) },
    us50: { main: finalize(buckets.us50.main), conn: finalize(buckets.us50.conn) },
    sr88: { main: finalize(buckets.sr88.main), conn: finalize(buckets.sr88.conn) }
  };
}

function parseActiveLcsClosures(rawList) {
  const nowSec = Math.floor(Date.now() / 1000);
  const result = { i80: [], us50: [], sr88: [] };
  const seenPerCorridor = { i80: new Set(), us50: new Set(), sr88: new Set() };

  rawList
    .map((e) => e.lcs)
    .filter((lcs) => lcs && lcs.location?.begin && lcs.closure)
    .forEach((lcs) => {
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
      if (route === 'SR-89' && !Number.isNaN(mp) && mp >= 28.5 && mp <= 40.5) {
        targets.push('us50', 'sr88');
      }

      if (targets.length === 0) return;

      const ts = lcs.closure.closureTimestamp || {};
      const startEpoch = parseInt(ts.closureStartEpoch, 10) || 0;
      const endEpoch = parseInt(ts.closureEndEpoch, 10) || 0;
      const indefinite = String(ts.isClosureEndIndefinite).toLowerCase() === 'true';

      const isNowActive = startEpoch <= nowSec && (indefinite || endEpoch >= nowSec);
      if (!isNowActive) return;

      const facility = (lcs.closure.facility || '').trim();
      const typeOfClosure = (lcs.closure.typeOfClosure || 'Closure').trim();
      const lanesClosed = (lcs.closure.lanesClosed || '').trim();
      const totalLanes = (lcs.closure.totalExistingLanes || '').trim();
      const beginName = b.beginLocationName || b.beginNearbyPlace || route;
      const endName = e.endLocationName || e.endNearbyPlace || '';
      const isFacilityOnly = /rest area|vista|park|off-?ramp|on-?ramp|connector|surface street|weigh|scale/i.test(facility)
        || /rest area/i.test(`${beginName} ${endName}`);
      const isFullRoad = !isFacilityOnly && (/full/i.test(typeOfClosure) || /all/i.test(lanesClosed));
      const isShoulderOnly = /^r?l?shoulder$/i.test(lanesClosed.replace(/\s+/g, ''));

      const record = {
        id: lcs.index,
        route,
        facility,
        typeOfClosure,
        typeOfWork: (lcs.closure.typeOfWork || '').trim(),
        lanesClosed,
        totalLanes,
        isFacilityOnly,
        isFullRoad,
        isShoulderOnly,
        direction: lcs.location.travelFlowDirection || b.beginDirection || '',
        beginName,
        endName,
        beginMP: Number.isNaN(mp) ? 0 : mp,
        endMP: parseFloat(e.endMilepost) || mp,
        lat,
        lon: parseFloat(b.beginLongitude),
        indefinite,
        endTimeLabel: indefinite ? 'Indefinite' : `${ts.closureEndDate || ''} ${ts.closureEndTime || ''}`.trim()
      };

      const dedupeKey = `${route}|${beginName}|${endName}|${typeOfClosure}|${lanesClosed}`;
      targets.forEach((corId) => {
        if (seenPerCorridor[corId].has(dedupeKey)) return;
        seenPerCorridor[corId].add(dedupeKey);
        result[corId].push(record);
      });
    });

  return result;
}

function parseAllCmsSigns(rawList) {
  const result = { i80: [], us50: [], sr88: [] };

  rawList
    .map((e) => e.cms)
    .filter((cms) => {
      if (!cms || !cms.location) return false;
      const inService = String(cms.inService).toLowerCase() === 'true';
      if (!inService) return false;
      const p1 = cms.message?.phase1 || {};
      return [p1.phase1Line1, p1.phase1Line2, p1.phase1Line3].some((l) => (l || '').trim().length > 0);
    })
    .forEach((cms) => {
      const route = String(cms.location.route || '').toUpperCase();
      const mp = parseFloat(cms.location.milepost) || 0;
      const p1 = cms.message?.phase1 || {};
      const p2 = cms.message?.phase2 || {};
      const page1 = [p1.phase1Line1, p1.phase1Line2, p1.phase1Line3].map((s) => (s || '').trim()).filter(Boolean);
      const page2 = [p2.phase2Line1, p2.phase2Line2, p2.phase2Line3].map((s) => (s || '').trim()).filter(Boolean);

      const sign = {
        id: `${route}-${cms.index}`,
        route,
        name: (cms.location.locationName || '').replace(/^\d+\s*-\s*/, '').trim(),
        direction: cms.location.direction || '',
        milepost: mp,
        pages: page2.length > 0 ? [page1, page2] : [page1]
      };

      if (route === 'I-80' && mp >= 130 && mp <= 195) {
        result.i80.push(sign);
      } else if (route === 'US-50' && mp >= 40 && mp <= 110) {
        result.us50.push(sign);
      } else if (route === 'SR-88' && mp >= 45 && mp <= 125) {
        result.sr88.push(sign);
      } else if (route === 'SR-89' && mp >= 28 && mp <= 41) {
        result.us50.push(sign);
        result.sr88.push(sign);
      }
    });

  result.i80.sort((a, b) => a.milepost - b.milepost);
  result.us50.sort((a, b) => a.milepost - b.milepost);
  result.sr88.sort((a, b) => a.milepost - b.milepost);
  return result;
}

function parseChinClosures(roadsData, corridorId = state.corridor) {
  if (!roadsData || !roadsData.routes) return [];
  const findings = [];

  const routeMaps = {
    i80: [
      { key: '80', label: 'I-80' },
      { key: '267', label: 'SR-267' },
      { key: '89', label: 'SR-89' },
      { key: '28', label: 'SR-28' }
    ],
    us50: [
      { key: '50', label: 'US-50' },
      { key: '89', label: 'SR-89' },
      { key: '88', label: 'SR-88' }
    ],
    sr88: [
      { key: '88', label: 'SR-88' },
      { key: '89', label: 'SR-89' }
    ]
  };

  const outOfScopeByCorridor = {
    i80: /bay bridge|san francisco|solano|emerald bay|bliss park|bliss state|shasta|mccloud|siskiyou|greenville|plumas|sattley|sierraville|luther pass|picketts|sugar pine|yolo\/napa|monitor pass/i,
    us50: /capital city|sacramento|west sac|rancho cordova|folsom|emerald bay|bliss park|bliss state|shasta|mccloud|siskiyou|plumas|sattley|sierraville|monitor pass|dew drop|pine grove|jackson|silver lake|carson spur/i,
    sr88: /stockton|lodi|clements|lockeford|emerald bay|bliss park|bliss state|shasta|mccloud|siskiyou|plumas|sattley|sierraville|monitor pass|markleeville/i
  };

  const outRe = outOfScopeByCorridor[corridorId] || outOfScopeByCorridor.i80;
  const routes = routeMaps[corridorId] || routeMaps.i80;

  routes.forEach(({ key, label }) => {
    const info = roadsData.routes[key];
    if (!info || !info.ok || !Array.isArray(info.lines)) return;

    const sentences = [];
    let current = '';
    let currentDir = '';
    info.lines.forEach((rawLine) => {
      const line = rawLine.trim();
      if (!line || line === `I ${key}` || line === `SR ${key}` || line === `US ${key}`) return;
      if (line.startsWith('[')) {
        if (current) { sentences.push({ dir: currentDir, text: current }); current = ''; }
        return;
      }
      if (/^\*\*For\s+Eastbound/i.test(line)) {
        if (current) { sentences.push({ dir: currentDir, text: current }); current = ''; }
        currentDir = 'Eastbound';
        return;
      }
      if (/^\*\*For\s+Westbound/i.test(line)) {
        if (current) { sentences.push({ dir: currentDir, text: current }); current = ''; }
        currentDir = 'Westbound';
        return;
      }
      if (/^(Is closed|Route is closed|Highway is closed|Chains |Eastbound |Westbound |All |A high wind|No traffic|Please research)/i.test(line)) {
        if (current) sentences.push({ dir: currentDir, text: current });
        current = line;
      } else {
        current = current ? `${current} ${line}` : line;
      }
    });
    if (current) sentences.push({ dir: currentDir, text: current });

    sentences.forEach(({ dir, text }) => {
      if (/\(direction\)|\(location\)|\(reason\)/i.test(text)) return;
      if (outRe.test(text)) return;

      const isClosedMsg = /\b(is closed|closed to|road closed|traffic hold|all lanes closed)\b/i.test(text);
      if (!isClosedMsg) return;

      const isTruckOnly = /tractor-semitrailer|big rig|commercial|double trailer|trucks/i.test(text);

      // Route-specific segment filters
      if (corridorId === 'i80' && key === '89' && !/truckee|tahoe city|olympic|alpine|squaw|river|kings beach/i.test(text)) return;
      if ((corridorId === 'us50' || corridorId === 'sr88') && key === '89' && !/luther|picketts|christmas|meyers|us\s*50|sr\s*88/i.test(text)) return;
      if (corridorId === 'us50' && key === '88' && !/carson pass|kirkwood|caples|picketts|hope valley|woodfords/i.test(text)) return;

      // Approximate milepost hint for SR-88 closures so elevation/leg matching is exact
      let beginMP = 0;
      let endMP = 0;
      if (label === 'SR-88') {
        if (/dew\s*drop/i.test(text)) { beginMP = 62.0; endMP = 66.0; }
        else if (/peddler/i.test(text)) { beginMP = 75.5; endMP = 81.5; }
        else if (/carson\s*spur|silver\s*lake/i.test(text)) { beginMP = 92.0; endMP = 96.2; }
        else if (/carson\s*pass|caples|picketts|red\s*lake|east\s+jct\s+of\s+sr\s*89/i.test(text)) { beginMP = 97.5; endMP = 109.5; }
      }

      // Infer inline direction from CHIN sentence if no "**For Eastbound/Westbound" section header was present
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

      findings.push({
        source: 'Caltrans CHIN',
        route: label,
        severity: isTruckOnly ? 'truck' : 'full',
        direction: effectiveDir,
        beginMP,
        endMP,
        title: isTruckOnly ? `${label} ${effectiveDir ? effectiveDir + ' ' : ''}Truck Closure` : `${label} ${effectiveDir ? effectiveDir + ' ' : ''}ROAD CLOSED`,
        detail: text
      });
    });
  });

  return findings;
}
