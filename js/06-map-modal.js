/* ==========================================================================
   View Switching & Interactive Leaflet Corridor Map (I-80, US-50, SR-88 + SR-89)
   ========================================================================== */
function updateViewMode() {
  const isMap = state.view === 'map';
  dom.cameraGrid.classList.toggle('hidden', isMap);
  dom.mapSection.classList.toggle('hidden', !isMap);

  if (isMap) {
    destroyAllCardStreams();
    initMapIfNeeded();
    setTimeout(() => {
      state.map?.invalidateSize();
      renderMapMarkers();
    }, 60);
  } else {
    dom.cameraGrid.classList.toggle('wall-mode', state.view === 'wall');
    if (state.playbackMode === 'live') {
      startAllVisibleCardStreams();
    }
  }
}

function initMapIfNeeded() {
  if (state.map || typeof window.L === 'undefined') return;
  state.map = window.L.map(dom.corridorMap, {
    center: [39.27, -120.43],
    zoom: 10,
    scrollWheelZoom: true
  });
  updateMapTiles();
  state.mapMarkersLayer = window.L.layerGroup().addTo(state.map);
}

function updateMapTiles() {
  if (!state.map || typeof window.L === 'undefined') return;
  if (state.mapTileLayer) {
    state.map.removeLayer(state.mapTileLayer);
    state.mapTileLayer = null;
  }
  if (state.mapOverlayLayer) {
    state.map.removeLayer(state.mapOverlayLayer);
    state.mapOverlayLayer = null;
  }

  if (state.mapStyle === 'satellite') {
    state.mapTileLayer = window.L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics · Caltrans D3 & D10',
        maxZoom: 18
      }
    ).addTo(state.map);

    // Hybrid highway & place labels overlaid cleanly on Satellite imagery
    state.mapOverlayLayer = window.L.layerGroup([
      window.L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 18, opacity: 0.9 }
      ),
      window.L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 18, opacity: 0.9 }
      )
    ]).addTo(state.map);
    return;
  }

  const isTopo = state.mapStyle === 'topo';
  const tileUrl = isTopo
    ? 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}'
    : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const attribution = isTopo
    ? 'USGS The National Map · Caltrans D3 & D10'
    : '&copy; OpenStreetMap contributors · Caltrans D3 & D10';
  state.mapTileLayer = window.L.tileLayer(tileUrl, {
    attribution,
    maxZoom: isTopo ? 16 : 18
  }).addTo(state.map);
}

function renderMapMarkers() {
  if (!state.map || !state.mapMarkersLayer) return;
  state.mapMarkersLayer.clearLayers();

  const cfg = getCorridorConfig();
  const isEB = state.order === 'eb';
  const cams = getVisibleCameras();
  const bounds = [];

  const colorForLeg = (leg) =>
    leg?.level === 'closed' ? '#dc2626' : leg?.level === 'chains' || leg?.level === 'truck' ? '#eab308' : '#16a34a';

  const addDestPin = (latlng, label, fillColor = '#38bdf8') => {
    bounds.push(latlng);
    window.L.circleMarker(latlng, {
      radius: 7,
      color: '#ffffff',
      fillColor,
      fillOpacity: 0.95,
      weight: 2
    })
      .bindTooltip(label, { direction: 'top' })
      .addTo(state.mapMarkersLayer);
  };

  if (state.corridor === 'i80') {
    const geoSorted = [...state.cameras].sort((a, b) => a.milepost - b.milepost);
    const i80Leg = state.routeLegStatus.find((l) => l.route === 'I-80');
    if (geoSorted.length > 1) {
      window.L.polyline(geoSorted.map((c) => [c.lat, c.lon]), {
        color: i80Leg?.level === 'closed' ? '#ef4444' : '#38bdf8',
        weight: i80Leg?.level === 'closed' ? 4.5 : 3,
        opacity: 0.65,
        dashArray: i80Leg?.level === 'closed' ? null : '6 6'
      }).addTo(state.mapMarkersLayer);
    }

    const leg267 = state.routeLegStatus.find((l) => l.route === 'SR-267');
    const leg28 = state.routeLegStatus.find((l) => l.route === 'SR-28');
    const leg89 = state.routeLegStatus.find((l) => l.route === 'SR-89');

    window.L.polyline(SR267_WAYPOINTS, {
      color: colorForLeg(leg267),
      weight: 3.5,
      opacity: 0.78,
      dashArray: leg267?.level === 'closed' ? null : '7 5'
    })
      .bindTooltip(`${leg267?.displayRoute || 'SR-267'} (${isEB ? 'Truckee → Kings Beach' : 'Kings Beach → Truckee'}): ${leg267?.badge || 'OPEN'}`)
      .addTo(state.mapMarkersLayer);

    const southLegClosed = leg89?.level === 'closed' || leg28?.level === 'closed';
    const southLegColor = southLegClosed ? '#ef4444' : colorForLeg(leg28?.level !== 'open' ? leg28 : leg89);
    window.L.polyline(SR89_SR28_WAYPOINTS, {
      color: southLegColor,
      weight: 3,
      opacity: 0.65,
      dashArray: southLegClosed ? null : '5 6'
    })
      .bindTooltip(isEB
        ? `SR-89 SB / SR-28 EB (Truckee → Tahoe City → Kings Beach): ${leg89?.badge || 'OPEN'} / ${leg28?.badge || 'OPEN'}`
        : `SR-28 WB / SR-89 NB (Kings Beach → Tahoe City → Truckee): ${leg28?.badge || 'OPEN'} / ${leg89?.badge || 'OPEN'}`)
      .addTo(state.mapMarkersLayer);

    addDestPin([39.2377, -120.0265], 'Kings Beach (SR-267 / SR-28 Junction)', leg267?.level === 'closed' && leg28?.level === 'closed' ? '#ef4444' : '#38bdf8');
  } else if (state.corridor === 'us50') {
    const leg50Closed = state.routeLegStatus.some((l) => l.route === 'US-50' && l.level === 'closed');
    const leg89 = state.routeLegStatus.find((l) => l.route === 'SR-89');
    const leg88 = state.routeLegStatus.find((l) => l.route === 'SR-88');

    US50_WAYPOINTS.forEach((pt) => bounds.push(pt));
    window.L.polyline(US50_WAYPOINTS, {
      color: leg50Closed ? '#ef4444' : '#38bdf8',
      weight: leg50Closed ? 4.5 : 3.5,
      opacity: 0.72,
      dashArray: leg50Closed ? null : '6 6'
    })
      .bindTooltip(`US-50 (${isEB ? 'Placerville → Heavenly' : 'Heavenly → Placerville'})`)
      .addTo(state.mapMarkersLayer);

    SR89_LUTHER_WAYPOINTS.forEach((pt) => bounds.push(pt));
    window.L.polyline(SR89_LUTHER_WAYPOINTS, {
      color: colorForLeg(leg89),
      weight: 3.8,
      opacity: 0.85,
      dashArray: leg89?.level === 'closed' ? null : '7 5'
    })
      .bindTooltip(`${leg89?.displayRoute || 'SR-89 Luther Pass'}: ${leg89?.badge || 'OPEN'}`)
      .addTo(state.mapMarkersLayer);

    SR88_CARSON_PASS_WAYPOINTS.forEach((pt) => bounds.push(pt));
    window.L.polyline(SR88_CARSON_PASS_WAYPOINTS, {
      color: colorForLeg(leg88),
      weight: 3.5,
      opacity: 0.8,
      dashArray: leg88?.level === 'closed' ? null : '6 5'
    })
      .bindTooltip(`${leg88?.displayRoute || 'SR-88 Carson Pass'}: ${leg88?.badge || 'OPEN'}`)
      .addTo(state.mapMarkersLayer);

    addDestPin([38.9486, -119.9572], 'Heavenly / Ski Run Blvd (US-50)', '#38bdf8');
    addDestPin([38.7765, -119.9365], 'Picketts Junction (SR-88 / SR-89)', colorForLeg(leg89));
    addDestPin([38.7029, -120.0725], 'Kirkwood (SR-88)', colorForLeg(leg88));
  } else if (state.corridor === 'sr88') {
    const leg88Closed = state.routeLegStatus.some((l) => l.route === 'SR-88' && l.level === 'closed');
    const leg89 = state.routeLegStatus.find((l) => l.route === 'SR-89');

    SR88_WAYPOINTS.forEach((pt) => bounds.push(pt));
    window.L.polyline(SR88_WAYPOINTS, {
      color: leg88Closed ? '#ef4444' : '#38bdf8',
      weight: leg88Closed ? 4.5 : 3.5,
      opacity: 0.78,
      dashArray: leg88Closed ? null : '6 6'
    })
      .bindTooltip(`SR-88 (${isEB ? 'Jackson → Kirkwood → Carson Pass' : 'Carson Pass → Kirkwood → Jackson'})`)
      .addTo(state.mapMarkersLayer);

    SR89_LUTHER_WAYPOINTS.forEach((pt) => bounds.push(pt));
    window.L.polyline(SR89_LUTHER_WAYPOINTS, {
      color: colorForLeg(leg89),
      weight: 3.8,
      opacity: 0.85,
      dashArray: leg89?.level === 'closed' ? null : '7 5'
    })
      .bindTooltip(`${leg89?.displayRoute || 'SR-89 Luther Pass'}: ${leg89?.badge || 'OPEN'}`)
      .addTo(state.mapMarkersLayer);

    // Meyers -> Heavenly US-50 link
    const meyersToHeavenly = [[38.8509, -120.0230], [38.9133, -120.0046], [38.9486, -119.9572]];
    meyersToHeavenly.forEach((pt) => bounds.push(pt));
    window.L.polyline(meyersToHeavenly, { color: '#38bdf8', weight: 2.6, opacity: 0.55, dashArray: '4 6' })
      .bindTooltip('US-50 (Meyers ↔ Heavenly / Ski Run)')
      .addTo(state.mapMarkersLayer);

    addDestPin([38.3488, -120.7741], 'Jackson (SR-88 / SR-49)', '#10b981');
    addDestPin([38.7029, -120.0725], 'Kirkwood (SR-88 · 7,800 ft)', leg88Closed ? '#ef4444' : '#38bdf8');
    addDestPin([38.7765, -119.9365], 'Picketts Junction (SR-88 / SR-89)', colorForLeg(leg89));
    addDestPin([38.9486, -119.9572], 'Heavenly / Ski Run Blvd (US-50)', '#38bdf8');
  }

  // Plot Chain Control & RC Closure checkpoints for active corridor + travel direction
  const ccBucket = state.chainControlsByCorridor[state.corridor] || { main: [], conn: [] };
  [...ccBucket.main, ...ccBucket.conn]
    .filter((cc) => matchesTravelDirection(cc.route, cc.direction) && (cc.passengerCode !== 'R-0' || (state.showTruckInfo && cc.truckCodes.length > 0)) && !Number.isNaN(cc.lat) && !Number.isNaN(cc.lon))
    .forEach((cc) => {
      window.L.circleMarker([cc.lat, cc.lon], {
        radius: cc.isClosed ? 8 : 5.5,
        color: cc.isClosed ? '#ffffff' : '#713f12',
        fillColor: cc.isClosed ? '#dc2626' : '#facc15',
        fillOpacity: 0.9,
        weight: 2
      })
        .bindTooltip(`${cc.route} ${cc.isClosed ? 'ROAD CLOSED' : cc.passengerCode}: ${cc.name} ${cc.direction}`, { direction: 'top' })
        .addTo(state.mapMarkersLayer);
    });

  // Plot Active Mainline LCS Closures for active corridor + direction
  (state.lcsByCorridor[state.corridor] || [])
    .filter((lcs) => matchesTravelDirection(lcs.route, lcs.direction) && !lcs.isShoulderOnly && !lcs.isFacilityOnly && !Number.isNaN(lcs.lat) && !Number.isNaN(lcs.lon))
    .forEach((lcs) => {
      window.L.circleMarker([lcs.lat, lcs.lon], {
        radius: 9,
        color: '#ffffff',
        fillColor: '#ef4444',
        fillOpacity: 0.95,
        weight: 2.5
      })
        .bindTooltip(`${lcs.route} ${lcs.typeOfClosure}: ${lcs.beginName} (${lcs.typeOfWork})`, { direction: 'top' })
        .addTo(state.mapMarkersLayer);
    });

  // Plot visible camera markers
  cams.forEach((cam) => {
    if (Number.isNaN(cam.lat) || Number.isNaN(cam.lon)) return;
    bounds.push([cam.lat, cam.lon]);

    const closure = getClosureForCamera(cam);
    const color = closure ? '#ef4444' : cam.elevation >= 6500 ? '#e0f2fe' : cam.elevation >= 5500 ? '#38bdf8' : '#10b981';
    const border = closure ? '#ffffff' : cam.elevation >= 6500 ? '#0284c7' : '#0b1117';

    const marker = window.L.circleMarker([cam.lat, cam.lon], {
      radius: cam.elevation >= 6500 || closure ? 9 : 7.5,
      fillColor: color,
      color: border,
      weight: 2.2,
      fillOpacity: 0.95
    }).addTo(state.mapMarkersLayer);

    const chainCode = getChainStatusForCamera(cam);
    const popupHtml = `
      <div class="map-popup">
        <img src="${escapeHtml(buildImgUrl(cam.currentImageURL))}" alt="${escapeHtml(cam.name)}" />
        <h4>${escapeHtml(cam.shortName)}</h4>
        <div class="mono">${cam.elevation.toLocaleString()} ft · ${escapeHtml(cam.route || cfg.primaryRoute)} MP ${cam.milepost.toFixed(1)} · ${cam.direction || cfg.primaryRoute}${closure ? ' · CLOSED' : chainCode ? ` · ${chainCode}` : ''}</div>
        <button type="button" class="map-popup-btn" data-map-inspect="${cam.id}">Inspect · Live Video &amp; 3-Hr Time-Lapse</button>
      </div>
    `;
    marker.bindPopup(popupHtml, { maxWidth: 270 });
    marker.on('popupopen', (e) => {
      const btn = e.popup.getElement()?.querySelector('[data-map-inspect]');
      if (btn) {
        btn.addEventListener('click', () => {
          openModal(cam.id, state.playbackMode === 'live' ? 'video' : 'snapshot');
        });
      }
    });
  });

  if (bounds.length > 1) {
    state.map.fitBounds(bounds, { padding: [34, 34], maxZoom: 12 });
  }
}

/* ==========================================================================
   Camera Inspector Modal (Live HLS Video / Snapshot / 3-Hr Time-Lapse)
   ========================================================================== */
function openModal(camId, initialMode = 'video') {
  const cam = state.cameras.find((c) => c.id === camId);
  if (!cam) return;

  state.modalCameraId = cam.id;
  dom.modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  populateModalDetails(cam);
  setModalMode(initialMode);
}

function resumePausedCardStream() {
  const pausedId = state.modalPausedCardCamId;
  state.modalPausedCardCamId = null;
  if (!pausedId || state.playbackMode !== 'live' || state.view === 'map') return;
  const btn = document.querySelector(`.cam-card[data-cam-id="${pausedId}"] [data-card-stream="${pausedId}"]`);
  if (btn && !state.activeCardStreams.has(pausedId)) {
    startCardStream(pausedId, btn, true);
  }
}

function closeModal() {
  stopModalMedia();
  state.modalCameraId = null;
  dom.modal.classList.add('hidden');
  document.body.style.overflow = '';
  resumePausedCardStream();
}

function stepModalCamera(delta) {
  const list = getVisibleCameras();
  if (list.length === 0) return;
  const idx = list.findIndex((c) => c.id === state.modalCameraId);
  const nextIdx = (idx + delta + list.length) % list.length;
  const nextCam = list[nextIdx];
  const currentMode = state.modalMode;
  state.modalCameraId = nextCam.id;
  populateModalDetails(nextCam);
  setModalMode(currentMode);
}

function populateModalDetails(cam) {
  const cfg = getCorridorConfig();
  const routeLabel = cam.route || cfg.primaryRoute;
  dom.modalTitle.textContent = cam.name;
  const dirLabel = cam.isConnector
    ? 'SR-89 Jct'
    : cam.direction === 'East' ? 'Eastbound' : cam.direction === 'West' ? 'Westbound' : routeLabel;
  dom.modalDirectionBadge.textContent = dirLabel;
  dom.modalDirectionBadge.className = `dir-badge ${cam.direction === 'East' ? 'dir-eb' : cam.direction === 'West' ? 'dir-wb' : 'dir-both'}`;

  const closure = getClosureForCamera(cam);
  const chainCode = getChainStatusForCamera(cam);
  if (closure) {
    dom.modalChainBadge.textContent = 'ROAD CLOSURE';
    dom.modalChainBadge.style.background = 'var(--danger-solid)';
    dom.modalChainBadge.style.color = '#ffffff';
    dom.modalChainBadge.style.boxShadow = 'none';
    dom.modalChainBadge.classList.remove('hidden');
  } else if (chainCode) {
    dom.modalChainBadge.textContent = `${chainCode} CHAINS`;
    dom.modalChainBadge.style.background = '';
    dom.modalChainBadge.style.color = '';
    dom.modalChainBadge.style.boxShadow = '';
    dom.modalChainBadge.classList.remove('hidden');
  } else {
    dom.modalChainBadge.classList.add('hidden');
  }

  dom.modalSubtitle.textContent = cam.inService ? 'Online · Live HLS available' : 'Camera currently offline';
  updateModalFavButton();

  const list = getVisibleCameras();
  const idx = list.findIndex((c) => c.id === cam.id);
  if (dom.modalStepCounter) {
    dom.modalStepCounter.textContent = idx >= 0 && list.length > 0 ? `${idx + 1} of ${list.length}` : `${list.length} cam`;
  }

  const videoTab = document.querySelector('[data-modal-mode="video"]');
  const tlTab = document.querySelector('[data-modal-mode="timelapse"]');
  videoTab.disabled = !cam.streamingVideoURL;
  videoTab.style.opacity = cam.streamingVideoURL ? '1' : '0.45';
  tlTab.disabled = cam.referenceImages.length === 0;
  tlTab.style.opacity = cam.referenceImages.length > 0 ? '1' : '0.45';

  // Balanced 4-tile grouped telemetry (2x2 mobile / 4-across desktop — zero orphan cell)
  dom.modalMetaGrid.innerHTML = `
    <div class="meta-cell">
      <span class="meta-cell-label">Elevation</span>
      <span class="meta-cell-val tabular">${cam.elevation.toLocaleString()} ft</span>
    </div>
    <div class="meta-cell">
      <span class="meta-cell-label">${escapeHtml(routeLabel)} Milepost</span>
      <span class="meta-cell-val tabular">MP ${cam.milepost.toFixed(2)}</span>
    </div>
    <div class="meta-cell">
      <span class="meta-cell-label">Area</span>
      <span class="meta-cell-val">${escapeHtml(cam.county)} · ${escapeHtml(cam.place)}</span>
    </div>
    <div class="meta-cell">
      <span class="meta-cell-label">Coordinates</span>
      <span class="meta-cell-val mono">${cam.lat.toFixed(4)}, ${cam.lon.toFixed(4)}</span>
    </div>
  `;

  dom.modalMapsLink.href = `https://www.google.com/maps?q=${cam.lat},${cam.lon}`;
  dom.modalRawImgLink.href = cam.currentImageURL;
}

function updateModalFavButton() {
  const isFav = state.favorites.has(state.modalCameraId);
  dom.modalFavBtn.style.color = isFav ? '#fbbf24' : '';
  dom.modalFavBtn.title = isFav ? 'Remove from saved cameras' : 'Save camera to favorites';
}

function stopModalMedia() {
  if (state.modalStreamHandle) {
    state.modalStreamHandle.cancel();
    state.modalStreamHandle = null;
  }
  if (state.modalHls) {
    state.modalHls.destroy();
    state.modalHls = null;
  }
  dom.modalVideoEl.pause();
  dom.modalVideoEl.removeAttribute('src');
  dom.modalVideoEl.load();
  stopTimelapseTimer();
  state.tlPlaying = false;
  dom.tlPlayBtn.textContent = '▶ Play';
}

function setModalMode(mode) {
  const cam = state.cameras.find((c) => c.id === state.modalCameraId);
  if (!cam) return;

  if (mode === 'video' && !cam.streamingVideoURL) mode = 'snapshot';
  if (mode === 'timelapse' && cam.referenceImages.length === 0) mode = 'snapshot';

  stopModalMedia();
  if (mode !== 'video') {
    resumePausedCardStream();
  }
  state.modalMode = mode;

  document.querySelectorAll('[data-modal-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.modalMode === mode);
  });

  dom.modalStageOverlay.classList.add('hidden');
  dom.modalStageOverlay.innerHTML = '';
  dom.timelapseControls.classList.toggle('hidden', mode !== 'timelapse');

  if (mode === 'snapshot') {
    dom.modalVideoEl.classList.add('hidden');
    dom.modalSnapshotImg.classList.remove('hidden');
    refreshModalSnapshot();
    dom.modalModeStatus.textContent = `Live snapshot · refreshes every ${state.refreshSeconds || 60}s`;
  } else if (mode === 'video') {
    // Pause duplicate inline grid stream for this camera so we don't open two concurrent Caltrans streams
    if (state.modalPausedCardCamId && state.modalPausedCardCamId !== cam.id) {
      resumePausedCardStream();
    }
    if (state.activeCardStreams.has(cam.id)) {
      stopCardStream(cam.id);
      state.modalPausedCardCamId = cam.id;
      const card = document.querySelector(`.cam-card[data-cam-id="${cam.id}"]`);
      if (card) {
        card.querySelector('.cam-video')?.classList.add('hidden');
        card.querySelector('.cam-img')?.classList.remove('hidden');
        card.querySelector(`[data-live-badge="${cam.id}"]`)?.classList.add('hidden');
        card.querySelector(`[data-connecting-badge="${cam.id}"]`)?.classList.add('hidden');
        const btn = card.querySelector(`[data-card-stream="${cam.id}"]`);
        if (btn) {
          btn.classList.remove('active-stream');
          btn.textContent = '▶ LIVE';
        }
      }
    }

    // Show crisp snapshot behind connecting overlay until the HLS video is actually ready
    refreshModalSnapshot();
    dom.modalSnapshotImg.classList.remove('hidden');
    dom.modalVideoEl.classList.add('hidden');
    dom.modalStageOverlay.textContent = 'Connecting to Caltrans live HLS video stream…';
    dom.modalStageOverlay.classList.remove('hidden');
    dom.modalModeStatus.textContent = 'Connecting to live HLS video from Caltrans…';

    const requestedCamId = cam.id;
    state.modalStreamHandle = attachHlsStream(dom.modalVideoEl, cam.streamingVideoURL, {
      compactBuffer: false,
      onReady: (hls) => {
        if (state.modalCameraId !== requestedCamId || state.modalMode !== 'video') {
          hls?.destroy();
          return;
        }
        state.modalHls = hls;
        dom.modalSnapshotImg.classList.add('hidden');
        dom.modalVideoEl.classList.remove('hidden');
        dom.modalStageOverlay.classList.add('hidden');
        dom.modalModeStatus.textContent = 'Streaming live HLS video from Caltrans';
      },
      onError: (msg) => {
        if (state.modalCameraId !== requestedCamId || state.modalMode !== 'video') return;
        dom.modalVideoEl.classList.add('hidden');
        dom.modalSnapshotImg.classList.remove('hidden');
        dom.modalModeStatus.textContent = 'Caltrans stream unavailable · snapshot shown';
        dom.modalStageOverlay.innerHTML = `
          <div>${escapeHtml(msg)}</div>
          <div class="stage-overlay-actions">
            <button type="button" class="btn-primary-sm" data-modal-retry-stream>↻ Retry Live Stream</button>
            <button type="button" class="icon-btn" data-modal-fallback-snap>View Snapshot</button>
          </div>
        `;
        dom.modalStageOverlay.classList.remove('hidden');
        dom.modalStageOverlay.querySelector('[data-modal-retry-stream]')?.addEventListener('click', () => {
          setModalMode('video');
        });
        dom.modalStageOverlay.querySelector('[data-modal-fallback-snap]')?.addEventListener('click', () => {
          setModalMode('snapshot');
        });
      }
    });
  } else if (mode === 'timelapse') {
    dom.modalVideoEl.classList.add('hidden');
    dom.modalSnapshotImg.classList.remove('hidden');
    const frames = getTimelapseFrames(cam);
    dom.tlSlider.max = String(frames.length - 1);
    state.tlIndex = 0;
    dom.tlSlider.value = '0';
    frames.forEach((f) => {
      const preload = new Image();
      preload.src = buildImgUrl(f.url);
    });
    renderTimelapseFrame();
    dom.modalModeStatus.textContent = `${frames.length} frames · past 3 hours (15-min intervals)`;
    toggleTimelapsePlay();
  }
}

function refreshModalSnapshot() {
  const cam = state.cameras.find((c) => c.id === state.modalCameraId);
  if (!cam) return;
  dom.modalSnapshotImg.src = buildImgUrl(cam.currentImageURL);
}

function getTimelapseFrames(cam) {
  return [...cam.referenceImages, { url: cam.currentImageURL, minutesAgo: 0 }];
}

function renderTimelapseFrame() {
  const cam = state.cameras.find((c) => c.id === state.modalCameraId);
  if (!cam) return;
  const frames = getTimelapseFrames(cam);
  const frame = frames[state.tlIndex] || frames[frames.length - 1];
  dom.modalSnapshotImg.src = buildImgUrl(frame.url);
  dom.tlSlider.value = String(state.tlIndex);

  if (frame.minutesAgo === 0) {
    dom.tlLabel.textContent = 'Now (Live)';
  } else if (frame.minutesAgo >= 60) {
    const hrs = Math.floor(frame.minutesAgo / 60);
    const mins = frame.minutesAgo % 60;
    dom.tlLabel.textContent = mins > 0 ? `-${hrs}h ${mins}m` : `-${hrs}h ago`;
  } else {
    dom.tlLabel.textContent = `-${frame.minutesAgo}m ago`;
  }
}

function toggleTimelapsePlay() {
  if (state.tlPlaying) {
    stopTimelapseTimer();
    state.tlPlaying = false;
    dom.tlPlayBtn.textContent = '▶ Play';
  } else {
    state.tlPlaying = true;
    dom.tlPlayBtn.textContent = '❚❚ Pause';
    startTimelapseTimer();
  }
}

function startTimelapseTimer() {
  stopTimelapseTimer();
  const intervalMs = Math.round(650 / state.tlSpeed);
  state.tlTimer = setInterval(() => {
    const cam = state.cameras.find((c) => c.id === state.modalCameraId);
    if (!cam) return;
    const frames = getTimelapseFrames(cam);
    state.tlIndex = (state.tlIndex + 1) % frames.length;
    renderTimelapseFrame();
  }, intervalMs);
}

function stopTimelapseTimer() {
  if (state.tlTimer) {
    clearInterval(state.tlTimer);
    state.tlTimer = null;
  }
}

/* ==========================================================================
   Auto-Refresh & CMS Phase Rotation Timers
   ========================================================================== */
function startTimers() {
  setInterval(() => {
    if (document.hidden || state.refreshSeconds <= 0) return;
    state.countdown -= 1;
    if (state.countdown <= 0) {
      state.countdown = state.refreshSeconds;
      refreshSnapshotsOnly();
    }
    updateCountdownUI();
  }, 1000);

  setInterval(() => {
    if (document.hidden) return;
    fetchAllFeeds(true);
  }, 60000);

  setInterval(() => {
    if (document.hidden) return;
    if (state.cmsSigns.some((s) => s.pages.length > 1)) {
      state.cmsPhaseIndex += 1;
      state.cmsSigns.forEach((sign) => {
        if (sign.pages.length < 2) return;
        const el = document.querySelector(`.cms-sign[data-cms-id="${sign.id}"] .cms-led-display`);
        if (!el) return;
        const rawPage = sign.pages[state.cmsPhaseIndex % sign.pages.length];
        const page = state.showTruckInfo
          ? rawPage
          : rawPage.filter((line) => !/trucks?\s*(maximum|max|screen|turn)/i.test(line));
        const displayLines = page.length > 0 ? page : rawPage;
        el.innerHTML = displayLines.map((line) => `<div>${escapeHtml(line)}</div>`).join('');
      });
    }
  }, 3500);
}

function updateCountdownUI() {
  dom.refreshCountdown.textContent = state.refreshSeconds > 0 ? `${state.countdown}s` : 'Off';
}

function triggerManualRefresh() {
  state.countdown = state.refreshSeconds;
  updateCountdownUI();
  fetchAllFeeds(true);
  refreshSnapshotsOnly();
}

function refreshSnapshotsOnly() {
  state.cacheBust = Date.now();
  const timeShort = new Date(state.cacheBust).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  document.querySelectorAll('.cam-card').forEach((card) => {
    const camId = card.getAttribute('data-cam-id');
    if (state.activeCardStreams.has(camId)) return;
    const cam = state.cameras.find((c) => c.id === camId);
    if (!cam) return;
    const img = card.querySelector('.cam-img');
    const updatedTag = card.querySelector(`[data-status-tag="${camId}"]`);
    const nextUrl = buildImgUrl(cam.currentImageURL);

    const preloader = new Image();
    preloader.onload = () => {
      img.src = nextUrl;
      if (updatedTag && cam.inService) updatedTag.textContent = `Updated ${timeShort}`;
    };
    preloader.src = nextUrl;
  });

  if (state.modalCameraId && state.modalMode === 'snapshot') {
    refreshModalSnapshot();
  }
}

/* ==========================================================================
   Utilities
   ========================================================================== */
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function bindModalTouchGestures() {
  // Swipe left/right on media stage to step cameras along the corridor
  if (dom.modalStage) {
    let sx = 0;
    let sy = 0;
    dom.modalStage.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
    }, { passive: true });
    dom.modalStage.addEventListener('touchend', (e) => {
      if (!e.changedTouches.length) return;
      const dx = e.changedTouches[0].clientX - sx;
      const dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        stepModalCamera(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
  }

  // Swipe down on grab handle or header to dismiss mobile bottom sheet
  const sheetHeader = dom.cameraModalDialog?.querySelector('.modal-header');
  [dom.cameraSheetHandle, sheetHeader].filter(Boolean).forEach((el) => {
    let startY = 0;
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) startY = e.touches[0].clientY;
    }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (!e.changedTouches.length) return;
      if (e.changedTouches[0].clientY - startY > 65) closeModal();
    }, { passive: true });
  });
}

document.addEventListener('DOMContentLoaded', () => {
  init();
  bindModalTouchGestures();
});
