/* ==========================================================================
   Camera Availability Detection (Per-Refresh Caltrans Placeholder Filter)
   Detects Caltrans "Temporarily Unavailable" & "Down for Construction"
   white-background navy-text placeholder JPEGs directly via CORS canvas
   (0 Cloudflare quota, < 0.3ms/image, auto-restores cameras when back online)
   ========================================================================== */
let _camProbeCanvas = null;
let _camProbeCtx = null;

function isCameraAvailable(cam) {
  return Boolean(cam && cam.currentImageURL && !state.unavailableCamIds.has(cam.id));
}

function getAvailableCameras() {
  return state.cameras.filter(isCameraAvailable);
}

function isCaltransUnavailableImage(imgEl) {
  if (!imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) return true;
  try {
    const W = 80;
    const H = 64;
    if (!_camProbeCanvas) {
      _camProbeCanvas = document.createElement('canvas');
      _camProbeCanvas.width = W;
      _camProbeCanvas.height = H;
      _camProbeCtx = _camProbeCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!_camProbeCtx) return false;
    _camProbeCtx.clearRect(0, 0, W, H);
    _camProbeCtx.drawImage(imgEl, 0, 0, W, H);
    const data = _camProbeCtx.getImageData(0, 0, W, H).data;

    let borderTotal = 0;
    let borderWhite = 0;
    let centerTotal = 0;
    let centerWhite = 0;
    let navy = 0;
    let other = 0;

    // Ignore bottom Caltrans gray timestamp strip (y >= 55)
    for (let y = 2; y <= 54; y++) {
      for (let x = 2; x <= 77; x++) {
        const idx = (y * W + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const isWhite = r >= 240 && g >= 240 && b >= 240;
        const isBorder = y <= 13 || y >= 45 || x <= 8 || x >= 71;
        if (isBorder) {
          borderTotal++;
          if (isWhite) borderWhite++;
        } else if (y >= 16 && y <= 44 && x >= 10 && x <= 69) {
          centerTotal++;
          if (isWhite) {
            centerWhite++;
          } else {
            const isNavy = b >= 80 && r <= 75 && g <= 75 && (b - r) >= 45 && (b - g) >= 45;
            if (isNavy) {
              navy++;
            } else {
              const isBlueTint = b >= r + 12 && b >= g + 12;
              const isNearWhite = r >= 220 && g >= 220 && b >= 220;
              if (!isBlueTint && !isNearWhite) other++;
            }
          }
        }
      }
    }

    if (!borderTotal || !centerTotal) return false;
    const bw = borderWhite / borderTotal;
    const cw = centerWhite / centerTotal;
    const nv = navy / centerTotal;
    const ot = other / centerTotal;
    return bw >= 0.90 && nv >= 0.012 && cw >= 0.42 && ot <= 0.08;
  } catch {
    // Never falsely hide a camera if canvas read fails
    return false;
  }
}

function probeSingleCameraAvailability(cam, url, timeoutMs = 4500) {
  if (!cam || !url) return Promise.resolve({ cam, available: false, url: '' });
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (available) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ cam, available, url });
    };
    const timer = setTimeout(() => {
      // On timeout, preserve previous state if already known available; otherwise mark unavailable
      finish(!state.unavailableCamIds.has(cam.id));
    }, timeoutMs);
    img.crossOrigin = 'anonymous';
    img.onload = () => finish(!isCaltransUnavailableImage(img));
    img.onerror = () => finish(false);
    img.src = url;
  });
}

async function probeCorridorCameraAvailability(cams, options = {}) {
  const list = Array.isArray(cams) ? cams : [];
  if (list.length === 0) return false;

  const isRefresh = Boolean(options.isRefresh);
  const targetCorridor = options.corridorId || state.corridor;
  const isBackgroundCorridor = Boolean(options.backgroundCorridor);
  const seq = isBackgroundCorridor ? null : ++state.availabilityProbeSeq;
  const timeShort = new Date(state.cacheBust).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  const results = await Promise.all(
    list.map((cam) => probeSingleCameraAvailability(cam, buildImgUrl(cam.currentImageURL)))
  );

  // Ignore stale probe results if a newer active-corridor probe started
  if (!isBackgroundCorridor && seq !== state.availabilityProbeSeq) return false;

  let changed = false;
  results.forEach(({ cam, available, url }) => {
    const wasUnavailable = state.unavailableCamIds.has(cam.id);
    if (!available && !wasUnavailable) {
      state.unavailableCamIds.add(cam.id);
      changed = true;
    } else if (available && wasUnavailable) {
      state.unavailableCamIds.delete(cam.id);
      changed = true;
    }

    // On refresh cycles, seamlessly update already-visible non-streaming camera cards in-place
    if (isRefresh && available && !isBackgroundCorridor && targetCorridor === state.corridor && !state.activeCardStreams.has(cam.id)) {
      const card = dom.cameraGrid?.querySelector(`.cam-card[data-cam-id="${cam.id}"]`);
      if (card) {
        const imgEl = card.querySelector('.cam-img');
        const tagEl = card.querySelector(`[data-status-tag="${cam.id}"]`);
        if (imgEl && url) imgEl.src = url;
        if (tagEl) tagEl.textContent = `Updated ${timeShort}`;
      }
    }
  });

  // If availability changed on the currently viewed corridor, cleanly sync grid, counts, map & elevation pins
  if (changed && targetCorridor === state.corridor && isRefresh) {
    updateHeaderStats();
    renderElevationProfile();
    renderCameras();
    if (state.view === 'map') renderMapMarkers();
  }
  return changed;
}

function probeInactiveCorridorsInBackground() {
  Object.keys(state.camerasByCorridor).forEach((cid) => {
    if (cid === state.corridor) return;
    const cams = state.camerasByCorridor[cid];
    if (Array.isArray(cams) && cams.length > 0) {
      probeCorridorCameraAvailability(cams, { isRefresh: false, corridorId: cid, backgroundCorridor: true });
    }
  });
}

function handleCamImgLoad(imgEl, camId) {
  imgEl.parentElement?.classList.add('is-loaded');
  if (isCaltransUnavailableImage(imgEl) && !state.unavailableCamIds.has(camId)) {
    state.unavailableCamIds.add(camId);
    updateHeaderStats();
    renderElevationProfile();
    renderCameras();
    if (state.view === 'map') renderMapMarkers();
  }
}

function handleCamImgError(imgEl, camId) {
  imgEl.parentElement?.classList.add('is-loaded');
  if (!state.unavailableCamIds.has(camId)) {
    state.unavailableCamIds.add(camId);
    updateHeaderStats();
    renderElevationProfile();
    renderCameras();
    if (state.view === 'map') renderMapMarkers();
  }
}

/* ==========================================================================
   Camera Filtering, Sorting & Grid Rendering (Always-On Live Streams)
   ========================================================================== */
function getOrderedCameras() {
  const copy = getAvailableCameras();
  const mpOf = (c) => (c.corridorMP !== undefined ? c.corridorMP : c.milepost);
  return state.order === 'eb'
    ? copy.sort((a, b) => mpOf(a) - mpOf(b))
    : copy.sort((a, b) => mpOf(b) - mpOf(a));
}

function getVisibleCameras() {
  return getOrderedCameras().filter((cam) => {
    if (state.filter === 'summit' && cam.elevation < 6000) return false;
    if (state.filter === 'east' && cam.direction.toLowerCase() !== 'east') return false;
    if (state.filter === 'west' && cam.direction.toLowerCase() !== 'west') return false;
    if (state.filter === 'favorites' && !state.favorites.has(cam.id)) return false;

    if (state.search) {
      const hay = `${cam.name} ${cam.shortName} ${cam.place} ${cam.county} ${cam.route || ''} ${cam.milepost}`.toLowerCase();
      if (!hay.includes(state.search)) return false;
    }
    return true;
  });
}

function buildImgUrl(url) {
  if (!url) return '';
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}t=${state.cacheBust}`;
}

function updateCorridorCameraNotice() {
  if (state.corridor === 'sr88') {
    dom.feedNotice.textContent = 'Caltrans District 10 operates only 1 live traffic camera along SR-88 between Jackson and Kirkwood (Pine Grove). All 14+ mountain checkpoints (Dew Drop, Cook\'s Station, Peddler Hill, Silver Lake, Carson Spur & Kirkwood) are monitored live above.';
    dom.feedNotice.classList.remove('hidden');
  } else if (state.cameras.length > 0 && state.cameras !== FALLBACK_CAMERAS) {
    dom.feedNotice.classList.add('hidden');
  }
}

function renderCameras() {
  destroyAllCardStreams();
  updateCorridorCameraNotice();

  const cams = getVisibleCameras();
  const cfg = getCorridorConfig();
  dom.cameraGrid.classList.toggle('wall-mode', state.view === 'wall');

  if (cams.length === 0) {
    const hiddenCount = state.cameras.filter((c) => state.unavailableCamIds.has(c.id)).length;
    const allOffline = state.cameras.length > 0 && hiddenCount === state.cameras.length;
    dom.cameraGrid.innerHTML = allOffline
      ? `
        <div class="cam-empty-state">
          <strong>All corridor cameras are temporarily unavailable from Caltrans.</strong>
          <p class="small muted">Availability is rechecked automatically every refresh — cameras reappear as soon as Caltrans restores them.</p>
        </div>
      `
      : `
        <div class="cam-empty-state">
          <strong>No available cameras match your current filter.</strong>
          <p class="small muted">${hiddenCount > 0 ? `${hiddenCount} temporarily unavailable camera${hiddenCount === 1 ? ' is' : 's are'} hidden (rechecked every refresh). ` : ''}Try switching to "All" or clearing your search query.</p>
        </div>
      `;
    return;
  }

  const timeShort = new Date(state.cacheBust).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  dom.cameraGrid.innerHTML = cams
    .map((cam, idx) => {
      const stepIdx = idx + 1;
      const isFav = state.favorites.has(cam.id);
      const isSummit = cam.elevation >= 6500;
      const closure = getClosureForCamera(cam);
      const chainCode = getChainStatusForCamera(cam);
      const dirLabel = cam.isConnector
        ? 'SR-89 JCT'
        : cam.direction === 'East' ? 'EB' : cam.direction === 'West' ? 'WB' : (cam.route || cfg.primaryRoute);
      const dirClass = cam.direction === 'East' ? 'dir-eb' : cam.direction === 'West' ? 'dir-wb' : 'dir-both';
      const hasVideo = Boolean(cam.streamingVideoURL);
      const placeMatchesName = cam.place && cam.shortName && cam.shortName.toLowerCase().includes(cam.place.toLowerCase());
      const rightPlaceLabel = !placeMatchesName && cam.place ? cam.place : '';

      return `
        <article class="cam-card ${closure ? 'cam-closed' : ''}" data-cam-id="${cam.id}">
          <div class="cam-media-wrap" data-open-modal="${cam.id}">
            <img
              class="cam-img"
              crossorigin="anonymous"
              src="${escapeHtml(buildImgUrl(cam.currentImageURL))}"
              alt="${escapeHtml(cam.name)} traffic camera"
              loading="lazy"
              onload="handleCamImgLoad(this, '${escapeHtml(cam.id)}');"
              onerror="handleCamImgError(this, '${escapeHtml(cam.id)}');"
            />
            <video class="cam-video hidden" muted playsinline autoplay></video>

            <div class="cam-overlay-top">
              <div class="cam-badges-left">
                ${closure ? `<span class="hud-pill hud-closed" data-closure-badge="${cam.id}">CLOSED</span>` : ''}
                ${chainCode ? `<span class="hud-pill hud-chain">${escapeHtml(chainCode)}</span>` : ''}
                <span class="hud-pill hud-live-streaming hidden" data-live-badge="${cam.id}">
                  <span class="live-dot-inline"></span>LIVE
                </span>
                <span class="hud-pill hud-connecting hidden" data-connecting-badge="${cam.id}">CONNECTING…</span>
              </div>
              <div class="cam-badges-right">
                <button
                  type="button"
                  class="fav-btn ${isFav ? 'is-fav' : ''}"
                  data-fav-toggle="${cam.id}"
                  title="${isFav ? 'Remove from saved' : 'Save camera'}"
                  aria-label="Toggle favorite for ${escapeHtml(cam.shortName)}"
                >★</button>
              </div>
            </div>

            <div class="cam-overlay-bottom">
              <span class="cam-updated-tag" data-status-tag="${cam.id}">${cam.inService ? `Updated ${timeShort}` : 'Out of Service'}</span>
              <div class="cam-quick-actions">
                ${hasVideo ? `<button type="button" class="cam-action-pill" data-card-stream="${cam.id}" title="Toggle Live HLS Video">▶ LIVE</button>` : ''}
                ${cam.referenceImages.length > 0 ? `<button type="button" class="cam-action-pill" data-open-timelapse="${cam.id}" title="3-Hour Time-Lapse">⏱ 3H</button>` : ''}
              </div>
            </div>
          </div>

          <div class="cam-body">
            <div class="cam-title-row">
              <h3 class="cam-title" data-open-modal="${cam.id}">${escapeHtml(cam.shortName)}</h3>
              <span class="dir-badge ${dirClass}">${escapeHtml(dirLabel)}</span>
            </div>
            <div class="cam-meta-row">
              <div class="cam-meta-left">
                <span class="cam-elev-val ${isSummit ? 'is-summit' : ''}">${cam.elevation.toLocaleString()} ft</span>
                <span class="dot">·</span>
                <span>${escapeHtml(cam.route || cfg.primaryRoute)} MP ${cam.milepost.toFixed(1)}</span>
                <span class="dot">·</span>
                <span>${escapeHtml(cam.county)} Co.</span>
              </div>
              ${rightPlaceLabel ? `<span class="muted small">${escapeHtml(rightPlaceLabel)}</span>` : ''}
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  // Bind card-level actions
  dom.cameraGrid.querySelectorAll('[data-open-modal]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      const defaultMode = state.playbackMode === 'live' ? 'video' : 'snapshot';
      openModal(el.getAttribute('data-open-modal'), defaultMode);
    });
  });

  dom.cameraGrid.querySelectorAll('[data-open-timelapse]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openModal(btn.getAttribute('data-open-timelapse'), 'timelapse');
    });
  });

  dom.cameraGrid.querySelectorAll('[data-fav-toggle]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFavorite(btn.getAttribute('data-fav-toggle'));
    });
  });

  dom.cameraGrid.querySelectorAll('[data-card-stream]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleCardLiveStream(btn.getAttribute('data-card-stream'), btn);
    });
  });

  if (state.playbackMode === 'live' && state.view !== 'map') {
    startAllVisibleCardStreams();
  }
}

function updateCardClosureBadges() {
  document.querySelectorAll('.cam-card').forEach((card) => {
    const camId = card.getAttribute('data-cam-id');
    const cam = state.cameras.find((c) => c.id === camId);
    if (!cam) return;
    const isClosed = Boolean(getClosureForCamera(cam));
    card.classList.toggle('cam-closed', isClosed);
  });
}

function toggleFavorite(camId) {
  if (state.favorites.has(camId)) {
    state.favorites.delete(camId);
  } else {
    state.favorites.add(camId);
  }
  localStorage.setItem('i80_favs', JSON.stringify(Array.from(state.favorites)));
  dom.countFav.textContent = getAvailableCameras().filter((c) => state.favorites.has(c.id)).length;

  document.querySelectorAll(`[data-fav-toggle="${camId}"]`).forEach((btn) => {
    btn.classList.toggle('is-fav', state.favorites.has(camId));
  });
  if (state.filter === 'favorites') {
    renderCameras();
  }
}

/* ==========================================================================
   Always-On Inline Card Live HLS Video Playback
   (Viewport-aware on Mobile/Tablet via IntersectionObserver for battery/data)
   ========================================================================== */
function disconnectCardStreamObserver() {
  if (state.cardStreamObserver) {
    state.cardStreamObserver.disconnect();
    state.cardStreamObserver = null;
  }
}

function startAllVisibleCardStreams() {
  clearStreamStartTimers();
  disconnectCardStreamObserver();
  const cards = Array.from(document.querySelectorAll('.cam-card'));
  const isTouchViewport =
    typeof IntersectionObserver !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(max-width: 1024px)').matches;

  if (isTouchViewport) {
    state.cardStreamObserver = new IntersectionObserver(
      (entries) => {
        if (state.playbackMode !== 'live' || state.view === 'map') return;
        entries.forEach((entry) => {
          const card = entry.target;
          const camId = card.getAttribute('data-cam-id');
          const btn = card.querySelector(`[data-card-stream="${camId}"]`);
          if (!btn) return;
          if (entry.isIntersecting) {
            if (!state.activeCardStreams.has(camId)) {
              startCardStream(camId, btn, true);
            }
          } else if (state.activeCardStreams.has(camId)) {
            stopCardStream(camId);
            card.querySelector('.cam-video')?.classList.add('hidden');
            card.querySelector('.cam-video')?.classList.remove('cam-video-loading');
            card.querySelector('.cam-img')?.classList.remove('hidden');
            card.querySelector(`[data-live-badge="${camId}"]`)?.classList.add('hidden');
            card.querySelector(`[data-connecting-badge="${camId}"]`)?.classList.add('hidden');
            btn.classList.remove('active-stream', 'connecting-stream');
            btn.textContent = '▶ LIVE';
          }
        });
      },
      { rootMargin: '220px 0px' }
    );
    cards.forEach((card) => state.cardStreamObserver.observe(card));
    return;
  }

  cards.forEach((card, idx) => {
    const camId = card.getAttribute('data-cam-id');
    if (state.activeCardStreams.has(camId)) return;
    const btn = card.querySelector(`[data-card-stream="${camId}"]`);
    if (!btn) return;
    const timerId = setTimeout(() => {
      if (state.playbackMode !== 'live' || state.view === 'map') return;
      startCardStream(camId, btn, true);
    }, idx * 180);
    state.streamTimers.push(timerId);
  });
}

function clearStreamStartTimers() {
  state.streamTimers.forEach((t) => clearTimeout(t));
  state.streamTimers = [];
}

function syncAllCardButtonsToSnapshot() {
  document.querySelectorAll('.cam-card').forEach((card) => {
    const camId = card.getAttribute('data-cam-id');
    const img = card.querySelector('.cam-img');
    const video = card.querySelector('.cam-video');
    const liveBadge = card.querySelector(`[data-live-badge="${camId}"]`);
    const connBadge = card.querySelector(`[data-connecting-badge="${camId}"]`);
    const btn = card.querySelector(`[data-card-stream="${camId}"]`);
    video?.classList.add('hidden');
    video?.classList.remove('cam-video-loading');
    img?.classList.remove('hidden');
    liveBadge?.classList.add('hidden');
    connBadge?.classList.add('hidden');
    if (btn) {
      btn.classList.remove('active-stream', 'connecting-stream');
      btn.textContent = '▶ LIVE';
    }
  });
}

function toggleCardLiveStream(camId, btn) {
  const existing = state.activeCardStreams.get(camId);
  if (existing) {
    // Prevent accidental rapid double-tap from canceling a stream that just started connecting
    if (existing.connecting && Date.now() - (existing.startedAt || 0) < 900) {
      return;
    }
    stopCardStream(camId);
    const card = document.querySelector(`.cam-card[data-cam-id="${camId}"]`);
    if (card) {
      card.querySelector('.cam-video')?.classList.add('hidden');
      card.querySelector('.cam-video')?.classList.remove('cam-video-loading');
      card.querySelector('.cam-img')?.classList.remove('hidden');
      card.querySelector(`[data-live-badge="${camId}"]`)?.classList.add('hidden');
      card.querySelector(`[data-connecting-badge="${camId}"]`)?.classList.add('hidden');
      const statusTag = card.querySelector(`[data-status-tag="${camId}"]`);
      if (statusTag) {
        const timeShort = new Date(state.cacheBust).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        statusTag.textContent = `Updated ${timeShort}`;
      }
    }
    btn.classList.remove('active-stream', 'connecting-stream');
    btn.textContent = '▶ LIVE';
    return;
  }
  startCardStream(camId, btn, false);
}

function startCardStream(camId, btn, autoReconnect) {
  const card = document.querySelector(`.cam-card[data-cam-id="${camId}"]`);
  if (!card) return;
  const cam = state.cameras.find((c) => c.id === camId);
  if (!cam || !cam.streamingVideoURL) return;

  const img = card.querySelector('.cam-img');
  const video = card.querySelector('.cam-video');
  const liveBadge = card.querySelector(`[data-live-badge="${camId}"]`);
  const connBadge = card.querySelector(`[data-connecting-badge="${camId}"]`);
  const statusTag = card.querySelector(`[data-status-tag="${camId}"]`);

  // Keep <video> in layout (opacity: 0 behind snapshot) so mobile Chrome/Safari never reject play() on display:none
  video.muted = true;
  video.playsInline = true;
  video.classList.remove('hidden');
  video.classList.add('cam-video-loading');

  connBadge?.classList.remove('hidden');
  btn.classList.add('connecting-stream');
  btn.textContent = '… LIVE';

  const startedAt = Date.now();
  state.activeCardStreams.set(camId, { hls: null, cancel: null, video, connecting: true, startedAt });

  const revealVideo = () => {
    if (!state.activeCardStreams.has(camId)) return;
    card.querySelector('.cam-media-wrap')?.classList.add('is-loaded');
    video.classList.remove('cam-video-loading', 'hidden');
    img.classList.add('hidden');
    connBadge?.classList.add('hidden');
    liveBadge?.classList.remove('hidden');
    btn.classList.remove('connecting-stream');
    btn.classList.add('active-stream');
    btn.textContent = '■ Stop';
    if (statusTag) statusTag.textContent = 'Live HLS stream';
  };

  const streamHandle = attachHlsStream(video, cam.streamingVideoURL, {
    compactBuffer: true,
    onReady: (hlsInstance) => {
      if (!state.activeCardStreams.has(camId)) {
        hlsInstance?.destroy();
        return;
      }
      const existing = state.activeCardStreams.get(camId);
      state.activeCardStreams.set(camId, {
        hls: hlsInstance,
        cancel: existing?.cancel || streamHandle.cancel,
        video,
        connecting: false,
        startedAt
      });
      video.classList.remove('hidden');
      if (video.readyState >= 2) {
        revealVideo();
      } else {
        const fallbackTimer = setTimeout(revealVideo, 700);
        const onFrame = () => {
          clearTimeout(fallbackTimer);
          revealVideo();
        };
        video.addEventListener('playing', onFrame, { once: true });
        video.addEventListener('loadeddata', onFrame, { once: true });
      }
    },
    onError: () => {
      stopCardStream(camId);
      connBadge?.classList.add('hidden');
      liveBadge?.classList.add('hidden');
      video.classList.add('hidden');
      video.classList.remove('cam-video-loading');
      img.classList.remove('hidden');
      btn.classList.remove('active-stream', 'connecting-stream');
      btn.textContent = '▶ LIVE';
      if (statusTag) statusTag.textContent = 'Snapshot fallback (stream offline)';

      if (autoReconnect && state.playbackMode === 'live' && state.view !== 'map') {
        const prevRetry = state.retryTimers.get(camId);
        if (prevRetry) clearTimeout(prevRetry);
        const retryId = setTimeout(() => {
          state.retryTimers.delete(camId);
          if (state.playbackMode !== 'live' || state.view === 'map') return;
          const freshBtn = document.querySelector(`.cam-card[data-cam-id="${camId}"] [data-card-stream="${camId}"]`);
          if (freshBtn && !state.activeCardStreams.has(camId)) {
            startCardStream(camId, freshBtn, true);
          }
        }, 45000);
        state.retryTimers.set(camId, retryId);
      }
    }
  });
  const currentEntry = state.activeCardStreams.get(camId);
  if (currentEntry) {
    currentEntry.cancel = streamHandle.cancel;
  }
}

function stopCardStream(camId) {
  const retryId = state.retryTimers.get(camId);
  if (retryId) {
    clearTimeout(retryId);
    state.retryTimers.delete(camId);
  }
  const entry = state.activeCardStreams.get(camId);
  if (!entry) return;
  state.activeCardStreams.delete(camId);
  if (entry.cancel) entry.cancel();
  if (entry.hls) entry.hls.destroy();
  if (entry.video) {
    entry.video.pause();
    entry.video.removeAttribute('src');
    entry.video.load();
  }
}

function destroyAllCardStreams() {
  clearStreamStartTimers();
  disconnectCardStreamObserver();
  for (const timerId of state.retryTimers.values()) clearTimeout(timerId);
  state.retryTimers.clear();
  for (const camId of Array.from(state.activeCardStreams.keys())) {
    stopCardStream(camId);
  }
}

function extractChildChunklistUrl(playlistText, baseUrl) {
  const lines = String(playlistText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  const child = lines.find((l) => /\.m3u8(\?|$)/i.test(l));
  if (!child) return null;
  try {
    return new URL(child, baseUrl).toString();
  } catch {
    return null;
  }
}

function sleepWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(id);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function resolveLiveChunklistUrl(rawUrl, signal) {
  // Caltrans wzmedia.dot.ca.gov intermittently returns HTTP 403 (without CORS headers)
  // on initial playlist.m3u8 requests, while the resolved chunklist_w*.m3u8 & .ts segments
  // consistently succeed with Access-Control-Allow-Origin: *.
  // Retry directly from the browser first (0 Cloudflare bytes); fall back to the tiny
  // ~150-byte /api/hls?resolve=1 playlist-only handshake only if direct tries fail.
  if (!rawUrl || !/\.m3u8(\?|$)/i.test(rawUrl)) return rawUrl || '';

  const directDelays = [0, 150, 220, 320, 420, 520];
  for (let i = 0; i < directDelays.length; i++) {
    if (signal?.aborted) return '';
    if (directDelays[i] > 0) {
      try {
        await sleepWithAbort(directDelays[i], signal);
      } catch {
        return '';
      }
    }
    try {
      const res = await fetch(rawUrl, { cache: 'no-store', mode: 'cors', signal });
      if (res.ok) {
        const text = await res.text();
        if (text.includes('#EXTM3U')) {
          const child = extractChildChunklistUrl(text, rawUrl);
          return child || rawUrl;
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) return '';
    }
  }

  // Fallback: ask /api/hls?resolve=1 for ONLY the ~150-byte chunklist URL (never video segments)
  if (state.hasHlsProxy && !signal?.aborted) {
    try {
      const res = await fetch(`/api/hls?resolve=1&url=${encodeURIComponent(rawUrl)}`, {
        cache: 'no-store',
        signal
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.chunklistUrl) return data.chunklistUrl;
      }
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) return '';
    }
  }

  return rawUrl;
}

function attachHlsStream(videoEl, rawStreamUrl, { compactBuffer = false, onReady, onError }) {
  const baseUrl = resolveStreamUrl(rawStreamUrl);
  const abortCtrl = new AbortController();
  let cancelled = false;
  let activeHls = null;
  let readyFired = false;
  let networkRehandshakes = 0;

  const handle = {
    cancel() {
      cancelled = true;
      abortCtrl.abort();
      if (activeHls) {
        activeHls.destroy();
        activeHls = null;
      }
    }
  };

  (async () => {
    const resolvedUrl = await resolveLiveChunklistUrl(baseUrl, abortCtrl.signal);
    if (cancelled || !resolvedUrl) return;

    if (window.Hls && window.Hls.isSupported()) {
      const retryPolicy = {
        maxNumRetry: 6,
        retryDelayMs: 300,
        maxRetryDelayMs: 2500
      };
      const hls = new window.Hls({
        lowLatencyMode: true,
        maxBufferLength: compactBuffer ? 6 : 12,
        maxMaxBufferLength: compactBuffer ? 12 : 24,
        backBufferLength: 0,
        liveSyncDurationCount: 2,
        manifestLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 10000,
            maxLoadTimeMs: 15000,
            timeoutRetry: retryPolicy,
            errorRetry: retryPolicy
          }
        },
        playlistLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 10000,
            maxLoadTimeMs: 15000,
            timeoutRetry: retryPolicy,
            errorRetry: retryPolicy
          }
        },
        fragLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 10000,
            maxLoadTimeMs: 20000,
            timeoutRetry: retryPolicy,
            errorRetry: retryPolicy
          }
        }
      });
      activeHls = hls;
      hls.loadSource(resolvedUrl);
      hls.attachMedia(videoEl);
      const ensurePlay = () => {
        if (cancelled) return;
        videoEl.muted = true;
        videoEl.playsInline = true;
        const p = videoEl.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      };
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) {
          hls.destroy();
          return;
        }
        // Reveal video BEFORE calling play() so mobile Chrome/Safari never block playback on display:none
        if (!readyFired) {
          readyFired = true;
          onReady?.(hls);
        }
        ensurePlay();
        videoEl.addEventListener('canplay', () => {
          if (!cancelled && videoEl.paused) ensurePlay();
        }, { once: true });
      });
      hls.on(window.Hls.Events.ERROR, async (_evt, data) => {
        if (cancelled || !data.fatal) return;
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && networkRehandshakes < 1) {
          networkRehandshakes += 1;
          const freshUrl = await resolveLiveChunklistUrl(baseUrl, abortCtrl.signal);
          if (!cancelled && freshUrl && activeHls === hls) {
            hls.loadSource(freshUrl);
            hls.startLoad();
            return;
          }
        }
        if (activeHls === hls) activeHls = null;
        hls.destroy();
        if (!cancelled) {
          onError?.('Live stream temporarily unavailable for this camera.');
        }
      });
    } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      const ensureNativePlay = () => {
        if (cancelled) return;
        videoEl.muted = true;
        videoEl.playsInline = true;
        const p = videoEl.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      };
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.src = resolvedUrl;
      videoEl.addEventListener('loadedmetadata', () => {
        if (cancelled) return;
        if (!readyFired) {
          readyFired = true;
          onReady?.(null);
        }
        ensureNativePlay();
      }, { once: true });
      videoEl.addEventListener('canplay', () => {
        if (!cancelled && videoEl.paused) ensureNativePlay();
      }, { once: true });
      videoEl.addEventListener('error', () => {
        if (!cancelled) onError?.('Live stream temporarily unavailable for this camera.');
      }, { once: true });
    } else {
      onError?.('HLS video playback is not supported in this browser.');
    }
  })();

  return handle;
}
