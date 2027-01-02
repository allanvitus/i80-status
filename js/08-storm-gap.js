/* ==========================================================================
   TahoeRoads · Storm Gap Predictive Go-Window & 5-Day Travel Planner
   Zero-API-key, CORS-direct feeds (0 Cloudflare quota):
     - NOAA / NWS Active Alerts (api.weather.gov)
     - Open-Meteo Multi-Model (NOAA HRRR/GFS gfs_seamless + European ecmwf_ifs025)
   Supports I-80 (Donner Summit), US-50 (Echo Summit), and SR-88 (Carson Spur)
   ========================================================================== */

const STORM_GAP_PASSES = {
  i80: {
    id: 'i80',
    route: 'I-80',
    summitName: 'Donner Summit',
    shortName: 'Donner',
    elevFt: 7221,
    lat: 39.318,
    lon: -120.329,
    wbTowns: [
      { name: 'Truckee', offsetMin: 15 },
      { name: 'Palisades Tahoe', offsetMin: 30 },
      { name: 'Tahoe City', offsetMin: 35 },
      { name: 'Kings Beach', offsetMin: 40 }
    ],
    ebTowns: [
      { name: 'Redwood City', offsetMin: 195 },
      { name: 'Sacramento', offsetMin: 100 },
      { name: 'Colfax', offsetMin: 45 }
    ],
    wbDriveSummary: 'Redwood City ~3.6 h, Sacramento ~1h 40m',
    ebDriveSummary: 'Redwood City → Kings Beach ~4.2 h typical'
  },
  us50: {
    id: 'us50',
    route: 'US-50',
    summitName: 'Echo Summit',
    shortName: 'Echo Summit',
    elevFt: 7377,
    lat: 38.813,
    lon: -120.030,
    wbTowns: [
      { name: 'Meyers', offsetMin: 10 },
      { name: 'Heavenly / SLT', offsetMin: 25 },
      { name: 'Stateline', offsetMin: 30 }
    ],
    ebTowns: [
      { name: 'Redwood City', offsetMin: 200 },
      { name: 'Sacramento', offsetMin: 105 },
      { name: 'Placerville', offsetMin: 55 }
    ],
    wbDriveSummary: 'Redwood City ~3.8 h, Sacramento ~1h 45m',
    ebDriveSummary: 'Redwood City → Heavenly ~4.1 h typical'
  },
  sr88: {
    id: 'sr88',
    route: 'SR-88',
    summitName: 'Carson Spur',
    shortName: 'Carson Spur',
    elevFt: 7990,
    lat: 38.686,
    lon: -120.095,
    wbTowns: [
      { name: 'Kirkwood', offsetMin: 10 },
      { name: 'Caples Lake', offsetMin: 15 }
    ],
    ebTowns: [
      { name: 'Redwood City', offsetMin: 195 },
      { name: 'Stockton', offsetMin: 120 },
      { name: 'Jackson', offsetMin: 65 }
    ],
    wbDriveSummary: 'Redwood City ~3.7 h, Stockton ~2h 00m',
    ebDriveSummary: 'Redwood City → Kirkwood ~3.8 h typical'
  }
};

const STORM_GAP_CACHE_TTL_MS = 15 * 60 * 1000;
const stormGapState = {
  cache: {},          // { [corridorId]: { fetchedAt, forecastJson, nwsAlerts, error } }
  inflight: {},
  nwsExpanded: false,
  selectedHourIdx: null
};

/* ---------- Time & Formatting Helpers (America/Los_Angeles local strings) ---------- */
function parseLocalIsoParts(isoStr) {
  // Open-Meteo returns "YYYY-MM-DDTHH:MM" already in America/Los_Angeles
  const m = String(isoStr || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  return { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5] };
}

function getPacificNowParts() {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    });
    const parts = {};
    fmt.formatToParts(new Date()).forEach((p) => { parts[p.type] = p.value; });
    const h = Number(parts.hour) % 24;
    return { y: +parts.year, mo: +parts.month, d: +parts.day, h, mi: +parts.minute };
  } catch {
    const now = new Date();
    return { y: now.getFullYear(), mo: now.getMonth() + 1, d: now.getDate(), h: now.getHours(), mi: now.getMinutes() };
  }
}

function partsToPseudoEpochMin(p) {
  return Math.floor(Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) / 60000);
}

function pseudoEpochMinToParts(min) {
  const dt = new Date(min * 60000);
  return {
    y: dt.getUTCFullYear(),
    mo: dt.getUTCMonth() + 1,
    d: dt.getUTCDate(),
    h: dt.getUTCHours(),
    mi: dt.getUTCMinutes(),
    dow: dt.getUTCDay()
  };
}

const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DOW_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatClock12(h, mi = 0, compact = false) {
  const suffix = h >= 12 ? (compact ? 'p' : ' PM') : (compact ? 'a' : ' AM');
  const h12 = h % 12 === 0 ? 12 : h % 12;
  if (mi > 0) return `${h12}:${String(mi).padStart(2, '0')}${suffix}`;
  return `${h12}${suffix}`;
}

function formatDayClock(epochMin, includeMinutes = true) {
  const p = pseudoEpochMinToParts(epochMin);
  return `${DOW_SHORT[p.dow]} ${formatClock12(p.h, includeMinutes ? p.mi : 0, false)}`;
}

function formatSnowAmount(inches) {
  if (!Number.isFinite(inches) || inches < 0.15) return '0 in';
  if (inches < 0.45) return 'dusting';
  if (inches < 1.0) return '½–1 in';
  if (inches < 2.2) return `1–2 in`;
  return `about ${Math.round(inches)} in`;
}

function formatSnowRange(a, b) {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (hi < 0.2) return '0"';
  if (Math.abs(hi - lo) < 0.6 || hi < 1.5) return `${hi.toFixed(1)}"`;
  return `${lo.toFixed(1)}–${hi.toFixed(1)}"`;
}

function formatNwsEndTime(isoStr) {
  if (!isoStr) return '';
  try {
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return '';
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      weekday: 'short',
      hour: 'numeric',
      minute: dt.getMinutes() ? '2-digit' : undefined
    }).format(dt);
  } catch {
    return '';
  }
}

/* ---------- Direct CORS Fetching (NOAA NWS + Open-Meteo Multi-Model) ---------- */
async function fetchStormGapData(corridorId, force = false) {
  const pass = STORM_GAP_PASSES[corridorId] || STORM_GAP_PASSES.i80;
  const cached = stormGapState.cache[pass.id];
  if (!force && cached && Date.now() - cached.fetchedAt < STORM_GAP_CACHE_TTL_MS && !cached.error) {
    return cached;
  }
  if (stormGapState.inflight[pass.id]) {
    return stormGapState.inflight[pass.id];
  }

  const omUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${pass.lat}&longitude=${pass.lon}` +
    `&hourly=temperature_2m,soil_temperature_0cm,snowfall,snow_depth,precipitation,wind_gusts_10m,shortwave_radiation,weather_code` +
    `&models=gfs_seamless,ecmwf_ifs025` +
    `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch` +
    `&timezone=America%2FLos_Angeles&forecast_days=6`;
  const nwsUrl = `https://api.weather.gov/alerts/active?point=${pass.lat},${pass.lon}`;

  const task = (async () => {
    const [omRes, nwsRes] = await Promise.allSettled([
      fetch(omUrl, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Open-Meteo HTTP ${r.status}`)))),
      fetch(nwsUrl, { cache: 'no-store', headers: { Accept: 'application/geo+json' } }).then((r) => (r.ok ? r.json() : null))
    ]);

    const forecastJson = omRes.status === 'fulfilled' ? omRes.value : null;
    const nwsAlerts = nwsRes.status === 'fulfilled' && Array.isArray(nwsRes.value?.features)
      ? parseNwsAlerts(nwsRes.value.features)
      : [];

    const entry = {
      fetchedAt: Date.now(),
      forecastJson,
      nwsAlerts,
      error: forecastJson ? null : (omRes.reason?.message || 'Unable to load pass weather forecast.')
    };
    stormGapState.cache[pass.id] = entry;
    return entry;
  })();

  stormGapState.inflight[pass.id] = task;
  try {
    return await task;
  } finally {
    delete stormGapState.inflight[pass.id];
  }
}

function parseNwsAlerts(features) {
  const priorityRe = [
    { re: /blizzard warning/i, rank: 5, level: 'warning' },
    { re: /winter storm warning/i, rank: 4, level: 'warning' },
    { re: /ice storm warning|avalanche warning|high wind warning/i, rank: 4, level: 'warning' },
    { re: /winter weather advisory|wind advisory/i, rank: 3, level: 'advisory' },
    { re: /winter storm watch|avalanche watch/i, rank: 2, level: 'watch' }
  ];
  const out = [];
  for (const f of features) {
    const p = f?.properties || {};
    const event = String(p.event || '').trim();
    if (!event) continue;
    const matched = priorityRe.find((m) => m.re.test(event));
    if (!matched) continue;
    out.push({
      id: p.id || event,
      event,
      rank: matched.rank,
      level: matched.level,
      headline: p.headline || event,
      ends: p.ends || p.expires || '',
      endLabel: formatNwsEndTime(p.ends || p.expires),
      description: String(p.description || '').trim(),
      instruction: String(p.instruction || '').trim()
    });
  }
  out.sort((a, b) => b.rank - a.rank);
  return out;
}

/* ---------- Core Forecast Analysis Engine (Pure, Unit-Testable) ---------- */
function analyzeStormGapForecast(forecastJson, pass, options = {}) {
  const avoidMode = options.avoidMode === 'chains' ? 'chains' : 'closures';
  const order = options.order === 'wb' ? 'wb' : 'eb';
  const liveBlocked = Boolean(options.liveBlocked);
  const liveChains = Boolean(options.liveChains);
  const liveChainCode = options.liveChainCode || '';

  const h = forecastJson?.hourly || {};
  const times = Array.isArray(h.time) ? h.time : [];
  if (times.length === 0) return null;

  const nowParts = options.nowParts || getPacificNowParts();
  const nowHourMin = partsToPseudoEpochMin({ ...nowParts, mi: 0 });

  let startIdx = 0;
  for (let i = 0; i < times.length; i++) {
    const pt = parseLocalIsoParts(times[i]);
    if (pt && partsToPseudoEpochMin(pt) >= nowHourMin) {
      startIdx = i;
      break;
    }
  }

  // Build normalized hourly timeline starting at current Pacific hour (up to 132 hours)
  const rawHours = [];
  const maxEnd = Math.min(times.length, startIdx + 132);
  for (let i = startIdx; i < maxEnd; i++) {
    const pt = parseLocalIsoParts(times[i]);
    if (!pt) continue;
    const epochMin = partsToPseudoEpochMin(pt);
    const gfsSnowRaw = h.snowfall_gfs_seamless?.[i];
    const ecSnowRaw = h.snowfall_ecmwf_ifs025?.[i];
    const hasGfs = typeof gfsSnowRaw === 'number' && Number.isFinite(gfsSnowRaw);
    const hasEc = typeof ecSnowRaw === 'number' && Number.isFinite(ecSnowRaw);
    const gfsSnow = hasGfs ? Math.max(0, gfsSnowRaw) : (hasEc ? Math.max(0, ecSnowRaw) : 0);
    const ecSnow = hasEc ? Math.max(0, ecSnowRaw) : gfsSnow;
    // Conservative blend so heavy bursts in either model surface clearly
    const blendedSnow = Math.max(0.55 * gfsSnow + 0.45 * ecSnow, Math.max(gfsSnow, ecSnow) * 0.72);

    const gfsAir = h.temperature_2m_gfs_seamless?.[i];
    const ecAir = h.temperature_2m_ecmwf_ifs025?.[i];
    const airF = typeof gfsAir === 'number' ? gfsAir : (typeof ecAir === 'number' ? ecAir : 30);

    const ecGround = h.soil_temperature_0cm_ecmwf_ifs025?.[i];
    const gfsGround = h.soil_temperature_0cm_gfs_seamless?.[i];
    const groundF = typeof ecGround === 'number' ? ecGround : (typeof gfsGround === 'number' ? gfsGround : airF - 2);

    const gfsGust = Number(h.wind_gusts_10m_gfs_seamless?.[i] || 0);
    const ecGust = Number(h.wind_gusts_10m_ecmwf_ifs025?.[i] || 0);
    const gustMph = Math.max(gfsGust, ecGust);

    const precipIn = Math.max(
      Number(h.precipitation_gfs_seamless?.[i] || 0),
      Number(h.precipitation_ecmwf_ifs025?.[i] || 0)
    );

    const gfsSolar = h.shortwave_radiation_gfs_seamless?.[i];
    const ecSolar = h.shortwave_radiation_ecmwf_ifs025?.[i];
    const solarWm2 = typeof gfsSolar === 'number' ? gfsSolar : (typeof ecSolar === 'number' ? ecSolar : 0);

    // Open-Meteo returns snow_depth in feet when precipitation_unit=inch
    const depthFt = h.snow_depth_gfs_seamless?.[i] ?? h.snow_depth_ecmwf_ifs025?.[i] ?? null;
    const snowDepthIn = typeof depthFt === 'number' && Number.isFinite(depthFt) ? Math.round(depthFt * 12) : null;

    rawHours.push({
      offsetHr: rawHours.length,
      iso: times[i],
      dateKey: times[i].slice(0, 10),
      parts: pt,
      epochMin,
      gfsSnow,
      ecSnow,
      hasBothModels: hasGfs && hasEc,
      snowIn: blendedSnow,
      airF,
      groundF,
      gustMph,
      precipIn,
      solarWm2,
      snowDepthIn
    });
  }

  if (rawHours.length < 12) return null;

  // Stateful road-surface & chain-control persistence model:
  // Models real Caltrans behavior: active chains persist through sub-freezing overnight darkness
  // (refreeze / black ice) until morning solar radiation (>=140 W/m2) or above-freezing temps clear the asphalt.
  let surfaceSnow = liveBlocked ? 2.4 : liveChains ? 0.55 : 0;
  let chainsActive = Boolean(liveChains || liveBlocked);
  let plowClearLagHrs = liveBlocked ? 2 : 0;
  let dryHours = 0;

  const scoredHours = rawHours.map((hr, idx) => {
    const prev1 = rawHours[Math.max(0, idx - 1)].snowIn;
    const next1 = rawHours[Math.min(rawHours.length - 1, idx + 1)].snowIn;
    const rolling3h = hr.snowIn + prev1 + next1;

    const freezingSurface = hr.airF <= 31.5 && hr.groundF <= 32.5;
    const isStrongSun = hr.solarWm2 >= 140;
    const isDaylight = hr.solarWm2 >= 50;

    // 1. Raw weather hazard for this hour
    let rawClosure = false;
    let rawSnowOrIce = false;
    if (avoidMode === 'chains') {
      rawClosure = hr.snowIn >= 0.45 || rolling3h >= 1.5 || (hr.gustMph >= 48 && hr.snowIn >= 0.15);
      rawSnowOrIce = hr.snowIn >= 0.03 || (hr.precipIn >= 0.02 && hr.groundF <= 33) || hr.gustMph >= 35;
    } else {
      rawClosure = hr.snowIn >= 0.72 || rolling3h >= 2.1 || (hr.gustMph >= 55 && hr.snowIn >= 0.25);
      rawSnowOrIce = hr.snowIn >= 0.1 || rolling3h >= 0.38 || (hr.precipIn >= 0.03 && hr.groundF <= 32) || hr.gustMph >= 40;
    }

    // 2. Track road-surface snow/ice film accumulation & clearing
    if (hr.snowIn >= 0.03) {
      surfaceSnow = Math.min(8, surfaceSnow + hr.snowIn);
      dryHours = 0;
    } else if (hr.precipIn >= 0.03 && hr.groundF <= 32) {
      surfaceSnow = Math.min(8, surfaceSnow + 0.15);
      dryHours = 0;
    } else {
      dryHours += 1;
      let clearRate = 0.03; // sub-freezing night: refreeze holds ice film
      if (hr.airF >= 34 || hr.groundF >= 34) {
        clearRate = isStrongSun ? 0.85 : 0.5;
      } else if (isStrongSun) {
        clearRate = hr.airF >= 26 ? 0.65 : 0.42; // dark asphalt absorbs solar radiation
      } else if (isDaylight) {
        clearRate = hr.airF >= 29 ? 0.3 : 0.14;
      } else if (!freezingSurface) {
        clearRate = 0.25;
      }
      surfaceSnow = Math.max(0, surfaceSnow - clearRate);
    }

    // 3. Update chain-control persistence state (with overnight refreeze hysteresis)
    if (rawClosure || rawSnowOrIce || surfaceSnow >= 0.28) {
      chainsActive = true;
    } else if (chainsActive) {
      const sunCleared = isStrongSun && hr.snowIn < 0.04 && surfaceSnow <= 0.28;
      const warmCleared = (hr.airF >= 33.5 || hr.groundF >= 33.5) && hr.snowIn < 0.03 && surfaceSnow <= 0.22;
      const dryDayCleared = isDaylight && dryHours >= 4 && hr.airF >= 28 && surfaceSnow <= 0.15;
      if (sunCleared || warmCleared || dryDayCleared) {
        chainsActive = false;
      }
    }

    // 4. Reconcile with live Caltrans state & post-closure plow lag
    let tier = 'clear';
    let reason = 'clear';
    if (rawClosure || (idx === 0 && liveBlocked)) {
      tier = 'closure';
      reason = 'closure';
      plowClearLagHrs = Math.max(plowClearLagHrs, rawClosure ? 2 : 1);
      chainsActive = true;
    } else if (plowClearLagHrs > 0) {
      plowClearLagHrs -= 1;
      tier = 'gap';
      reason = 'plow';
    } else if (rawSnowOrIce) {
      tier = 'gap';
      reason = 'snow';
    } else if (chainsActive) {
      tier = 'gap';
      reason = 'ice_chains';
    }

    return { ...hr, rolling3h, surfaceSnow, chainsActive, tier, reason };
  });

  // Smooth isolated 1-hour spikes/dips (indices 1..N-2) for clean visual readability
  const smoothTiers = scoredHours.map((h) => h.tier);
  for (let i = 1; i < scoredHours.length - 1; i++) {
    if (smoothTiers[i - 1] === smoothTiers[i + 1] && smoothTiers[i] !== smoothTiers[i - 1]) {
      // Never smooth away a true heavy closure burst
      if (!(smoothTiers[i] === 'closure' && scoredHours[i].snowIn >= 0.85)) {
        smoothTiers[i] = smoothTiers[i - 1];
      }
    }
  }
  scoredHours.forEach((h, i) => { h.tier = smoothTiers[i]; });

  // Build 36-hour segments
  const hours36 = scoredHours.slice(0, 36);
  const segments = [];
  for (let i = 0; i < hours36.length; i++) {
    const hr = hours36[i];
    const prev = segments[segments.length - 1];
    if (prev && prev.tier === hr.tier) {
      prev.endIdx = i;
      prev.hours.push(hr);
    } else {
      segments.push({ tier: hr.tier, startIdx: i, endIdx: i, hours: [hr] });
    }
  }

  // Enrich each 36-hour segment with stats, model agreement, & departure cards
  const towns = order === 'wb' ? pass.wbTowns : pass.ebTowns;
  const enrichedSegments = segments.map((seg, segIdx) => {
    const hrs = seg.hours;
    const durationHrs = hrs.length;
    const startMin = hrs[0].epochMin;
    const endMin = hrs[hrs.length - 1].epochMin + 60;
    const gfsTotal = hrs.reduce((s, x) => s + x.gfsSnow, 0);
    const ecTotal = hrs.reduce((s, x) => s + x.ecSnow, 0);
    const blendedTotal = hrs.reduce((s, x) => s + x.snowIn, 0);
    const maxGust = Math.round(Math.max(...hrs.map((x) => x.gustMph)));
    const minGroundF = Math.round(Math.min(...hrs.map((x) => x.groundF)));
    const bothModelsCount = hrs.filter((x) => x.hasBothModels).length;
    const diff = Math.abs(gfsTotal - ecTotal);
    const maxModel = Math.max(gfsTotal, ecTotal);
    const modelsAgree = bothModelsCount === 0
      ? true
      : (diff <= Math.max(1.2, maxModel * 0.42));

    let label = 'Go window';
    let barTag = 'CLEAR';
    let summary = '';
    if (seg.tier === 'clear') {
      label = 'Go window';
      barTag = 'CLEAR';
      summary = avoidMode === 'chains'
        ? 'Dry or light flurries. No chains expected.'
        : (blendedTotal < 0.2
          ? 'Wet roads or light flurries. No chains expected.'
          : `Light flurries (~${blendedTotal.toFixed(1)}" over ${durationHrs}h). Best window to cross.`);
    } else if (seg.tier === 'gap') {
      const iceChainHrs = hrs.filter((x) => x.reason === 'ice_chains').length;
      const plowHrs = hrs.filter((x) => x.reason === 'plow').length;
      label = segIdx === 0 ? 'Possible Gap' : 'Lighter Snow / Gap';
      barTag = 'GAP?';
      if (plowHrs >= Math.ceil(durationHrs / 2)) {
        summary = `Snow tapering while plows clear the pass${maxGust >= 20 ? ` (gusts to ${maxGust} mph)` : ''}. Expect chains and delays until Caltrans reopens.`;
      } else if (iceChainHrs >= Math.ceil(durationHrs * 0.5) && blendedTotal < 0.8) {
        summary = `Little or no snow${maxGust >= 18 ? `, gusts to ${maxGust} mph` : ''}. Light ice possible in sub-freezing temps — expect chains until morning sun & plows clear the road.`;
      } else {
        summary = `Light snow, about ${blendedTotal.toFixed(1)}" in ${durationHrs} hr${durationHrs === 1 ? '' : 's'}${maxGust >= 20 ? `, gusts to ${maxGust} mph` : ''}. Expect chains, and only go if the road is open.`;
      }
    } else {
      label = segIdx === 0 ? 'Heavy Snow / Closure Risk' : 'More heavy snow';
      barTag = 'CLOSURE RISK';
      summary = `${formatSnowRange(gfsTotal, ecTotal)} of new snow on a ${minGroundF <= 32 ? 'frozen' : 'wet'} road${modelsAgree ? '' : ' (forecasts disagree)'}.`;
    }

    // Find peak closure risk sub-window inside red segments
    let peakRiskLabel = '';
    if (seg.tier === 'closure') {
      let peakStart = hrs[0];
      let peakEnd = hrs[hrs.length - 1];
      const heavyHrs = hrs.filter((x) => x.snowIn >= 0.65 || x.rolling3h >= 2.0);
      if (heavyHrs.length > 0) {
        peakStart = heavyHrs[0];
        peakEnd = heavyHrs[heavyHrs.length - 1];
      }
      peakRiskLabel = `Closure risk ${formatDayClock(peakStart.epochMin, false)} – ${formatClock12(pseudoEpochMinToParts(peakEnd.epochMin + 60).h, 0, false)}`;
    }

    // Compute town departure windows for Go Window segments (>= 2 hours)
    const departures = seg.tier === 'clear' && durationHrs >= 2
      ? towns.map((t) => {
          const depStart = startMin - t.offsetMin;
          const depEnd = endMin - t.offsetMin;
          const ps = pseudoEpochMinToParts(depStart);
          const pe = pseudoEpochMinToParts(depEnd);
          const sameDay = ps.d === pe.d && ps.mo === pe.mo;
          return {
            town: t.name,
            windowText: sameDay
              ? `${DOW_SHORT[ps.dow]} ${formatClock12(ps.h, ps.mi)} – ${formatClock12(pe.h, pe.mi)}`
              : `${DOW_SHORT[ps.dow]} ${formatClock12(ps.h, ps.mi)} – ${DOW_SHORT[pe.dow]} ${formatClock12(pe.h, pe.mi)}`
          };
        })
      : [];

    const rangeHeader = segIdx === 0
      ? `NOW → ${formatDayClock(endMin, false).toUpperCase()}`
      : (segIdx === segments.length - 1
        ? `${formatDayClock(startMin, false).toUpperCase()} →`
        : `${formatDayClock(startMin, false).toUpperCase()} → ${formatDayClock(endMin, false).toUpperCase()}`);

    return {
      ...seg,
      durationHrs,
      startMin,
      endMin,
      gfsTotal,
      ecTotal,
      blendedTotal,
      maxGust,
      minGroundF,
      modelsAgree,
      label,
      barTag,
      summary,
      peakRiskLabel,
      departures,
      rangeHeader
    };
  });

  // Build crisp Storm Gap-style 36-hour headline
  const firstSeg = enrichedSegments[0];
  const nextClear = enrichedSegments.find((s) => s.tier === 'clear');
  const nextClosure = enrichedSegments.find((s) => s.tier === 'closure');
  let headline = '';
  let shortPillText = '';

  if (firstSeg.tier === 'clear') {
    if (nextClosure) {
      headline = `Go Window open now until ${formatDayClock(firstSeg.endMin, false)}. Closure risk from ${formatDayClock(nextClosure.startMin, false)}`;
      shortPillText = `Go Window now until ${formatDayClock(firstSeg.endMin, false)}`;
    } else if (enrichedSegments.length === 1) {
      headline = `Clear Go Window for the next 36 hours over ${pass.summitName}`;
      shortPillText = `Clear 36h Go Window`;
    } else {
      headline = `Go Window now until ${formatDayClock(firstSeg.endMin, false)}`;
      shortPillText = `Go Window until ${formatDayClock(firstSeg.endMin, false)}`;
    }
  } else if (firstSeg.tier === 'gap') {
    if (nextClear && nextClosure) {
      headline = `Possible Gap now until ${formatDayClock(firstSeg.endMin, false)}, then Go Window. Closure risk from ${formatDayClock(nextClosure.startMin, false)}`;
      shortPillText = `Go Window ${formatDayClock(nextClear.startMin, false)}`;
    } else if (nextClear) {
      headline = `Possible Gap now until ${formatDayClock(firstSeg.endMin, false)}, then Go Window through ${formatDayClock(nextClear.endMin, false)}`;
      shortPillText = `Go Window ${formatDayClock(nextClear.startMin, false)}`;
    } else if (nextClosure) {
      headline = `Possible Gap now until ${formatDayClock(firstSeg.endMin, false)}. Closure risk from ${formatDayClock(nextClosure.startMin, false)}`;
      shortPillText = `Possible Gap until ${formatDayClock(firstSeg.endMin, false)}`;
    } else {
      headline = `Light snow & chains possible over ${pass.summitName} for the next 36 hours`;
      shortPillText = `Chains possible (36h)`;
    }
  } else {
    if (nextClear) {
      headline = `Closure risk through ${formatDayClock(firstSeg.endMin, false)}. Next Go Window starts ${formatDayClock(nextClear.startMin, false)}`;
      shortPillText = `Next Go Window ${formatDayClock(nextClear.startMin, false)}`;
    } else {
      const nextGap = enrichedSegments.find((s, i) => i > 0 && s.tier === 'gap');
      headline = nextGap
        ? `Heavy snow & closure risk through ${formatDayClock(firstSeg.endMin, false)}. Lighter break ${formatDayClock(nextGap.startMin, false)}`
        : `Heavy snow & closure risk over ${pass.summitName} for the next 36 hours`;
      shortPillText = nextGap ? `Break ${formatDayClock(nextGap.startMin, false)}` : `Closure Risk (36h)`;
    }
  }

  // "If you miss this one" lookahead (hours 36..120)
  const lookahead = scoredHours.slice(36);
  const findStretch = (allowedTiers, minLen) => {
    let run = [];
    for (const hr of lookahead) {
      if (allowedTiers.includes(hr.tier)) {
        run.push(hr);
        if (run.length >= minLen) return run[0];
      } else {
        run = [];
      }
    }
    return null;
  };
  const nextBreakHr = findStretch(['gap', 'clear'], 3);
  const nextClearStretchHr = findStretch(['clear'], 4);
  const timeOfDayWord = (h) => (h < 11 ? 'morning' : h < 16 ? 'afternoon' : 'evening');
  const nextBreakText = nextBreakHr
    ? `${DOW_LONG[pseudoEpochMinToParts(nextBreakHr.epochMin).dow]}, ${timeOfDayWord(nextBreakHr.parts.h)}`
    : null;
  const nextClearText = nextClearStretchHr
    ? `maybe ${DOW_LONG[pseudoEpochMinToParts(nextClearStretchHr.epochMin).dow]}`
    : null;

  // Build 5-Day Daily Outlook (next 5 full calendar days starting tomorrow, or today if early morning)
  const todayKey = `${nowParts.y}-${String(nowParts.mo).padStart(2, '0')}-${String(nowParts.d).padStart(2, '0')}`;
  const byDay = new Map();
  for (const hr of scoredHours) {
    if (hr.dateKey === todayKey && nowParts.h >= 16) continue; // late afternoon -> start 5-day card with tomorrow like Storm Gap
    if (!byDay.has(hr.dateKey)) byDay.set(hr.dateKey, []);
    byDay.get(hr.dateKey).push(hr);
  }

  const dailyCards = Array.from(byDay.entries())
    .slice(0, 5)
    .map(([dateKey, hrs]) => {
      const p0 = pseudoEpochMinToParts(hrs[0].epochMin);
      const totalSnow = hrs.reduce((s, x) => s + x.snowIn, 0);
      const minF = Math.round(Math.min(...hrs.map((x) => x.airF)));
      const maxF = Math.round(Math.max(...hrs.map((x) => x.airF)));
      const closureCount = hrs.filter((x) => x.tier === 'closure').length;
      const gapCount = hrs.filter((x) => x.tier === 'gap').length;

      let dotTier = 'clear';
      let title = 'Clear / Dry';
      let chainHint = 'No chains expected';
      if (closureCount >= 3 || totalSnow >= 5) {
        dotTier = 'closure';
        title = totalSnow >= 10 ? 'Heavy snow' : 'Snow';
        chainHint = 'Chains likely';
      } else if (gapCount >= 3 || totalSnow >= 0.5) {
        dotTier = 'gap';
        title = 'Light snow';
        chainHint = 'Chains possible';
      }

      // Find timing phrase (starts late, tapering by X PM, off and on)
      const snowHrs = hrs.filter((x) => x.snowIn >= 0.08);
      let timingPhrase = '';
      if (snowHrs.length > 0 && snowHrs.length <= hrs.length * 0.85) {
        const firstH = snowHrs[0].parts.h;
        const lastH = snowHrs[snowHrs.length - 1].parts.h;
        if (firstH >= 18) timingPhrase = `starts late, about ${formatClock12(firstH)}`;
        else if (lastH <= 18 && lastH >= 10) timingPhrase = `tapering by about ${formatClock12(lastH + 1)}`;
        else timingPhrase = 'off and on';
      } else if (snowHrs.length > hrs.length * 0.85) {
        timingPhrase = 'steady snow';
      }

      // Check for a clear/gap window >= 3 hours inside the day
      let gapCallout = '';
      if (dotTier !== 'clear') {
        let bestRun = [];
        let curRun = [];
        for (const hr of hrs) {
          if (hr.tier === 'clear' || (dotTier === 'closure' && hr.tier === 'gap')) {
            curRun.push(hr);
            if (curRun.length > bestRun.length) bestRun = [...curRun];
          } else {
            curRun = [];
          }
        }
        if (bestRun.length >= 3) {
          const startH = bestRun[0].parts.h;
          const endH = bestRun[bestRun.length - 1].parts.h;
          if (startH >= 11 && endH >= 20) {
            gapCallout = `Possible gap after about ${formatClock12(startH)}`;
          } else if (startH <= 9 && endH <= 16) {
            gapCallout = `Possible gap until about ${formatClock12(endH + 1)}`;
          } else {
            gapCallout = `Possible gap ${formatClock12(startH)} – ${formatClock12(endH + 1)}`;
          }
        }
      }

      return {
        dateKey,
        dow: DOW_SHORT[p0.dow],
        monthDay: `${MONTH_SHORT[p0.mo - 1]} ${p0.d}`,
        dotTier,
        title,
        subtitle: [chainHint, timingPhrase, `${minF}–${maxF}°F`].filter(Boolean).join(' · '),
        snowLabel: formatSnowAmount(totalSnow),
        gapCallout
      };
    });

  const cur = scoredHours[0];
  return {
    pass,
    avoidMode,
    order,
    liveBlocked,
    liveChains,
    liveChainCode,
    current: {
      airF: Math.round(cur.airF),
      groundF: Math.round(cur.groundF),
      snowDepthIn: cur.snowDepthIn,
      gustMph: Math.round(cur.gustMph)
    },
    hours36,
    segments: enrichedSegments,
    headline,
    shortPillText,
    nextBreakText,
    nextClearText,
    dailyCards
  };
}

/* ---------- UI Rendering (NWS Banner + Go-Window Tab + Hero Summary Pill) ---------- */
function renderNwsBanner(alerts, pass) {
  const hostLive = document.getElementById('nwsAlertBanner');
  const hostPlanner = document.getElementById('stormGapNwsBanner');
  const topAlert = Array.isArray(alerts) && alerts.length > 0 ? alerts[0] : null;

  const html = topAlert
    ? `
      <div class="nws-banner-inner nws-level-${topAlert.level}">
        <div class="nws-banner-top">
          <div class="nws-banner-copy">
            <strong>${escapeHtml(topAlert.event)}: ${escapeHtml(pass.shortName)}${topAlert.endLabel ? `, now until ${escapeHtml(topAlert.endLabel)}` : ''}</strong>
            <span>${topAlert.level === 'warning' ? 'The National Weather Service advises against travel during this warning.' : 'Monitor pass conditions closely before departing.'}</span>
          </div>
          <button type="button" class="nws-read-btn" data-toggle-nws>${stormGapState.nwsExpanded ? 'Hide' : 'Read it'}</button>
        </div>
        <div class="nws-banner-detail ${stormGapState.nwsExpanded ? '' : 'hidden'}">
          <p>${escapeHtml(topAlert.description || topAlert.headline)}</p>
          ${topAlert.instruction ? `<p class="nws-instruction">${escapeHtml(topAlert.instruction)}</p>` : ''}
        </div>
      </div>
    `
    : '';

  [hostLive, hostPlanner].forEach((el) => {
    if (!el) return;
    if (!topAlert) {
      el.classList.add('hidden');
      el.innerHTML = '';
      return;
    }
    el.classList.remove('hidden');
    el.innerHTML = html;
    el.querySelector('[data-toggle-nws]')?.addEventListener('click', () => {
      stormGapState.nwsExpanded = !stormGapState.nwsExpanded;
      renderNwsBanner(alerts, pass);
    });
  });
}

function renderStormGapView() {
  const pass = STORM_GAP_PASSES[state.corridor] || STORM_GAP_PASSES.i80;
  const cached = stormGapState.cache[pass.id];
  const container = document.getElementById('stormGapContent');
  const heroPill = document.getElementById('heroGoWindowPill');
  const tabBadge = document.getElementById('goWindowTabBadge');

  if (!cached) {
    if (container) {
      container.innerHTML = `<div class="sg-loading">Loading NOAA &amp; European ensemble forecast for ${escapeHtml(pass.summitName)}…</div>`;
    }
    return;
  }

  renderNwsBanner(cached.nwsAlerts || [], pass);

  if (cached.error || !cached.forecastJson) {
    if (container) {
      container.innerHTML = `<div class="sg-loading">Forecast temporarily unavailable (${escapeHtml(cached.error || 'network error')}). Live Caltrans cameras &amp; closures remain active in Live Now.</div>`;
    }
    return;
  }

  const blockage = typeof getCorridorBlockageStatus === 'function'
    ? getCorridorBlockageStatus(state.corridor, state.routeLegStatus)
    : { routeBlocked: false };
  const chainRange = typeof getActiveChainRange === 'function' ? getActiveChainRange() : null;

  const analysis = analyzeStormGapForecast(cached.forecastJson, pass, {
    avoidMode: state.avoidMode || 'closures',
    order: state.order,
    liveBlocked: blockage.routeBlocked,
    liveChains: Boolean(chainRange),
    liveChainCode: chainRange?.highestCode || ''
  });
  if (!analysis) return;

  // Update Hero summary pill & Tab badge
  const pillTier = analysis.segments[0]?.tier || 'clear';
  if (heroPill) {
    heroPill.className = `hero-gowindow-pill sg-tone-${pillTier}`;
    heroPill.innerHTML = `<span class="sg-dot"></span><span>${escapeHtml(analysis.shortPillText)}</span><span class="sg-chevron">→</span>`;
    heroPill.classList.remove('hidden');
  }
  if (tabBadge) {
    tabBadge.className = `mode-tab-badge sg-tone-${pillTier}`;
    tabBadge.textContent = pillTier === 'clear' ? 'Go Window' : pillTier === 'gap' ? 'Gap' : 'Storm';
    tabBadge.classList.remove('hidden');
  }

  if (!container) return;

  const isEB = state.order === 'eb';
  const liveRoadChip = analysis.liveBlocked
    ? `<span class="sg-stat-chip sg-chip-closed"><span class="sg-dot"></span>${escapeHtml(pass.route)} closed now</span>`
    : `<span class="sg-stat-chip sg-chip-open"><span class="sg-dot"></span>Open to cars</span>`;
  const liveChainChip = analysis.liveChains
    ? `<span class="sg-stat-chip sg-chip-chains"><span class="sg-dot"></span>Chains ${escapeHtml(analysis.liveChainCode || 'R-2')} on ${escapeHtml(pass.route)} now</span>`
    : `<span class="sg-stat-chip sg-chip-open"><span class="sg-dot"></span>No chain controls now</span>`;

  // Phase header labels above the 36-hour bar (collision-free & right-edge-safe on Mobile, iPad & Desktop)
  const isCompactBar = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 640px)').matches;
  const phasePriority = { closure: 1, clear: 2, gap: 3 };
  const rawPhaseLabels = analysis.segments
    .map((seg, idx) => {
      const leftPct = (seg.startIdx / 36) * 100;
      const isRightAnchored = leftPct > 70;
      const text = isCompactBar && seg.tier === 'closure' ? 'CLOSURE' : seg.barTag;
      const estPctW = isCompactBar ? (text.length * 2.1 + 4) : (text.length * 1.15 + 3);
      const startPct = isRightAnchored ? Math.max(0, 100 - estPctW) : leftPct;
      const endPct = isRightAnchored ? 100 : Math.min(100, leftPct + estPctW);
      return { seg, idx, leftPct, isRightAnchored, text, startPct, endPct, priority: phasePriority[seg.tier] || 3 };
    })
    .sort((a, b) => a.priority - b.priority || a.idx - b.idx);

  const placedPhases = [];
  const keptPhases = [];
  const phaseGapPct = isCompactBar ? 3.5 : 2.0;
  rawPhaseLabels.forEach((p) => {
    const overlaps = placedPhases.some((q) => !(p.endPct + phaseGapPct <= q.startPct || p.startPct >= q.endPct + phaseGapPct));
    if (!overlaps) {
      placedPhases.push({ startPct: p.startPct, endPct: p.endPct });
      keptPhases.push(p);
    }
  });
  keptPhases.sort((a, b) => a.idx - b.idx);

  const barHeadersHtml = keptPhases
    .map((p) => p.isRightAnchored
      ? `<span class="sg-bar-phase sg-phase-${p.seg.tier} sg-phase-right" style="right:0">${p.text}</span>`
      : `<span class="sg-bar-phase sg-phase-${p.seg.tier}" style="left:${p.leftPct.toFixed(1)}%">${p.text}</span>`
    )
    .join('');

  // 36 vertical hourly bars
  const barsHtml = analysis.hours36
    .map((hr, idx) => {
      const isSelected = stormGapState.selectedHourIdx === idx;
      return `<button type="button" class="sg-bar sg-bar-${hr.tier} ${isSelected ? 'is-selected' : ''}" data-sg-hour="${idx}" aria-label="${formatDayClock(hr.epochMin, false)}: ${hr.tier}, ${hr.snowIn.toFixed(2)} in/hr snow, ${Math.round(hr.airF)}°F"></button>`;
    })
    .join('');

  // Clean 6-hour time ticks below bar
  const ticksHtml = [0, 6, 12, 18, 24, 30]
    .map((idx) => {
      const hr = analysis.hours36[idx];
      if (!hr) return '';
      const label = idx === 0
        ? 'Now'
        : hr.parts.h === 0
          ? DOW_SHORT[pseudoEpochMinToParts(hr.epochMin).dow]
          : formatClock12(hr.parts.h, 0, true);
      return `<span style="left:${((idx / 36) * 100).toFixed(1)}%">${label}</span>`;
    })
    .join('');

  // Selected hour inspect readout
  const formatScrubLine = (hr) => {
    const chainNote = hr.tier === 'closure'
      ? 'Closure risk'
      : hr.reason === 'ice_chains'
        ? 'Chains/ice hold'
        : hr.reason === 'plow'
          ? 'Plow clearing'
          : hr.tier === 'gap'
            ? 'Chains likely'
            : 'No chains expected';
    return `<strong>${formatDayClock(hr.epochMin, false)}</strong> · ${chainNote} · Snow ${hr.snowIn.toFixed(2)}"/hr (NOAA ${hr.gfsSnow.toFixed(2)}" / ECMWF ${hr.ecSnow.toFixed(2)}") · Air ${Math.round(hr.airF)}°F · Ground ${Math.round(hr.groundF)}°F · Gusts ${Math.round(hr.gustMph)} mph`;
  };
  const selHr = stormGapState.selectedHourIdx !== null ? analysis.hours36[stormGapState.selectedHourIdx] : null;
  const scrubReadoutHtml = selHr
    ? formatScrubLine(selHr)
    : 'Tap or hover any bar to inspect hourly snowfall, chain/ice persistence, wind gusts, and NOAA vs. ECMWF models.';

  // Storyline timeline blocks
  const timelineHtml = analysis.segments
    .map((seg) => {
      const departuresHtml = seg.departures.length > 0
        ? `
          <div class="sg-depart-grid ${seg.departures.length === 3 ? 'depart-3' : ''}">
            ${seg.departures.map((d) => `
              <div class="sg-depart-tile">
                <span class="sg-depart-town">${escapeHtml(d.town)}</span>
                <strong class="sg-depart-time tabular">${escapeHtml(d.windowText)}</strong>
              </div>
            `).join('')}
          </div>
          <p class="sg-drive-note">${escapeHtml(isEB ? pass.ebDriveSummary : `Drive home: ${pass.wbDriveSummary}`)}. Holiday &amp; storm traffic can add delays — verify on Google Maps before leaving.</p>
        `
        : '';

      const agreeHtml = seg.tier === 'clear' || seg.tier === 'closure'
        ? `<div class="sg-agree-pill ${seg.modelsAgree ? 'is-agree' : 'is-diff'}">
            ${seg.modelsAgree
              ? '✓ Both forecast runs agree'
              : `⚠ Models differ (NOAA ${seg.gfsTotal.toFixed(1)}" vs ECMWF ${seg.ecTotal.toFixed(1)}")`}
          </div>`
        : '';

      const peakHtml = seg.peakRiskLabel
        ? `<div class="sg-closure-callout"><span class="sg-dot"></span>${escapeHtml(seg.peakRiskLabel)}</div>`
        : '';

      return `
        <div class="sg-timeline-step sg-step-${seg.tier}">
          <div class="sg-step-rail" aria-hidden="true"><span class="sg-step-dot"></span><span class="sg-step-line"></span></div>
          <div class="sg-step-body">
            <div class="sg-step-time">${escapeHtml(seg.rangeHeader)}</div>
            <h4 class="sg-step-title">${escapeHtml(seg.label)}</h4>
            <p class="sg-step-desc">${escapeHtml(seg.summary)}</p>
            ${departuresHtml}
            ${agreeHtml}
            ${peakHtml}
          </div>
        </div>
      `;
    })
    .join('');

  const missCardHtml = (analysis.nextBreakText || analysis.nextClearText)
    ? `
      <div class="sg-miss-card">
        <span class="eyebrow">IF YOU MISS THIS ONE</span>
        ${analysis.nextBreakText ? `
          <div class="sg-miss-row">
            <strong>Possible break: ${escapeHtml(analysis.nextBreakText)}</strong>
            <span>Lighter snow for a few hours. Expect chain controls.</span>
          </div>
        ` : ''}
        ${analysis.nextClearText ? `
          <div class="sg-miss-row">
            <strong>Next clear stretch: ${escapeHtml(analysis.nextClearText)}</strong>
            <span>After heavy snow, Caltrans can take hours to clear and reopen the pass.</span>
          </div>
        ` : ''}
      </div>
    `
    : '';

  const dailyHtml = analysis.dailyCards
    .map((d) => `
      <div class="sg-day-row">
        <div class="sg-day-date">
          <strong>${escapeHtml(d.dow)}</strong>
          <span>${escapeHtml(d.monthDay)}</span>
        </div>
        <span class="sg-day-dot sg-dot-${d.dotTier}" aria-hidden="true"></span>
        <div class="sg-day-main">
          <strong>${escapeHtml(d.title)}</strong>
          <span>${escapeHtml(d.subtitle)}</span>
          ${d.gapCallout ? `<span class="sg-day-gap"><span class="sg-dot"></span>${escapeHtml(d.gapCallout)}</span>` : ''}
        </div>
        <div class="sg-day-snow tabular">${escapeHtml(d.snowLabel)}</div>
      </div>
    `)
    .join('');

  container.innerHTML = `
    <div class="sg-top-card">
      <div class="sg-stat-chips">
        ${liveRoadChip}
        ${liveChainChip}
        <span class="sg-stat-chip">${escapeHtml(pass.summitName)} <strong class="tabular">${analysis.current.airF}°F</strong></span>
        <span class="sg-stat-chip">Summit ground <strong class="tabular">${analysis.current.groundF}°F</strong></span>
        ${analysis.current.snowDepthIn !== null ? `<span class="sg-stat-chip">Snow depth (model) <strong class="tabular">~${analysis.current.snowDepthIn}"</strong></span>` : ''}
      </div>

      <div class="sg-controls-grid">
        <div class="sg-control-group">
          <span class="sg-control-label">I'm heading:</span>
          <div class="segmented">
            <button type="button" class="seg-btn ${isEB ? 'active' : ''}" data-sg-dir="eb">Up to Tahoe</button>
            <button type="button" class="seg-btn ${!isEB ? 'active' : ''}" data-sg-dir="wb">Home from Tahoe</button>
          </div>
        </div>
        <div class="sg-control-group">
          <span class="sg-control-label">Plan to avoid:</span>
          <div class="segmented">
            <button type="button" class="seg-btn ${analysis.avoidMode === 'closures' ? 'active' : ''}" data-sg-avoid="closures">Closures</button>
            <button type="button" class="seg-btn ${analysis.avoidMode === 'chains' ? 'active' : ''}" data-sg-avoid="chains">Chain controls too</button>
          </div>
        </div>
      </div>

      <div class="sg-headline-block">
        <span class="eyebrow">${escapeHtml(pass.summitName.toUpperCase())} · NEXT 36 HOURS</span>
        <h2 class="sg-headline">${escapeHtml(analysis.headline)}</h2>
      </div>

      <div class="sg-bar-chart-wrap">
        <div class="sg-bar-phases">${barHeadersHtml}</div>
        <div class="sg-bars-grid" role="group" aria-label="36-hour travel condition timeline">${barsHtml}</div>
        <div class="sg-bar-ticks tabular">${ticksHtml}</div>
        <div class="sg-scrub-readout tabular" id="sgScrubReadout">${scrubReadoutHtml}</div>
      </div>

      <div class="sg-timeline">
        ${timelineHtml}
      </div>

      ${missCardHtml}
    </div>

    <div class="sg-daily-card">
      <div class="sg-daily-head">
        <span class="eyebrow">5-DAY PASS OUTLOOK · ${escapeHtml(pass.summitName.toUpperCase())}</span>
        <span class="muted small">NOAA HRRR/GFS + ECMWF Ensemble</span>
      </div>
      <div class="sg-daily-list">
        ${dailyHtml}
      </div>
    </div>
  `;

  // Bind interactive controls inside the Go-Window view
  container.querySelectorAll('[data-sg-dir]').forEach((btn) => {
    btn.addEventListener('click', () => setTravelDirection(btn.dataset.sgDir));
  });
  container.querySelectorAll('[data-sg-avoid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.avoidMode = btn.dataset.sgAvoid === 'chains' ? 'chains' : 'closures';
      localStorage.setItem('i80_avoid_mode', state.avoidMode);
      renderStormGapView();
    });
  });

  const updateScrub = (idx) => {
    stormGapState.selectedHourIdx = idx;
    const hr = analysis.hours36[idx];
    const readout = document.getElementById('sgScrubReadout');
    if (readout && hr) {
      readout.innerHTML = formatScrubLine(hr);
    }
    container.querySelectorAll('.sg-bar').forEach((b, i) => b.classList.toggle('is-selected', i === idx));
  };

  container.querySelectorAll('[data-sg-hour]').forEach((bar) => {
    const idx = Number(bar.dataset.sgHour);
    bar.addEventListener('mouseenter', () => updateScrub(idx));
    bar.addEventListener('click', () => updateScrub(idx));
  });
}

async function refreshStormGapForCorridor(corridorId = state.corridor, force = false) {
  stormGapState.selectedHourIdx = null;
  renderStormGapView();
  await fetchStormGapData(corridorId, force);
  if (state.corridor === corridorId) {
    renderStormGapView();
  }
}
