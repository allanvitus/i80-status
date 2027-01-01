/* ==========================================================================
   Live Corridor Updates Feed (CHP Truckee / Placerville / South Lake / Amador
   + Caltrans Districts 3 & 10)
   ========================================================================== */
function matchesUpdateDirection(item, order = state.order, corridorId = state.corridor) {
  const txt = `${item.title || ''} ${item.text || ''}`;

  if (corridorId === 'i80') {
    const hasI80E = /\b(i-?80\s*e\b|eb\s+i?-?80\b|i-?80\s*eb\b|80\s*eb\b|eastbound\s+i?-?80|i-?80\s+eastbound)/i.test(txt);
    const hasI80W = /\b(i-?80\s*w\b|wb\s+i?-?80\b|i-?80\s*wb\b|80\s*wb\b|westbound\s+i?-?80|i-?80\s+westbound)/i.test(txt);
    if (hasI80E !== hasI80W) return order === 'eb' ? hasI80E : hasI80W;

    const has267S = /\b(sb\s*(sr-?)?267\b|(sr-?)?267\s*sb\b|sr-?267\s*s\b|southbound\s*(sr-?)?267)/i.test(txt);
    const has267N = /\b(nb\s*(sr-?)?267\b|(sr-?)?267\s*nb\b|sr-?267\s*n\b|northbound\s*(sr-?)?267)/i.test(txt);
    if (has267S !== has267N) return order === 'eb' ? has267S : has267N;

    const has89S = /\b(sb\s*(sr-?)?89\b|(sr-?)?89\s*sb\b|sr-?89\s*s\b|southbound\s*(sr-?)?89)/i.test(txt);
    const has89N = /\b(nb\s*(sr-?)?89\b|(sr-?)?89\s*nb\b|sr-?89\s*n\b|northbound\s*(sr-?)?89)/i.test(txt);
    if (has89S !== has89N) return order === 'eb' ? has89S : has89N;

    const has28E = /\b(eb\s*(sr-?)?28\b|(sr-?)?28\s*eb\b|sr-?28\s*e\b|eastbound\s*(sr-?)?28)/i.test(txt);
    const has28W = /\b(wb\s*(sr-?)?28\b|(sr-?)?28\s*wb\b|sr-?28\s*w\b|westbound\s*(sr-?)?28)/i.test(txt);
    if (has28E !== has28W) return order === 'eb' ? has28E : has28W;
  } else if (corridorId === 'us50') {
    const has50E = /\b(us-?50\s*e\b|eb\s+(us-?)?50\b|(us-?)?50\s*eb\b|eastbound\s+(us-?)?50)/i.test(txt);
    const has50W = /\b(us-?50\s*w\b|wb\s+(us-?)?50\b|(us-?)?50\s*wb\b|westbound\s+(us-?)?50)/i.test(txt);
    if (has50E !== has50W) return order === 'eb' ? has50E : has50W;

    const has89S = /\b(sb\s*(sr-?)?89\b|(sr-?)?89\s*sb\b|sr-?89\s*s\b|southbound\s*(sr-?)?89)/i.test(txt);
    const has89N = /\b(nb\s*(sr-?)?89\b|(sr-?)?89\s*nb\b|sr-?89\s*n\b|northbound\s*(sr-?)?89)/i.test(txt);
    if (has89S !== has89N) return order === 'eb' ? has89S : has89N;
  } else if (corridorId === 'sr88') {
    const has88E = /\b(sr-?88\s*e\b|eb\s+(sr-?)?88\b|(sr-?)?88\s*eb\b|eastbound\s+(sr-?)?88)/i.test(txt);
    const has88W = /\b(sr-?88\s*w\b|wb\s+(sr-?)?88\b|(sr-?)?88\s*wb\b|westbound\s+(sr-?)?88)/i.test(txt);
    if (has88E !== has88W) return order === 'eb' ? has88E : has88W;

    const has89N = /\b(nb\s*(sr-?)?89\b|(sr-?)?89\s*nb\b|sr-?89\s*n\b|northbound\s*(sr-?)?89)/i.test(txt);
    const has89S = /\b(sb\s*(sr-?)?89\b|(sr-?)?89\s*sb\b|sr-?89\s*s\b|southbound\s*(sr-?)?89)/i.test(txt);
    if (has89N !== has89S) return order === 'eb' ? has89N : has89S;
  }

  return true;
}

function buildCaltransFeedItems() {
  const cfg = getCorridorConfig();
  const items = [];
  const nowMs = Date.now();
  const isEB = state.order === 'eb';
  const dirLabel = isEB ? 'EB' : 'WB';
  const timeLabel = new Date(nowMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const isD10Primary = state.corridor === 'sr88';
  const defaultSrcLabel = isD10Primary ? 'Caltrans D10' : 'Caltrans D3';
  const defaultHandle = isD10Primary ? '@CaltransDist10' : '@CaltransDist3';
  const primaryNum = cfg.primaryRoute.replace(/[^\d]/g, '') || '80';

  // 1. Active directional closures & bulletins
  state.roadClosures.forEach((c, i) => {
    const rtNum = c.route.replace(/[^\d]/g, '') || primaryNum;
    const isD10 = rtNum === '88' || (rtNum === '89' && /pickett|luther|alpine/i.test(`${c.title} ${c.detail}`));
    items.push({
      id: `ct-closure-${state.corridor}-${i}`,
      source: 'caltrans',
      sourceLabel: isD10 ? 'Caltrans D10' : 'Caltrans D3',
      handle: isD10 ? '@CaltransDist10' : '@CaltransDist3',
      category: c.severity === 'full' || c.severity === 'lane' ? 'closure' : 'chains',
      isTruckOnly: c.severity === 'truck',
      title: c.title,
      text: c.detail,
      timestamp: `Live · ${timeLabel}`,
      epoch: nowMs - i * 1000,
      url: `https://roads.dot.ca.gov/?roadnumber=${encodeURIComponent(rtNum)}`
    });
  });

  // 2. Active chain control summary on primary highway
  const range = getActiveChainRange();
  if (range) {
    const spanText = isEB ? `${range.westName} → ${range.eastName}` : `${range.eastName} → ${range.westName}`;
    items.push({
      id: `ct-cc-${state.corridor}`,
      source: 'caltrans',
      sourceLabel: defaultSrcLabel,
      handle: defaultHandle,
      category: 'chains',
      isTruckOnly: false,
      title: `${cfg.primaryRoute} ${dirLabel} Chain Control (${range.highestCode})`,
      text: `${range.highestCode} chains required on ${cfg.primaryRoute} ${isEB ? 'Eastbound' : 'Westbound'} (${spanText}, ${range.count} active checkpoints).`,
      timestamp: `Live · ${timeLabel}`,
      epoch: nowMs - 20000,
      url: `https://roads.dot.ca.gov/?roadnumber=${encodeURIComponent(primaryNum)}`
    });
  }

  // 3. Summarize connecting routes (Kings Beach legs for I-80; inter-resort connector for US-50 & SR-88)
  const connLegs = state.corridor === 'i80'
    ? state.routeLegStatus.filter((l) => l.route !== cfg.primaryRoute)
    : (state.connectorLegStatus || []);
  const activeConnLegs = connLegs.filter((l) => l.level !== 'open');
  const connTitle = state.corridor === 'i80'
    ? (isEB ? 'Truckee → Kings Beach Routes' : 'Kings Beach → Truckee Routes')
    : state.corridor === 'us50'
      ? 'Connector to Kirkwood (SR-89 ↔ SR-88)'
      : 'Connector to Heavenly (SR-88 ↔ SR-89)';
  const connRoadNum = state.corridor === 'i80' ? '267' : '89';

  if (activeConnLegs.length > 0) {
    items.push({
      id: `ct-conn-${state.corridor}`,
      source: 'caltrans',
      sourceLabel: state.corridor === 'i80' ? 'Caltrans D3' : 'Caltrans D3/D10',
      handle: state.corridor === 'i80' ? '@CaltransDist3' : '@CaltransDist3 / D10',
      category: activeConnLegs.some((l) => l.level === 'closed') ? 'closure' : 'chains',
      isTruckOnly: false,
      title: connTitle,
      text: activeConnLegs.map((l) => `${l.displayRoute || l.route}: ${l.badge} (${l.span})`).join(' · '),
      timestamp: `Live · ${timeLabel}`,
      epoch: nowMs - 30000,
      url: `https://roads.dot.ca.gov/?roadnumber=${connRoadNum}`
    });
  } else if (connLegs.length > 0) {
    items.push({
      id: `ct-conn-open-${state.corridor}`,
      source: 'caltrans',
      sourceLabel: state.corridor === 'i80' ? 'Caltrans D3' : 'Caltrans D3/D10',
      handle: state.corridor === 'i80' ? '@CaltransDist3' : '@CaltransDist3 / D10',
      category: 'status',
      isTruckOnly: false,
      title: `${connTitle} · Open`,
      text: connLegs.map((l) => `${l.displayRoute || l.route} Open`).join(' · '),
      timestamp: `Live · ${timeLabel}`,
      epoch: nowMs - 40000,
      url: `https://roads.dot.ca.gov/?roadnumber=${connRoadNum}`
    });
  }

  return items;
}

function formatUpdateTime(item) {
  if (!item.timestamp) return 'Live';
  if (String(item.timestamp).startsWith('Live')) return item.timestamp;
  if (item.epoch && item.epoch > 0) {
    const diffMin = Math.round((Date.now() - item.epoch) / 60000);
    if (diffMin >= 0 && diffMin < 2) return 'Just now';
    if (diffMin >= 2 && diffMin < 60) return `${diffMin}m ago`;
    if (diffMin >= 60 && diffMin < 1440) {
      const hrs = Math.floor(diffMin / 60);
      return `${hrs}h ago`;
    }
  }
  return String(item.timestamp).replace(/\s+/g, ' ');
}

function renderLiveUpdates() {
  if (!dom.liveUpdatesFeed) return;
  const cfg = getCorridorConfig();

  const chpAndX = (state.liveUpdates || [])
    .filter((item) => {
      const list = Array.isArray(item.corridors) ? item.corridors : ['i80'];
      return list.includes(state.corridor);
    })
    .filter((item) => matchesUpdateDirection(item));

  const caltransBuilt = buildCaltransFeedItems();
  const combined = [...chpAndX, ...caltransBuilt].filter((item) => {
    if (!state.showTruckInfo && item.isTruckOnly) return false;
    if (state.updatesTab === 'chp') return item.source === 'chp' || item.source === 'chp_x';
    if (state.updatesTab === 'caltrans') return item.source === 'caltrans' || item.source === 'caltrans_x';
    return true;
  });

  combined.sort((a, b) => (b.epoch || 0) - (a.epoch || 0));

  const syncTime = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dirTag = state.order === 'eb' ? `Eastbound (${cfg.tripArrowEB})` : `Westbound (${cfg.tripArrowWB})`;
  dom.updatesSyncMeta.textContent = `Updated ${syncTime} · ${dirTag} · ${combined.length} updates`;

  const isPhoneCarousel = window.matchMedia && window.matchMedia('(max-width: 640px)').matches;
  const maxDefault = isPhoneCarousel ? 12 : 6;
  const totalCap = Math.min(combined.length, 16);
  const shownCount = isPhoneCarousel || state.updatesExpanded ? totalCap : Math.min(totalCap, maxDefault);

  if (combined.length === 0) {
    dom.liveUpdatesFeed.innerHTML = `
      <div class="empty-note">
        No active ${state.order === 'eb' ? 'Eastbound' : 'Westbound'} CHP or Caltrans alerts for ${escapeHtml(cfg.primaryRoute)} right now. Use the 𝕏 links above for latest social posts.
      </div>
    `;
    if (dom.updatesMoreRow) {
      dom.updatesMoreRow.classList.add('hidden');
      dom.updatesMoreRow.innerHTML = '';
    }
  } else {
    dom.liveUpdatesFeed.innerHTML = combined
      .slice(0, shownCount)
      .map((item) => {
        const isChp = item.source === 'chp' || item.source === 'chp_x';
        const srcClass = isChp ? 'src-chp' : 'src-caltrans';
        const catClass = item.category === 'closure' ? 'cat-closure' : item.category === 'incident' ? 'cat-incident' : '';
        return `
          <a class="update-item ${catClass}" href="${escapeHtml(item.url || '#')}" target="_blank" rel="noopener noreferrer">
            <div class="update-item-top">
              <div class="update-source-row">
                <span class="update-source-badge ${srcClass}">${escapeHtml(item.sourceLabel)}</span>
                <span class="update-source-handle mono small muted">${escapeHtml(item.handle || '')}</span>
              </div>
              <span class="update-time">${escapeHtml(formatUpdateTime(item))}</span>
            </div>
            <div class="update-title">${escapeHtml(item.title)}</div>
            <div class="update-body">${escapeHtml(item.text)}</div>
          </a>
        `;
      })
      .join('');

    if (dom.updatesMoreRow) {
      if (!isPhoneCarousel && totalCap > maxDefault) {
        dom.updatesMoreRow.classList.remove('hidden');
        dom.updatesMoreRow.innerHTML = `
          <button type="button" class="updates-more-btn" id="updatesMoreBtn">
            ${state.updatesExpanded ? 'Show fewer updates ▴' : `Show all ${totalCap} updates ▾`}
          </button>
        `;
        dom.updatesMoreRow.querySelector('#updatesMoreBtn')?.addEventListener('click', () => {
          state.updatesExpanded = !state.updatesExpanded;
          renderLiveUpdates();
        });
      } else {
        dom.updatesMoreRow.classList.add('hidden');
        dom.updatesMoreRow.innerHTML = '';
      }
    }
  }

  if (!state.xApiConfigured) {
    dom.updatesXNote.innerHTML = `<span>${cfg.xNoteHtml}</span>`;
    dom.updatesXNote.classList.remove('hidden');
  } else {
    dom.updatesXNote.classList.add('hidden');
  }
}

/* ==========================================================================
   Interactive Sierra Elevation Profile (SVG — adapts to I-80, US-50, SR-88)
   ========================================================================== */
function renderElevationProfile() {
  const svg = dom.elevationSvg;
  const cfg = getCorridorConfig();
  const cams = getOrderedCameras();
  const visibleIds = new Set(getVisibleCameras().map((c) => c.id));
  const isEB = state.order === 'eb';

  // Measure actual rendered container width for crisp 1:1 SVG coordinates (zero horizontal squishing!)
  const measuredW = Math.round(dom.elevationChartWrap?.clientWidth || 0);
  const W = Math.max(300, measuredW || 1000);
  const isNarrow = W < 540;
  const H = isNarrow ? 138 : 155;
  const padL = isNarrow ? 34 : 44;
  const padR = isNarrow ? 16 : 28;
  const padT = 20;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

  const minMP = cfg.mpMin;
  const maxMP = cfg.mpMax;
  const minElev = cfg.elevMin;
  const maxElev = cfg.elevMax;

  const xForMP = (mp) => {
    const t = Math.max(0, Math.min(1, (mp - minMP) / (maxMP - minMP)));
    const oriented = isEB ? t : 1 - t;
    return padL + oriented * plotW;
  };
  const yForElev = (elev) => padT + (1 - (elev - minElev) / (maxElev - minElev)) * plotH;

  dom.elevationSubtitle.textContent = isEB ? cfg.elevSubtitleEB : cfg.elevSubtitleWB;

  // Build main highway profile line: use terrainSpine when provided (e.g., SR-88), otherwise main corridor cameras
  let spinePts = [];
  if (Array.isArray(cfg.terrainSpine) && cfg.terrainSpine.length > 1) {
    spinePts = cfg.terrainSpine
      .map((p) => ({ x: xForMP(p.mp), y: yForElev(p.elev) }))
      .sort((a, b) => a.x - b.x);
  } else {
    const camPts = cams
      .filter((c) => !c.isConnector)
      .map((c) => ({ x: xForMP(c.corridorMP || c.milepost), y: yForElev(c.elevation) }))
      .sort((a, b) => a.x - b.x);
    camPts.forEach((p) => {
      if (spinePts.length === 0 || Math.abs(p.x - spinePts[spinePts.length - 1].x) > 1.5) {
        spinePts.push(p);
      }
    });
  }
  if (spinePts.length < 2) return;

  const linePath = spinePts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const baseY = padT + plotH;
  const areaPath = `${linePath} L ${spinePts[spinePts.length - 1].x.toFixed(1)} ${baseY} L ${spinePts[0].x.toFixed(1)} ${baseY} Z`;

  // Dashed connecting highway curve (SR-267 for I-80; SR-89 Luther Pass <-> Kirkwood/Heavenly for US-50 & SR-88)
  const connLeg = state.routeLegStatus.find((l) => l.route === cfg.connectorRouteKey);
  const connStroke = connLeg?.level === 'closed' ? '#ef4444' : connLeg?.level === 'chains' || connLeg?.level === 'truck' ? '#f59e0b' : '#10b981';
  const connPts = (cfg.connectorCurve || []).map((p) => ({ x: xForMP(p.mp), y: yForElev(p.elev) }));
  const connLinePath = connPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const connDotsSvg = connPts
    .slice(1)
    .map((p, idx) => {
      const isEnd = idx === connPts.length - 2;
      return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isEnd ? 4.6 : 3.4}" fill="${connStroke}" stroke="${isEnd ? '#ffffff' : '#0b1117'}" stroke-width="${isEnd ? 1.8 : 1.4}" />`;
    })
    .join('');

  // Chain control band (active direction on primary highway)
  const chainRange = getActiveChainRange();
  let chainBandSvg = '';
  if (chainRange) {
    const x1 = xForMP(Math.max(minMP, chainRange.minMP));
    const x2 = xForMP(Math.min(cfg.mainMpMax, chainRange.maxMP));
    const leftX = Math.min(x1, x2);
    const widthX = Math.max(8, Math.abs(x2 - x1));
    chainBandSvg = `
      <rect x="${leftX.toFixed(1)}" y="${padT}" width="${widthX.toFixed(1)}" height="${plotH}" fill="url(#chainBandGrad)" rx="4" />
      <rect x="${leftX.toFixed(1)}" y="${baseY - 4}" width="${widthX.toFixed(1)}" height="4" fill="#f59e0b" rx="2" />
    `;
  }

  // Road closure bands + bold crimson clipped curve overlay + smart-positioned CLOSED pills (drawn on top)
  const sampleCurveYAtX = (targetX) => {
    for (let i = 1; i < spinePts.length; i++) {
      const a = spinePts[i - 1];
      const b = spinePts[i];
      if (targetX >= a.x && targetX <= b.x && b.x > a.x) {
        const t = (targetX - a.x) / (b.x - a.x);
        return a.y + t * (b.y - a.y);
      }
    }
    return spinePts[spinePts.length - 1].y;
  };
  const closureSpans = getMainClosureSpans();
  const closureClipRects = [];
  const closurePillItems = [];
  const closureBandsSvg = closureSpans
    .map((sp) => {
      const x1 = xForMP(Math.max(minMP, sp.minMP));
      const x2 = xForMP(Math.min(cfg.mainMpMax, sp.maxMP));
      const leftX = Math.min(x1, x2);
      const widthX = Math.max(18, Math.abs(x2 - x1));
      const midX = leftX + widthX / 2;
      closureClipRects.push(`<rect x="${leftX.toFixed(1)}" y="0" width="${widthX.toFixed(1)}" height="${H}" />`);
      const pillW = 46;
      const pillH = 15;
      const pillX = Math.max(padL + 2, Math.min(W - padR - pillW - 2, midX - pillW / 2));
      const curveY = sampleCurveYAtX(pillX + pillW / 2);
      // Place CLOSED pill below high mountain curves (zero line/dot overlap) and above low foothill curves
      const pillY = curveY < padT + plotH * 0.55 ? baseY - pillH - 10 : padT + 3;
      closurePillItems.push(`
        <rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pillW}" height="${pillH}" rx="4" fill="#dc2626" stroke="rgba(15,23,42,0.45)" stroke-width="1" />
        <text x="${(pillX + pillW / 2).toFixed(1)}" y="${(pillY + 10.5).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-family="JetBrains Mono, monospace" font-size="8.5" font-weight="700">CLOSED</text>
      `);
      return `
        <rect x="${leftX.toFixed(1)}" y="${padT}" width="${widthX.toFixed(1)}" height="${plotH}" fill="url(#closureBandGrad)" rx="4" />
        <rect x="${leftX.toFixed(1)}" y="${baseY - 6}" width="${widthX.toFixed(1)}" height="6" fill="#ef4444" rx="2" />
      `;
    })
    .join('');
  const closurePillsSvg = closurePillItems.join('');
  const closureClipDef = closureClipRects.length > 0
    ? `<clipPath id="elevClosureClip">${closureClipRects.join('')}</clipPath>`
    : '';
  const closureCurveOverlay = closureClipRects.length > 0
    ? `<path d="${linePath}" fill="none" stroke="#ef4444" stroke-width="3.8" stroke-linejoin="round" stroke-linecap="round" clip-path="url(#elevClosureClip)" />`
    : '';

  const gridSvg = (cfg.elevTicks || [2500, 5000, 7200])
    .map((ft) => {
      const y = yForElev(ft);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" class="elev-grid-line" />
        <text x="${padL - 7}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="elev-axis-label">${(ft / 1000).toFixed(1)}k</text>
      `;
    })
    .join('');

  // Priority-based bounding-box non-overlapping landmark labels (zero collisions on Pixel 9/10, iPhone, iPad, or Desktop)
  const labelPad = isNarrow ? 10 : 12;
  const placedBoxes = [];
  const rawLandmarks = (cfg.landmarks || []).map((lm) => {
    const rawX = xForMP(lm.mp);
    const x = Math.max(padL + 2, Math.min(W - padR - 2, rawX));
    const text = isNarrow ? (lm.shortLabel || lm.label) : lm.label;
    const anchor = x < padL + 36 ? 'start' : x > W - padR - 36 ? 'end' : 'middle';
    const estW = Math.max(24, text.length * 6.4);
    const left = anchor === 'start' ? x : anchor === 'end' ? x - estW : x - estW / 2;
    const right = left + estW;
    return { ...lm, x, text, anchor, left, right, priority: lm.priority || 2 };
  });
  const prioritized = [...rawLandmarks].sort((a, b) => a.priority - b.priority || a.x - b.x);
  const keptLandmarks = [];
  prioritized.forEach((lm) => {
    if (placedBoxes.every((b) => lm.right + labelPad <= b.left || lm.left >= b.right + labelPad)) {
      placedBoxes.push({ left: lm.left, right: lm.right });
      keptLandmarks.push(lm);
    }
  });
  keptLandmarks.sort((a, b) => a.x - b.x);

  const landmarksSvg = keptLandmarks
    .map((lm) => `<text x="${lm.x.toFixed(1)}" y="${H - 8}" text-anchor="${lm.anchor}" class="elev-place-label">${escapeHtml(lm.text)}</text>`)
    .join('');

  const camPinPts = [...cams]
    .map((c) => ({ cam: c, x: xForMP(c.corridorMP || c.milepost), y: yForElev(c.elevation) }))
    .sort((a, b) => a.x - b.x);

  const isLight = state.theme === 'light';
  const accentStroke = isLight ? '#0284c7' : '#38bdf8';

  const pinsSvg = camPinPts
    .map((pt, idx) => {
      const c = pt.cam;
      const prev = idx > 0 ? camPinPts[idx - 1] : null;
      const offsetX = prev && Math.abs(pt.x - prev.x) < 6 ? 5 : 0;
      const offsetY = prev && Math.abs(pt.x - prev.x) < 6 ? -5 : 0;
      const cx = pt.x + offsetX;
      const cy = pt.y + offsetY;
      const isClosed = Boolean(getClosureForCamera(c));
      const isSummit = c.elevation >= 6500;
      const isVisible = visibleIds.has(c.id);
      const fill = isClosed ? '#ef4444' : isSummit ? '#e0f2fe' : accentStroke;
      const stroke = isClosed ? '#ffffff' : isSummit ? '#0284c7' : (isLight ? '#ffffff' : '#0b1117');
      return `
        <g class="elev-pin-group" data-pin-cam="${c.id}" opacity="${isVisible ? '1' : '0.26'}" tabindex="0" role="button" aria-label="${escapeHtml(c.shortName)} at ${c.elevation} feet">
          <circle class="elev-pin-ring" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="12" />
          <circle class="elev-pin-dot" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isVisible && (isSummit || isClosed) ? 5.2 : isVisible ? 4.4 : 3.4}" fill="${fill}" stroke="${stroke}" stroke-width="${isVisible ? 2 : 1.3}" />
        </g>
      `;
    })
    .join('');

  svg.innerHTML = `
    <defs>
      <linearGradient id="elevFillGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${accentStroke}" stop-opacity="${isLight ? '0.24' : '0.34'}" />
        <stop offset="100%" stop-color="${accentStroke}" stop-opacity="0.02" />
      </linearGradient>
      <linearGradient id="chainBandGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.16" />
        <stop offset="100%" stop-color="#f59e0b" stop-opacity="0.03" />
      </linearGradient>
      <linearGradient id="closureBandGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#ef4444" stop-opacity="0.36" />
        <stop offset="100%" stop-color="#ef4444" stop-opacity="0.08" />
      </linearGradient>
      ${closureClipDef}
    </defs>
    ${gridSvg}
    ${chainBandSvg}
    ${closureBandsSvg}
    <path d="${areaPath}" fill="url(#elevFillGrad)" />
    <path d="${linePath}" fill="none" stroke="${accentStroke}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />
    ${closureCurveOverlay}
    ${connLinePath ? `<path d="${connLinePath}" fill="none" stroke="${connStroke}" stroke-width="2.2" stroke-dasharray="5 4" stroke-linejoin="round" stroke-linecap="round" />` : ''}
    ${connDotsSvg}
    ${landmarksSvg}
    ${pinsSvg}
    ${closurePillsSvg}
  `;

  svg.querySelectorAll('.elev-pin-group').forEach((g) => {
    const camId = g.getAttribute('data-pin-cam');
    const cam = state.cameras.find((c) => c.id === camId);
    if (!cam) return;

    const showTip = () => {
      const dot = g.querySelector('.elev-pin-dot');
      const cx = parseFloat(dot.getAttribute('cx'));
      const cy = parseFloat(dot.getAttribute('cy'));
      const closure = getClosureForCamera(cam);
      const chainCode = getChainStatusForCamera(cam);
      const tag = closure ? ' · ROAD CLOSURE' : chainCode ? ` · ${chainCode}` : '';
      dom.elevationTooltip.innerHTML = `
        <strong>${escapeHtml(cam.shortName)}</strong>
        <span>${cam.elevation.toLocaleString()} ft · ${escapeHtml(cam.route || cfg.primaryRoute)} MP ${cam.milepost.toFixed(1)}${tag}</span>
      `;
      dom.elevationTooltip.style.left = `${(cx / W) * 100}%`;
      dom.elevationTooltip.style.top = `${(cy / H) * 100}%`;
      dom.elevationTooltip.classList.remove('hidden');
    };
    const hideTip = () => dom.elevationTooltip.classList.add('hidden');

    g.addEventListener('mouseenter', showTip);
    g.addEventListener('focus', showTip);
    g.addEventListener('mouseleave', hideTip);
    g.addEventListener('blur', hideTip);
    g.addEventListener('click', () => focusCamera(cam.id));
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        focusCamera(cam.id);
      }
    });
  });
}

function focusCamera(camId) {
  if (state.view === 'map') {
    const cam = state.cameras.find((c) => c.id === camId);
    if (cam && state.map) {
      state.map.flyTo([cam.lat, cam.lon], 13, { duration: 0.7 });
      openModal(camId);
    }
    return;
  }

  const card = document.querySelector(`.cam-card[data-cam-id="${camId}"]`);
  if (!card) {
    openModal(camId);
    return;
  }
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.classList.remove('highlight-pulse');
  void card.offsetWidth;
  card.classList.add('highlight-pulse');
  setTimeout(() => card.classList.remove('highlight-pulse'), 1800);
}
