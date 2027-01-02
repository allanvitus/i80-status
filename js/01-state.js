/* ==========================================================================
   Application State, DOM Registry, Corridor/Direction Switching & Events
   (Static corridor definitions live in js/00-corridors.js)
   ========================================================================== */

const state = {
  corridor: 'i80',       // 'i80' | 'us50' | 'sr88'
  camerasByCorridor: { i80: [], us50: [], sr88: [] },
  cameras: [],
  chainControlsByCorridor: {
    i80: { main: [], conn: [] },
    us50: { main: [], conn: [] },
    sr88: { main: [], conn: [] }
  },
  lcsByCorridor: { i80: [], us50: [], sr88: [] },
  cmsByCorridor: { i80: [], us50: [], sr88: [] },
  rawRoadsData: null,
  liveUpdates: [],
  xApiConfigured: false,
  updatesTab: 'all',     // 'all' | 'chp' | 'caltrans'
  roadClosures: [],
  routeLegStatus: [],
  connectorLegStatus: [],
  cmsSigns: [],
  showTruckInfo: localStorage.getItem('i80_show_trucks') === 'true',
  closureBannerExpanded: false,
  updatesExpanded: false,
  activeConditionsTab: 'closures', // 'closures' | 'chains' | 'signs' (mobile/iPad drawer tabs)
  userPickedConditionsTab: false,
  order: 'eb',           // 'eb' | 'wb'
  filter: 'east',        // Auto-matches travel direction; 'all' only when user clicks All
  search: '',
  view: 'grid',          // 'grid' | 'wall' | 'map'
  pageMode: 'live',      // 'live' | 'forecast'
  avoidMode: localStorage.getItem('i80_avoid_mode') || 'closures',
  playbackMode: 'snapshot', // 'snapshot' (default lightweight 1-min) | 'live' (HLS streams)
  refreshSeconds: 60,
  countdown: 60,
  cacheBust: Date.now(),
  lastFeedSyncAt: 0,
  lastProxySyncAt: 0,
  favorites: new Set(JSON.parse(localStorage.getItem('i80_favs') || '[]')),
  theme: localStorage.getItem('i80_theme_v2') === 'dark' ? 'dark' : 'light',
  darkStyle: localStorage.getItem('i80_dark_style') || 'atmospheric',
  activeCardStreams: new Map(),
  unavailableCamIds: new Set(),
  availabilityProbeSeq: 0,
  streamTimers: [],
  retryTimers: new Map(),
  cardStreamObserver: null,
  cmsPhaseIndex: 0,
  // Modal state
  modalCameraId: null,
  modalMode: 'snapshot',
  modalHls: null,
  modalStreamHandle: null,
  modalPausedCardCamId: null,
  tlPlaying: false,
  tlSpeed: 1,
  tlIndex: 12,
  tlTimer: null,
  // Map state
  map: null,
  mapTileLayer: null,
  mapOverlayLayer: null,
  mapMarkersLayer: null,
  mapStyle: 'road',
  hasHlsProxy: false,
  buildId: null,
  pendingReload: false
};

// DOM References
const dom = {
  highwayShield: document.getElementById('highwayShield'),
  headerTitleText: document.getElementById('headerTitleText'),
  headerDirBadge: document.getElementById('headerDirBadge'),
  headerCorridorSubtitle: document.getElementById('headerCorridorSubtitle'),
  headerElevSummary: document.getElementById('headerElevSummary'),
  dirBtnRouteEB: document.getElementById('dirBtnRouteEB'),
  dirBtnRouteEBShort: document.getElementById('dirBtnRouteEBShort'),
  dirBtnTagEB: document.getElementById('dirBtnTagEB'),
  dirBtnRouteWB: document.getElementById('dirBtnRouteWB'),
  dirBtnRouteWBShort: document.getElementById('dirBtnRouteWBShort'),
  dirBtnTagWB: document.getElementById('dirBtnTagWB'),
  directionModeSummary: document.getElementById('directionModeSummary'),
  routeStripBreadcrumb: document.getElementById('routeStripBreadcrumb'),
  liveCameraCount: document.getElementById('liveCameraCount'),
  chainBannerPill: document.getElementById('chainBannerPill'),
  refreshNowBtn: document.getElementById('refreshNowBtn'),
  refreshCountdown: document.getElementById('refreshCountdown'),
  refreshIntervalSelect: document.getElementById('refreshIntervalSelect'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  themeToggleLabel: document.getElementById('themeToggleLabel'),
  themeIconSun: document.getElementById('themeIconSun'),
  themeIconMoon: document.getElementById('themeIconMoon'),
  optionsMenuBtn: document.getElementById('optionsMenuBtn'),
  optionsPopover: document.getElementById('optionsPopover'),
  darkStyleOptionRow: document.getElementById('darkStyleOptionRow'),
  heroVerdictTitle: document.getElementById('heroVerdictTitle'),
  heroVerdictSub: document.getElementById('heroVerdictSub'),
  heroGoWindowPill: document.getElementById('heroGoWindowPill'),
  liveNowPane: document.getElementById('liveNowPane'),
  stormGapPane: document.getElementById('stormGapPane'),
  truckActivePill: document.getElementById('truckActivePill'),
  searchExpandWrap: document.getElementById('searchExpandWrap'),
  searchToggleBtn: document.getElementById('searchToggleBtn'),
  closureAlertBanner: document.getElementById('closureAlertBanner'),
  routeLegCards: document.getElementById('routeLegCards'),
  connectorStatusBar: document.getElementById('connectorStatusBar'),
  truckToggleBtn: document.getElementById('truckToggleBtn'),
  truckToggleLabel: document.getElementById('truckToggleLabel'),
  elevationChartWrap: document.getElementById('elevationChartWrap'),
  elevationSvg: document.getElementById('elevationSvg'),
  elevationSubtitle: document.getElementById('elevationSubtitle'),
  elevationTooltip: document.getElementById('elevationTooltip'),
  legendChainItem: document.getElementById('legendChainItem'),
  legendClosureItem: document.getElementById('legendClosureItem'),
  conditionsDrawer: document.getElementById('conditionsDrawer'),
  conditionsDrawerToggle: document.getElementById('conditionsDrawerToggle'),
  conditionsDrawerBadge: document.getElementById('conditionsDrawerBadge'),
  conditionsSummaryText: document.getElementById('conditionsSummaryText'),
  conditionsCounts: document.getElementById('conditionsCounts'),
  conditionsTabs: document.getElementById('conditionsTabs'),
  tabCountClosures: document.getElementById('tabCountClosures'),
  tabCountChains: document.getElementById('tabCountChains'),
  tabCountSigns: document.getElementById('tabCountSigns'),
  closuresColTitle: document.getElementById('closuresColTitle'),
  chainsColTitle: document.getElementById('chainsColTitle'),
  cmsColTitle: document.getElementById('cmsColTitle'),
  roadClosuresList: document.getElementById('roadClosuresList'),
  chainControlList: document.getElementById('chainControlList'),
  cmsSignList: document.getElementById('cmsSignList'),
  updatesEyebrow: document.getElementById('updatesEyebrow'),
  updatesChpTabBtn: document.getElementById('updatesChpTabBtn'),
  updatesCaltransTabBtn: document.getElementById('updatesCaltransTabBtn'),
  updatesXLinks: document.getElementById('updatesXLinks'),
  liveUpdatesFeed: document.getElementById('liveUpdatesFeed'),
  updatesMoreRow: document.getElementById('updatesMoreRow'),
  updatesSyncMeta: document.getElementById('updatesSyncMeta'),
  updatesXNote: document.getElementById('updatesXNote'),
  cameraSearchInput: document.getElementById('cameraSearchInput'),
  countEast: document.getElementById('countEast'),
  countWest: document.getElementById('countWest'),
  countAll: document.getElementById('countAll'),
  countSummit: document.getElementById('countSummit'),
  countFav: document.getElementById('countFav'),
  feedNotice: document.getElementById('feedNotice'),
  cameraGrid: document.getElementById('cameraGrid'),
  mapSection: document.getElementById('mapSection'),
  corridorMap: document.getElementById('corridorMap'),
  mapGoogleLink: document.getElementById('mapGoogleLink'),
  lastSyncedLabel: document.getElementById('lastSyncedLabel'),
  footerRoadsLink: document.getElementById('footerRoadsLink'),
  // Modal
  modal: document.getElementById('cameraModal'),
  modalBackdrop: document.getElementById('modalBackdrop'),
  modalTitle: document.getElementById('modalTitle'),
  modalDirectionBadge: document.getElementById('modalDirectionBadge'),
  modalChainBadge: document.getElementById('modalChainBadge'),
  modalSubtitle: document.getElementById('modalSubtitle'),
  modalFavBtn: document.getElementById('modalFavBtn'),
  modalPrevBtn: document.getElementById('modalPrevBtn'),
  modalNextBtn: document.getElementById('modalNextBtn'),
  modalStepCounter: document.getElementById('modalStepCounter'),
  modalCloseBtn: document.getElementById('modalCloseBtn'),
  modalStage: document.getElementById('modalStage'),
  cameraSheetHandle: document.getElementById('cameraSheetHandle'),
  cameraModalDialog: document.getElementById('cameraModalDialog'),
  modalModeStatus: document.getElementById('modalModeStatus'),
  modalSnapshotImg: document.getElementById('modalSnapshotImg'),
  modalVideoEl: document.getElementById('modalVideoEl'),
  modalStageOverlay: document.getElementById('modalStageOverlay'),
  timelapseControls: document.getElementById('timelapseControls'),
  tlPlayBtn: document.getElementById('tlPlayBtn'),
  tlSpeedBtn: document.getElementById('tlSpeedBtn'),
  tlSlider: document.getElementById('tlSlider'),
  tlLabel: document.getElementById('tlLabel'),
  modalMetaGrid: document.getElementById('modalMetaGrid'),
  modalMapsLink: document.getElementById('modalMapsLink'),
  modalRawImgLink: document.getElementById('modalRawImgLink')
};

function getCorridorConfig(id = state.corridor) {
  return CORRIDORS[id] || CORRIDORS.i80;
}

/* ==========================================================================
   Initialization
   ========================================================================== */
async function init() {
  // Support deep links from ntfy alerts (?corridor=i80&dir=eb)
  const params = new URLSearchParams(window.location.search);
  const paramCorridor = (params.get('corridor') || '').toLowerCase();
  const paramDir = (params.get('dir') || '').toLowerCase();
  if (CORRIDORS[paramCorridor]) {
    state.corridor = paramCorridor;
  }
  if (paramDir === 'eb' || paramDir === 'wb') {
    state.order = paramDir;
    state.filter = paramDir === 'eb' ? 'east' : 'west';
  }

  applyTheme(state.theme);
  applyDarkStyle(state.darkStyle);
  updateTruckToggleUI();
  syncDirectionChrome();
  bindEvents();
  if (typeof initAlerts === 'function') initAlerts();
  setupElevationResizeObserver();
  state.hasHlsProxy = window.location.protocol !== 'file:';
  await fetchAllFeeds();
  if (typeof refreshStormGapForCorridor === 'function') refreshStormGapForCorridor(state.corridor);
  startTimers();
}

function setPageMode(mode) {
  const next = mode === 'forecast' ? 'forecast' : 'live';
  state.pageMode = next;
  document.querySelectorAll('[data-page-mode]').forEach((btn) => {
    const active = btn.dataset.pageMode === next;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  dom.liveNowPane?.classList.toggle('hidden', next !== 'live');
  dom.stormGapPane?.classList.toggle('hidden', next !== 'forecast');

  if (next === 'forecast') {
    if (typeof destroyAllCardStreams === 'function') {
      destroyAllCardStreams();
      syncAllCardButtonsToSnapshot();
    }
    if (typeof refreshStormGapForCorridor === 'function') {
      refreshStormGapForCorridor(state.corridor);
    }
  } else {
    if (typeof renderElevationProfile === 'function' && state.cameras.length > 0) {
      setTimeout(() => renderElevationProfile(), 40);
    }
    if (state.view === 'map') {
      setTimeout(() => state.map?.invalidateSize(), 40);
    } else if (state.playbackMode === 'live' && typeof startAllVisibleCardStreams === 'function') {
      startAllVisibleCardStreams();
    }
  }
}

function setupElevationResizeObserver() {
  if (typeof ResizeObserver === 'undefined' || !dom.elevationChartWrap) return;
  let resizeTimer = null;
  let lastWidth = dom.elevationChartWrap.clientWidth;
  const ro = new ResizeObserver((entries) => {
    const w = Math.round(entries[0]?.contentRect?.width || 0);
    if (!w || Math.abs(w - lastWidth) < 8) return;
    lastWidth = w;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (typeof renderElevationProfile === 'function') renderElevationProfile();
    }, 100);
  });
  ro.observe(dom.elevationChartWrap);
}

function setActiveConditionsTab(tabName, isUserAction = false) {
  state.activeConditionsTab = tabName;
  if (isUserAction) state.userPickedConditionsTab = true;
  document.querySelectorAll('[data-cond-tab]').forEach((btn) => {
    const active = btn.dataset.condTab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('[data-cond-col]').forEach((col) => {
    col.classList.toggle('tab-active', col.dataset.condCol === tabName);
  });
}

function syncDirectionChrome() {
  const cfg = getCorridorConfig();
  const isEB = state.order === 'eb';

  document.querySelectorAll('[data-corridor]').forEach((btn) => {
    const active = btn.dataset.corridor === state.corridor;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-corridor-card]').forEach((card) => {
    card.classList.toggle('active', card.dataset.corridorCard === state.corridor);
  });
  document.querySelectorAll('[data-order]').forEach((btn) => {
    const active = btn.dataset.order === state.order;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.filter === state.filter);
  });

  if (dom.highwayShield) {
    dom.highwayShield.innerHTML = CORRIDOR_SHIELDS[cfg.id] || CORRIDOR_SHIELDS.i80;
  }
  if (dom.headerTitleText) {
    dom.headerTitleText.innerHTML = isEB ? cfg.titleEB : cfg.titleWB;
  }
  if (dom.headerDirBadge) {
    dom.headerDirBadge.textContent = isEB ? cfg.badgeEB : cfg.badgeWB;
  }
  if (dom.headerCorridorSubtitle) {
    dom.headerCorridorSubtitle.textContent = cfg.subtitle;
  }
  if (dom.headerElevSummary) {
    dom.headerElevSummary.textContent = isEB ? cfg.elevSummaryEB : cfg.elevSummaryWB;
  }
  if (dom.dirBtnRouteEB) dom.dirBtnRouteEB.textContent = cfg.dirBtnEB.route;
  if (dom.dirBtnRouteEBShort) dom.dirBtnRouteEBShort.textContent = cfg.dirBtnEB.shortRoute || cfg.dirBtnEB.route;
  if (dom.dirBtnTagEB) dom.dirBtnTagEB.textContent = cfg.dirBtnEB.tag;
  if (dom.dirBtnRouteWB) dom.dirBtnRouteWB.textContent = cfg.dirBtnWB.route;
  if (dom.dirBtnRouteWBShort) dom.dirBtnRouteWBShort.textContent = cfg.dirBtnWB.shortRoute || cfg.dirBtnWB.route;
  if (dom.dirBtnTagWB) dom.dirBtnTagWB.textContent = cfg.dirBtnWB.tag;

  if (dom.routeStripBreadcrumb) {
    dom.routeStripBreadcrumb.textContent = isEB ? cfg.breadcrumbEB : cfg.breadcrumbWB;
  }
  if (dom.closuresColTitle) {
    dom.closuresColTitle.textContent = isEB ? cfg.closuresTitleEB : cfg.closuresTitleWB;
  }
  if (dom.chainsColTitle) {
    dom.chainsColTitle.textContent = isEB ? cfg.chainsTitleEB : cfg.chainsTitleWB;
  }
  if (dom.cmsColTitle) {
    dom.cmsColTitle.textContent = isEB ? cfg.cmsTitleEB : cfg.cmsTitleWB;
  }
  if (dom.updatesEyebrow) dom.updatesEyebrow.textContent = cfg.updatesEyebrow;
  if (dom.updatesChpTabBtn) dom.updatesChpTabBtn.textContent = cfg.chpTabLabel;
  if (dom.updatesCaltransTabBtn) dom.updatesCaltransTabBtn.textContent = cfg.caltransTabLabel;
  if (dom.updatesXLinks) {
    dom.updatesXLinks.innerHTML = cfg.xLinks
      .map((l) => `<a class="x-link-pill" href="${escapeHtml(l.href)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(l.title || '')}"><span>${escapeHtml(l.label)}</span></a>`)
      .join('');
  }
  if (dom.footerRoadsLink) {
    dom.footerRoadsLink.href = cfg.roadsLink.href;
    dom.footerRoadsLink.textContent = cfg.roadsLink.label;
  }
  if (dom.mapGoogleLink) {
    dom.mapGoogleLink.href = isEB ? cfg.googleMapsEB : cfg.googleMapsWB;
    dom.mapGoogleLink.title = `Open ${isEB ? cfg.tripArrowEB : cfg.tripArrowWB} in Google Maps with live traffic`;
  }
  updateDirectionSummary();
}

function updateDirectionSummary() {
  if (!dom.directionModeSummary) return;
  const isEB = state.order === 'eb';
  const visibleCount = typeof getVisibleCameras === 'function' ? getVisibleCameras().length : 0;
  const hiddenCams = state.cameras.filter((c) => state.unavailableCamIds.has(c.id));
  const dirLabel = isEB ? 'Eastbound' : 'Westbound';
  const filterLabels = {
    east: `${visibleCount} Eastbound`,
    west: `${visibleCount} Westbound`,
    all: `All ${visibleCount}`,
    summit: `${visibleCount} Summit`,
    favorites: `${visibleCount} Saved`
  };
  const baseText = `${filterLabels[state.filter] || `${dirLabel} · ${visibleCount}`} cam${visibleCount === 1 ? '' : 's'}`;
  if (hiddenCams.length > 0) {
    dom.directionModeSummary.textContent = `${baseText} · ${hiddenCams.length} unavailable hidden`;
    dom.directionModeSummary.title = `Temporarily unavailable (rechecked every refresh): ${hiddenCams.map((c) => c.shortName).join(', ')}`;
  } else {
    dom.directionModeSummary.textContent = baseText;
    dom.directionModeSummary.title = '';
  }
}

function syncActiveCorridorSlice() {
  state.cameras = state.camerasByCorridor[state.corridor] || [];
  state.cmsSigns = state.cmsByCorridor[state.corridor] || [];
}

function setCorridor(corridorId) {
  if (!CORRIDORS[corridorId]) return;
  state.corridor = corridorId;
  state.filter = corridorId === 'sr88' ? 'all' : (state.order === 'eb' ? 'east' : 'west');
  state.search = '';
  state.closureBannerExpanded = false;
  state.updatesExpanded = false;
  state.userPickedConditionsTab = false;
  if (dom.cameraSearchInput) dom.cameraSearchInput.value = '';

  syncActiveCorridorSlice();
  syncDirectionChrome();
  updateHeaderStats();
  computeClosuresAndRouteLegs(state.rawRoadsData);
  renderClosureBannerAndRouteStrip();
  renderChainControlsAndCms();
  renderLiveUpdates();
  renderElevationProfile();
  renderCameras();
  if (state.view === 'map') renderMapMarkers();
  updateDirectionSummary();
  if (typeof probeCorridorCameraAvailability === 'function') {
    probeCorridorCameraAvailability(state.cameras, { isRefresh: true, corridorId });
  }
  if (typeof refreshStormGapForCorridor === 'function') refreshStormGapForCorridor(corridorId);
}

function setTravelDirection(order) {
  state.order = order === 'wb' ? 'wb' : 'eb';
  state.filter = state.corridor === 'sr88' ? 'all' : (state.order === 'eb' ? 'east' : 'west');
  state.closureBannerExpanded = false;
  state.updatesExpanded = false;
  state.userPickedConditionsTab = false;
  syncDirectionChrome();
  computeClosuresAndRouteLegs(state.rawRoadsData);
  renderClosureBannerAndRouteStrip();
  renderChainControlsAndCms();
  renderLiveUpdates();
  renderElevationProfile();
  renderCameras();
  if (state.view === 'map') renderMapMarkers();
  updateDirectionSummary();
  if (typeof renderStormGapView === 'function') renderStormGapView();
}

function updateTruckToggleUI() {
  if (dom.truckToggleBtn) {
    dom.truckToggleBtn.classList.toggle('active', state.showTruckInfo);
    dom.truckToggleBtn.setAttribute('aria-pressed', String(state.showTruckInfo));
  }
  if (dom.truckToggleLabel) {
    dom.truckToggleLabel.textContent = state.showTruckInfo ? 'On' : 'Off';
  }
  if (dom.truckActivePill) {
    dom.truckActivePill.classList.toggle('hidden', !state.showTruckInfo);
  }
}

async function detectHlsProxy() {
  try {
    const res = await fetch('/api/health', { cache: 'no-store' });
    if (res.ok) {
      state.hasHlsProxy = true;
      const data = await res.json().catch(() => ({}));
      state.xApiConfigured = Boolean(data.xApiConfigured);
      if (data.buildId && data.buildId !== 'local' && !state.buildId) {
        state.buildId = data.buildId;
      }
      return;
    }
  } catch {
    // Fallback check for older /proxy/health path
  }
  try {
    const res = await fetch('/proxy/health', { method: 'HEAD', cache: 'no-store' });
    state.hasHlsProxy = res.ok;
  } catch {
    state.hasHlsProxy = false;
  }
}

function resolveStreamUrl(rawUrl) {
  // Stream directly from Caltrans wzmedia.dot.ca.gov (CORS Access-Control-Allow-Origin: *)
  // so 0 bytes of live video pass through Vercel Serverless Functions.
  return rawUrl || '';
}

function syncThemeColorMeta() {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  if (state.theme === 'light') {
    meta.setAttribute('content', '#f2f2f7');
  } else if (state.darkStyle === 'carbon') {
    meta.setAttribute('content', '#0b0d10');
  } else {
    meta.setAttribute('content', '#050507');
  }
}

function applyTheme(theme, persist = false) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', state.theme);
  if (persist) {
    try { localStorage.setItem('i80_theme_v2', state.theme); } catch {}
  }
  if (dom.themeIconSun) dom.themeIconSun.classList.toggle('hidden', state.theme === 'light');
  if (dom.themeIconMoon) dom.themeIconMoon.classList.toggle('hidden', state.theme === 'dark');
  if (dom.themeToggleLabel) dom.themeToggleLabel.textContent = state.theme === 'light' ? 'Daylight' : 'Dark';
  if (dom.darkStyleOptionRow) dom.darkStyleOptionRow.classList.toggle('hidden', state.theme === 'light');
  syncThemeColorMeta();
  if (state.map) {
    updateMapTiles();
  }
  if (typeof renderElevationProfile === 'function' && state.cameras.length > 0) {
    renderElevationProfile();
  }
}

function applyDarkStyle(style) {
  const valid = ['atmospheric', 'obsidian', 'carbon'].includes(style) ? style : 'atmospheric';
  state.darkStyle = valid;
  document.documentElement.setAttribute('data-dark-style', valid);
  try { localStorage.setItem('i80_dark_style', valid); } catch {}
  document.querySelectorAll('button[data-dark-style]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.darkStyle === valid);
  });
  syncThemeColorMeta();
}

function closeOptionsPopover() {
  if (!dom.optionsPopover || !dom.optionsMenuBtn) return;
  dom.optionsPopover.classList.add('hidden');
  dom.optionsMenuBtn.setAttribute('aria-expanded', 'false');
}

function openConditionsDrawer(preferredTab = null) {
  if (state.pageMode !== 'live') {
    setPageMode('live');
  }
  if (preferredTab) {
    setActiveConditionsTab(preferredTab, true);
  }
  if (dom.conditionsDrawer.classList.contains('collapsed')) {
    dom.conditionsDrawer.classList.remove('collapsed');
    dom.conditionsDrawerToggle.setAttribute('aria-expanded', 'true');
  }
  dom.conditionsDrawer.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function bindEvents() {
  dom.themeToggleBtn?.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark', true);
  });

  // Options Popover (Appearance, Dark Surface Style, Auto-Refresh, Commercial Trucks)
  dom.optionsMenuBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = dom.optionsPopover?.classList.toggle('hidden');
    dom.optionsMenuBtn.setAttribute('aria-expanded', String(!isHidden));
  });
  dom.optionsPopover?.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => closeOptionsPopover());
  document.querySelectorAll('button[data-dark-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.theme === 'light') applyTheme('dark', true);
      applyDarkStyle(btn.dataset.darkStyle);
    });
  });

  // Expandable Camera Search
  dom.searchToggleBtn?.addEventListener('click', () => {
    dom.searchExpandWrap?.classList.add('is-open');
    dom.searchToggleBtn.setAttribute('aria-expanded', 'true');
    setTimeout(() => dom.cameraSearchInput?.focus(), 30);
  });
  dom.cameraSearchInput?.addEventListener('blur', () => {
    if (!dom.cameraSearchInput.value.trim()) {
      dom.searchExpandWrap?.classList.remove('is-open');
      dom.searchToggleBtn?.setAttribute('aria-expanded', 'false');
    }
  });

  // Top Corridor Tabs (I-80 / US-50 / SR-88)
  document.querySelectorAll('[data-corridor]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setCorridor(btn.dataset.corridor);
    });
  });

  // Primary 2-Tab Mode Switcher (Live Cameras & Status | Go Window · 5-Day)
  document.querySelectorAll('[data-page-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setPageMode(btn.dataset.pageMode));
  });
  dom.heroGoWindowPill?.addEventListener('click', () => setPageMode('forecast'));

  // Passenger Cars Only vs Include Truck Info toggle
  dom.truckToggleBtn.addEventListener('click', () => {
    state.showTruckInfo = !state.showTruckInfo;
    localStorage.setItem('i80_show_trucks', String(state.showTruckInfo));
    updateTruckToggleUI();
    computeClosuresAndRouteLegs(state.rawRoadsData);
    renderClosureBannerAndRouteStrip();
    renderChainControlsAndCms();
    renderLiveUpdates();
    if (state.view === 'map') renderMapMarkers();
  });

  // Conditions Drawer mobile/iPad tabs
  document.querySelectorAll('[data-cond-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveConditionsTab(btn.dataset.condTab, true);
    });
  });

  // Live Updates source filter tabs
  document.querySelectorAll('[data-updates-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-updates-tab]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.updatesTab = btn.dataset.updatesTab;
      state.updatesExpanded = false;
      renderLiveUpdates();
    });
  });

  dom.refreshNowBtn.addEventListener('click', () => triggerManualRefresh());
  dom.refreshIntervalSelect.addEventListener('change', (e) => {
    state.refreshSeconds = Number(e.target.value);
    state.countdown = state.refreshSeconds;
    updateCountdownUI();
  });

  const toggleDrawer = () => {
    const isCollapsed = dom.conditionsDrawer.classList.toggle('collapsed');
    dom.conditionsDrawerToggle.setAttribute('aria-expanded', String(!isCollapsed));
  };
  dom.conditionsDrawerToggle.addEventListener('click', toggleDrawer);
  dom.conditionsDrawerToggle.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleDrawer();
    }
  });
  dom.chainBannerPill.addEventListener('click', () => openConditionsDrawer());

  // Top Travel Direction Switcher
  document.querySelectorAll('[data-order]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setTravelDirection(btn.dataset.order);
    });
  });

  // Camera Subset Filter Chips
  document.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-filter]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.filter = btn.dataset.filter;
      updateDirectionSummary();
      renderElevationProfile();
      renderCameras();
      if (state.view === 'map') renderMapMarkers();
    });
  });

  // Global Playback Mode toggle
  document.querySelectorAll('[data-playback]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-playback]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.playbackMode = btn.dataset.playback;
      if (state.playbackMode === 'live') {
        startAllVisibleCardStreams();
      } else {
        destroyAllCardStreams();
        syncAllCardButtonsToSnapshot();
      }
    });
  });

  dom.cameraSearchInput.addEventListener('input', (e) => {
    state.search = e.target.value.trim().toLowerCase();
    renderCameras();
    if (state.view === 'map') renderMapMarkers();
  });

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-view]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.view = btn.dataset.view;
      updateViewMode();
    });
  });

  document.querySelectorAll('[data-map-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-map-style]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.mapStyle = btn.dataset.mapStyle;
      dom.corridorMap.classList.toggle('map-style-road', state.mapStyle === 'road');
      dom.corridorMap.classList.toggle('map-style-topo', state.mapStyle === 'topo');
      dom.corridorMap.classList.toggle('map-style-satellite', state.mapStyle === 'satellite');
      updateMapTiles();
    });
  });

  // Modal events
  dom.modalBackdrop.addEventListener('click', closeModal);
  dom.modalCloseBtn.addEventListener('click', closeModal);
  dom.modalPrevBtn.addEventListener('click', () => stepModalCamera(-1));
  dom.modalNextBtn.addEventListener('click', () => stepModalCamera(1));
  dom.modalFavBtn.addEventListener('click', () => {
    if (!state.modalCameraId) return;
    toggleFavorite(state.modalCameraId);
    updateModalFavButton();
  });

  document.querySelectorAll('[data-modal-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setModalMode(btn.dataset.modalMode);
    });
  });

  dom.tlPlayBtn.addEventListener('click', toggleTimelapsePlay);
  dom.tlSpeedBtn.addEventListener('click', () => {
    state.tlSpeed = state.tlSpeed === 1 ? 2 : state.tlSpeed === 2 ? 0.5 : 1;
    dom.tlSpeedBtn.textContent = `${state.tlSpeed}x`;
    if (state.tlPlaying) {
      stopTimelapseTimer();
      startTimelapseTimer();
    }
  });
  dom.tlSlider.addEventListener('input', (e) => {
    state.tlIndex = Number(e.target.value);
    renderTimelapseFrame();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      destroyAllCardStreams();
      syncAllCardButtonsToSnapshot();
      if (state.modalCameraId && state.modalMode === 'video') {
        stopModalMedia();
      }
    } else {
      if (state.pendingReload) {
        window.location.reload();
        return;
      }
      if (Date.now() - (state.lastFeedSyncAt || 0) >= 45000) {
        fetchAllFeeds(true);
      }
      if (state.playbackMode === 'live' && state.view !== 'map') {
        startAllVisibleCardStreams();
      }
      if (state.modalCameraId && state.modalMode === 'video') {
        setModalMode('video');
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeOptionsPopover();
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (!dom.modal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeModal();
      else if (e.key === 'ArrowLeft') stepModalCamera(-1);
      else if (e.key === 'ArrowRight') stepModalCamera(1);
    } else if (e.key === 'r' || e.key === 'R') {
      triggerManualRefresh();
    }
  });
}
