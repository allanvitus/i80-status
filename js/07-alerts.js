/* ==========================================================================
   Per-Route Native Web Push Alerts (I-80, US-50, SR-88)
   Zero extra apps · Independent per device (your phone vs spouse's phone)
   Backed by Service Worker (/sw.js) + /api/alerts + Cloudflare KV + 5-min Cron
   ========================================================================== */

const ALERT_PREFS_KEY = 'tahoeroads_push_prefs_v2';
const ALERT_SUB_ID_KEY = 'tahoeroads_push_sub_id';

const ALERT_ROUTE_META = {
  i80: { label: 'I-80', full: 'I-80 · Donner Pass & Kings Beach' },
  us50: { label: 'US-50', full: 'US-50 · Echo Summit, Heavenly & SR-89' },
  sr88: { label: 'SR-88', full: 'SR-88 · Carson Pass, Kirkwood & SR-89' },
};

const alertState = {
  vapidPublicKey: '',
  swRegistration: null,
  subscription: null,
  subId: '',
  saving: false,
  isIOS: false,
  isIOSChrome: false,
  isStandalone: false,
  pushSupported: false,
  routes: {
    i80: { enabled: false, dir: 'eb' },
    us50: { enabled: false, dir: 'eb' },
    sr88: { enabled: false, dir: 'eb' },
  },
  toastTimer: null,
};

function detectPlatform() {
  const ua = navigator.userAgent || '';
  alertState.isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  alertState.isIOSChrome = alertState.isIOS && /CriOS/i.test(ua);
  alertState.isStandalone = Boolean(
    window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
  );
  alertState.pushSupported = Boolean(
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    window.isSecureContext
  );
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function loadLocalAlertPrefs() {
  alertState.subId = localStorage.getItem(ALERT_SUB_ID_KEY) || '';
  try {
    const cached = JSON.parse(localStorage.getItem(ALERT_PREFS_KEY) || 'null');
    if (cached && typeof cached === 'object') {
      ['i80', 'us50', 'sr88'].forEach((id) => {
        if (cached[id]) {
          alertState.routes[id] = {
            enabled: Boolean(cached[id].enabled),
            dir: ['eb', 'wb', 'both'].includes(cached[id].dir) ? cached[id].dir : 'eb',
          };
        }
      });
    }
  } catch {
    // ignore malformed storage
  }
}

function saveLocalAlertPrefs() {
  localStorage.setItem(ALERT_PREFS_KEY, JSON.stringify(alertState.routes));
  if (alertState.subId) localStorage.setItem(ALERT_SUB_ID_KEY, alertState.subId);
}

function dirShortLabel(dir) {
  if (dir === 'eb') return 'EB';
  if (dir === 'wb') return 'WB';
  return 'Both';
}

function dirFullLabel(dir) {
  if (dir === 'eb') return 'Eastbound';
  if (dir === 'wb') return 'Westbound';
  return 'Both Ways';
}

function showAlertToast(message, tone = 'info') {
  const el = document.getElementById('alertToast');
  if (!el) return;
  el.textContent = message;
  el.className = `alert-toast toast-${tone}`;
  clearTimeout(alertState.toastTimer);
  alertState.toastTimer = setTimeout(() => {
    el.classList.add('hidden');
  }, 3600);
}

function needsIOSHomeScreen() {
  return alertState.isIOS && !alertState.isStandalone;
}

function renderAlertButtonsUI() {
  let enabledCount = 0;

  ['i80', 'us50', 'sr88'].forEach((id) => {
    const pref = alertState.routes[id] || { enabled: false, dir: 'eb' };
    if (pref.enabled) enabledCount++;

    // 1. Silent active-alert dot on top Corridor Segmented Pill
    const segDot = document.getElementById(`corridorAlertDot_${id}`);
    if (segDot) {
      segDot.classList.toggle('hidden', !pref.enabled);
      segDot.title = pref.enabled ? `${ALERT_ROUTE_META[id].label} alerts ON (${dirFullLabel(pref.dir)})` : '';
    }

    // 2. Modal per-route toggle & direction pills
    const switchBtn = document.querySelector(`[data-modal-alert-toggle="${id}"]`);
    if (switchBtn) {
      switchBtn.classList.toggle('is-on', pref.enabled);
      switchBtn.setAttribute('aria-pressed', String(pref.enabled));
      const textEl = switchBtn.querySelector('.alert-switch-text');
      if (textEl) textEl.textContent = pref.enabled ? 'ON' : 'OFF';
    }
    const rowEl = document.querySelector(`[data-modal-alert-row="${id}"]`);
    if (rowEl) rowEl.classList.toggle('is-enabled', pref.enabled);

    document.querySelectorAll(`[data-alert-dir-route="${id}"]`).forEach((dirBtn) => {
      const isSelected = dirBtn.dataset.alertDir === pref.dir;
      dirBtn.classList.toggle('active', isSelected);
      dirBtn.setAttribute('aria-pressed', String(isSelected));
    });
  });

  // 3. Header Bell Button & Mobile Bottom Dock Alerts badge
  const headerBtn = document.getElementById('alertsModalBtn');
  const headerBadge = document.getElementById('alertsActiveBadge');
  if (headerBtn) headerBtn.classList.toggle('has-active-alerts', enabledCount > 0);
  if (headerBadge) {
    headerBadge.textContent = String(enabledCount);
    headerBadge.classList.toggle('hidden', enabledCount === 0);
  }
  const dockBadge = document.getElementById('dockAlertBadge');
  if (dockBadge) {
    dockBadge.textContent = String(enabledCount);
    dockBadge.classList.toggle('hidden', enabledCount === 0);
  }

  // 4. Platform guidance banners inside modal
  const iosBanner = document.getElementById('pushIosBanner');
  const iosChromeNote = document.getElementById('pushIosChromeNote');
  const deniedBanner = document.getElementById('pushDeniedBanner');
  const statusEl = document.getElementById('alertsSaveStatus');
  const testBtn = document.getElementById('pushTestBtn');

  if (iosBanner) iosBanner.classList.toggle('hidden', !needsIOSHomeScreen());
  if (iosChromeNote) iosChromeNote.classList.toggle('hidden', !alertState.isIOSChrome);

  const isDenied = typeof Notification !== 'undefined' && Notification.permission === 'denied';
  if (deniedBanner) deniedBanner.classList.toggle('hidden', !isDenied);

  if (statusEl && !alertState.saving) {
    if (needsIOSHomeScreen()) {
      statusEl.textContent = 'iPhone/iPad: Add TahoeRoads to Home Screen in Safari to enable push';
    } else if (isDenied) {
      statusEl.textContent = 'Notifications blocked in browser settings';
    } else if (alertState.subscription) {
      statusEl.textContent = enabledCount > 0
        ? `Push active on this device · ${enabledCount} route${enabledCount === 1 ? '' : 's'} watched every 5 min`
        : 'Push ready on this device · Toggle any route ON below';
    } else {
      statusEl.textContent = 'Tap any route ON to enable lock-screen push alerts on this device';
    }
  }

  if (testBtn) {
    testBtn.disabled = needsIOSHomeScreen() || isDenied;
  }
}

async function ensureServiceWorkerAndVapid() {
  if (!alertState.vapidPublicKey) {
    const query = alertState.subId ? `?id=${encodeURIComponent(alertState.subId)}` : '';
    const res = await fetch(`/api/alerts${query}`, { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      alertState.vapidPublicKey = data.vapidPublicKey || '';
      if (data.exists && data.routes) {
        alertState.routes = data.routes;
        saveLocalAlertPrefs();
      }
    }
  }

  if (alertState.pushSupported && !alertState.swRegistration) {
    alertState.swRegistration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    alertState.subscription = await alertState.swRegistration.pushManager.getSubscription();
  }
}

async function ensurePushSubscription(forceRecreate = false) {
  if (needsIOSHomeScreen()) {
    openAlertsModal();
    showAlertToast('On iPhone/iPad, tap Share → Add to Home Screen in Safari first.', 'warn');
    return null;
  }
  if (!alertState.pushSupported) {
    openAlertsModal();
    showAlertToast('This browser does not support Web Push notifications.', 'warn');
    return null;
  }

  await ensureServiceWorkerAndVapid();
  if (!alertState.vapidPublicKey) {
    showAlertToast('Could not load push server key. Please refresh and try again.', 'warn');
    return null;
  }

  if (Notification.permission === 'denied') {
    openAlertsModal();
    renderAlertButtonsUI();
    showAlertToast('Notifications are blocked — allow them in your browser site settings.', 'warn');
    return null;
  }

  if (Notification.permission !== 'granted') {
    const perm = await Notification.requestPermission();
    renderAlertButtonsUI();
    if (perm !== 'granted') {
      showAlertToast('Notification permission was not granted.', 'warn');
      return null;
    }
  }

  const reg = alertState.swRegistration || (await navigator.serviceWorker.ready);
  let sub = await reg.pushManager.getSubscription();

  if (sub && forceRecreate) {
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }

  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(alertState.vapidPublicKey),
    });
  }

  alertState.subscription = sub;
  return sub;
}

async function syncRoutesToServer(action = 'save', extraPayload = {}) {
  if (!alertState.subscription) return { ok: false, error: 'Not subscribed yet.' };

  alertState.saving = true;
  const statusEl = document.getElementById('alertsSaveStatus');
  if (statusEl) statusEl.textContent = action === 'test' ? 'Sending test push…' : 'Saving…';

  try {
    const res = await fetch('/api/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        subscription: alertState.subscription.toJSON(),
        routes: alertState.routes,
        ...extraPayload,
      }),
    });
    const data = await res.json().catch(() => ({}));

    if (res.status === 410 && data.gone) {
      // Auto-recover expired browser push subscription once
      const freshSub = await ensurePushSubscription(true);
      if (freshSub) {
        return await syncRoutesToServer(action, extraPayload);
      }
    }

    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }

    if (data.id) alertState.subId = data.id;
    saveLocalAlertPrefs();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    alertState.saving = false;
    renderAlertButtonsUI();
  }
}

function getCurrentSummaryText() {
  const pillText = document.querySelector('#chainBannerPill .status-pill-text')?.textContent || '';
  const cfg = typeof getCorridorConfig === 'function' ? getCorridorConfig() : null;
  return cfg ? `${cfg.primaryRoute} ${state.order.toUpperCase()}: ${pillText}` : pillText;
}

function openAlertsModal() {
  const modal = document.getElementById('alertsModal');
  if (!modal) return;
  renderAlertButtonsUI();
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeAlertsModal() {
  const modal = document.getElementById('alertsModal');
  if (!modal) return;
  modal.classList.add('hidden');
  if (dom.modal && dom.modal.classList.contains('hidden')) {
    document.body.style.overflow = '';
  }
}

async function handleRouteBellClick(corridorId, fromModal = false) {
  const pref = alertState.routes[corridorId];
  if (!pref) return;

  const turningOn = !pref.enabled;

  if (turningOn) {
    const hadSubBefore = Boolean(alertState.subscription);
    const sub = await ensurePushSubscription();
    if (!sub) return;

    pref.enabled = true;
    if (!fromModal && pref.dir !== 'both') {
      pref.dir = state.order === 'wb' ? 'wb' : 'eb';
    }
    saveLocalAlertPrefs();
    renderAlertButtonsUI();

    // First-ever subscription on this device? Send an immediate welcome test push!
    const action = hadSubBefore ? 'save' : 'test';
    const result = await syncRoutesToServer(action, {
      corridor: corridorId,
      dir: pref.dir === 'wb' ? 'wb' : 'eb',
      summaryText: getCurrentSummaryText(),
    });

    if (result.ok) {
      showAlertToast(
        hadSubBefore
          ? `${ALERT_ROUTE_META[corridorId].label} ${dirFullLabel(pref.dir)} alerts ON`
          : `${ALERT_ROUTE_META[corridorId].label} alerts ON · Welcome notification sent!`,
        'on'
      );
    } else {
      pref.enabled = false;
      saveLocalAlertPrefs();
      renderAlertButtonsUI();
      showAlertToast(`Could not enable alerts: ${result.error}`, 'warn');
    }
  } else {
    pref.enabled = false;
    saveLocalAlertPrefs();
    renderAlertButtonsUI();

    if (alertState.subscription) {
      const result = await syncRoutesToServer('save');
      if (!result.ok) {
        showAlertToast(`Saved locally (${result.error})`, 'warn');
        return;
      }
    }
    showAlertToast(`${ALERT_ROUTE_META[corridorId].label} alerts OFF`, 'off');
  }
}

async function handleRouteDirChange(corridorId, newDir) {
  const pref = alertState.routes[corridorId];
  if (!pref || !['eb', 'wb', 'both'].includes(newDir)) return;

  const sub = await ensurePushSubscription();
  if (!sub) return;

  pref.dir = newDir;
  pref.enabled = true;
  saveLocalAlertPrefs();
  renderAlertButtonsUI();

  const result = await syncRoutesToServer('save');
  if (result.ok) {
    showAlertToast(`${ALERT_ROUTE_META[corridorId].label} alerts set to ${dirFullLabel(newDir)}`, 'on');
  } else {
    showAlertToast(`Could not update direction: ${result.error}`, 'warn');
  }
}

async function handleSendTestAlert() {
  const btn = document.getElementById('pushTestBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Sending…';
  }
  try {
    const sub = await ensurePushSubscription();
    if (!sub) return;
    const result = await syncRoutesToServer('test', {
      corridor: state.corridor,
      dir: state.order,
      summaryText: getCurrentSummaryText(),
    });
    if (result.ok) {
      showAlertToast('Test alert sent! Check your notifications.', 'on');
    } else {
      showAlertToast(`Test alert failed: ${result.error}`, 'warn');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Send Test Alert';
    }
    renderAlertButtonsUI();
  }
}

async function initAlerts() {
  detectPlatform();
  loadLocalAlertPrefs();
  renderAlertButtonsUI();

  // Header bell button & Mobile bottom dock Alerts tab
  document.getElementById('alertsModalBtn')?.addEventListener('click', openAlertsModal);
  document.getElementById('dockAlertsBtn')?.addEventListener('click', openAlertsModal);

  // Per-route bell buttons directly on the 3 Corridor Switcher cards
  document.querySelectorAll('[data-alert-route]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleRouteBellClick(btn.dataset.alertRoute, false);
    });
  });

  // Modal close triggers
  document.getElementById('alertsModalBackdrop')?.addEventListener('click', closeAlertsModal);
  document.getElementById('alertsModalCloseBtn')?.addEventListener('click', closeAlertsModal);

  // Modal per-route ON/OFF toggles & direction pills
  document.querySelectorAll('[data-modal-alert-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => handleRouteBellClick(btn.dataset.modalAlertToggle, true));
  });
  document.querySelectorAll('[data-alert-dir-route]').forEach((btn) => {
    btn.addEventListener('click', () => handleRouteDirChange(btn.dataset.alertDirRoute, btn.dataset.alertDir));
  });

  // Test Push button
  document.getElementById('pushTestBtn')?.addEventListener('click', handleSendTestAlert);

  // Close Alerts modal on Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const modal = document.getElementById('alertsModal');
      if (modal && !modal.classList.contains('hidden')) closeAlertsModal();
    }
  });

  // Background init of Service Worker + VAPID key + server state sync
  try {
    await ensureServiceWorkerAndVapid();
    if (!alertState.subscription) {
      // If browser has no active push subscription, ensure UI shows OFF so user isn't misled
      ['i80', 'us50', 'sr88'].forEach((id) => {
        alertState.routes[id].enabled = false;
      });
      saveLocalAlertPrefs();
    }
    renderAlertButtonsUI();
  } catch {
    // Non-fatal on local non-HTTPS dev servers
  }
}
