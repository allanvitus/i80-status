/* ==========================================================================
   Camera Filtering, Sorting & Grid Rendering (Always-On Live Streams)
   ========================================================================== */
function getOrderedCameras() {
  const copy = [...state.cameras];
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
    dom.feedNotice.textContent = 'Caltrans District 10 operates 1 live traffic camera on SR-88 east of Jackson (Pine Grove), paired here with the connecting Meyers (SR-89 / US-50) camera. All 20+ SR-88 & SR-89 checkpoints (Dew Drop, Silver Lake, Carson Spur, Kirkwood, Carson Pass, Luther Pass) are monitored live above.';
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
    dom.cameraGrid.innerHTML = `
      <div class="cam-empty-state">
        <strong>No cameras match your current filter.</strong>
        <p class="small muted">Try switching to "All" or clearing your search query.</p>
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

      return `
        <article class="cam-card ${closure ? 'cam-closed' : ''}" data-cam-id="${cam.id}">
          <div class="cam-media-wrap" data-open-modal="${cam.id}">
            <img
              class="cam-img"
              src="${escapeHtml(buildImgUrl(cam.currentImageURL))}"
              alt="${escapeHtml(cam.name)} traffic camera"
              loading="lazy"
              onerror="this.alt='Snapshot temporarily unavailable'; this.style.opacity='0.35';"
            />
            <video class="cam-video hidden" muted playsinline autoplay></video>

            <div class="cam-overlay-top">
              <div class="cam-badges-left">
                <span class="hud-pill ${isSummit ? 'elev-summit' : ''}">${cam.elevation.toLocaleString()} FT</span>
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
                <span class="cam-step-num">#${String(stepIdx).padStart(2, '0')}</span>
                <span class="dot">·</span>
                <span class="mono">${escapeHtml(cam.route || cfg.primaryRoute)} MP ${cam.milepost.toFixed(1)}</span>
                <span class="dot">·</span>
                <span>${escapeHtml(cam.county)} Co.</span>
              </div>
              <span class="muted small">${escapeHtml(cam.place)}</span>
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
  dom.countFav.textContent = state.cameras.filter((c) => state.favorites.has(c.id)).length;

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
            card.querySelector('.cam-img')?.classList.remove('hidden');
            card.querySelector(`[data-live-badge="${camId}"]`)?.classList.add('hidden');
            card.querySelector(`[data-connecting-badge="${camId}"]`)?.classList.add('hidden');
            btn.classList.remove('active-stream');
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
    img?.classList.remove('hidden');
    liveBadge?.classList.add('hidden');
    connBadge?.classList.add('hidden');
    if (btn) {
      btn.classList.remove('active-stream');
      btn.textContent = '▶ LIVE';
    }
  });
}

function toggleCardLiveStream(camId, btn) {
  if (state.activeCardStreams.has(camId)) {
    stopCardStream(camId);
    const card = document.querySelector(`.cam-card[data-cam-id="${camId}"]`);
    if (card) {
      card.querySelector('.cam-video')?.classList.add('hidden');
      card.querySelector('.cam-img')?.classList.remove('hidden');
      card.querySelector(`[data-live-badge="${camId}"]`)?.classList.add('hidden');
      card.querySelector(`[data-connecting-badge="${camId}"]`)?.classList.add('hidden');
    }
    btn.classList.remove('active-stream');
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

  connBadge?.classList.remove('hidden');
  btn.textContent = '…';

  state.activeCardStreams.set(camId, { hls: null, video });

  attachHlsStream(video, cam.streamingVideoURL, {
    compactBuffer: true,
    onReady: (hlsInstance) => {
      if (!state.activeCardStreams.has(camId)) {
        hlsInstance?.destroy();
        return;
      }
      state.activeCardStreams.set(camId, { hls: hlsInstance, video });
      connBadge?.classList.add('hidden');
      img.classList.add('hidden');
      video.classList.remove('hidden');
      liveBadge?.classList.remove('hidden');
      btn.classList.add('active-stream');
      btn.textContent = '■ LIVE';
      if (statusTag) statusTag.textContent = 'Streaming live HLS';
    },
    onError: () => {
      stopCardStream(camId);
      connBadge?.classList.add('hidden');
      liveBadge?.classList.add('hidden');
      video.classList.add('hidden');
      img.classList.remove('hidden');
      btn.classList.remove('active-stream');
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
}

function stopCardStream(camId) {
  const retryId = state.retryTimers.get(camId);
  if (retryId) {
    clearTimeout(retryId);
    state.retryTimers.delete(camId);
  }
  const entry = state.activeCardStreams.get(camId);
  if (!entry) return;
  if (entry.hls) entry.hls.destroy();
  if (entry.video) {
    entry.video.pause();
    entry.video.removeAttribute('src');
    entry.video.load();
  }
  state.activeCardStreams.delete(camId);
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

function attachHlsStream(videoEl, rawStreamUrl, { compactBuffer = false, onReady, onError }) {
  const streamUrl = resolveStreamUrl(rawStreamUrl);
  let readyFired = false;

  if (window.Hls && window.Hls.isSupported()) {
    const hls = new window.Hls({
      lowLatencyMode: true,
      maxBufferLength: compactBuffer ? 6 : 12,
      maxMaxBufferLength: compactBuffer ? 12 : 24,
      backBufferLength: 0,
      liveSyncDurationCount: 2,
      manifestLoadingMaxRetry: 3,
      manifestLoadingRetryDelay: 900,
      levelLoadingMaxRetry: 3,
      fragLoadingMaxRetry: 4
    });
    hls.loadSource(streamUrl);
    hls.attachMedia(videoEl);
    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      videoEl.muted = true;
      videoEl.play().catch(() => {});
      if (!readyFired) {
        readyFired = true;
        onReady?.(hls);
      }
    });
    hls.on(window.Hls.Events.ERROR, (_evt, data) => {
      if (data.fatal) {
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        onError?.('Live stream temporarily unavailable for this camera.');
      }
    });
  } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
    videoEl.src = streamUrl;
    videoEl.addEventListener('loadedmetadata', () => {
      videoEl.muted = true;
      videoEl.play().catch(() => {});
      onReady?.(null);
    }, { once: true });
    videoEl.addEventListener('error', () => onError?.('Live stream unavailable.'), { once: true });
  } else {
    onError?.('HLS video playback is not supported in this browser.');
  }
}
