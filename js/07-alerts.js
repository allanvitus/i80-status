/* ==========================================================================
   Per-Route ntfy Push Alerts (I-80, US-50, SR-88)
   Backed by Cloudflare Pages Function /api/alerts + Cloudflare KV + 5-min Cron
   ========================================================================== */

const ALERT_TOPIC_KEY = 'tahoeroads_ntfy_topic';
const ALERT_PREFS_KEY = 'tahoeroads_alert_prefs_v1';
const ALERT_PAIRED_KEY = 'tahoeroads_ntfy_paired';
const ALERT_TOPIC_RE = /^[a-zA-Z0-9_-]{8,64}$/;

const ALERT_ROUTE_META = {
  i80: { label: 'I-80', full: 'I-80 · Donner Pass & Kings Beach' },
  us50: { label: 'US-50', full: 'US-50 · Echo Summit, Heavenly & SR-89' },
  sr88: { label: 'SR-88', full: 'SR-88 · Carson Pass, Kirkwood & SR-89' },
};

const alertState = {
  topic: '',
  paired: false,
  saving: false,
  routes: {
    i80: { enabled: false, dir: 'eb' },
    us50: { enabled: false, dir: 'eb' },
    sr88: { enabled: false, dir: 'eb' },
  },
  toastTimer: null,
};

function generatePrivateTopic() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(10);
  if (window.crypto && window.crypto.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let suffix = '';
  for (let i = 0; i < bytes.length; i++) suffix += alphabet[bytes[i] % alphabet.length];
  return `tahoeroads-${suffix}`;
}

function loadLocalAlertPrefs() {
  let topic = (localStorage.getItem(ALERT_TOPIC_KEY) || '').trim();
  if (!ALERT_TOPIC_RE.test(topic)) {
    topic = generatePrivateTopic();
    localStorage.setItem(ALERT_TOPIC_KEY, topic);
  }
  alertState.topic = topic;
  alertState.paired = localStorage.getItem(ALERT_PAIRED_KEY) === 'true';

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
  localStorage.setItem(ALERT_TOPIC_KEY, alertState.topic);
  localStorage.setItem(ALERT_PREFS_KEY, JSON.stringify(alertState.routes));
  localStorage.setItem(ALERT_PAIRED_KEY, String(alertState.paired));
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
  }, 3400);
}

function renderAlertButtonsUI() {
  let enabledCount = 0;

  ['i80', 'us50', 'sr88'].forEach((id) => {
    const pref = alertState.routes[id] || { enabled: false, dir: 'eb' };
    if (pref.enabled) enabledCount++;

    // 1. Per-route toggle button on the top Corridor Switcher cards
    const cardBtn = document.querySelector(`[data-alert-route="${id}"]`);
    if (cardBtn) {
      cardBtn.classList.toggle('is-on', pref.enabled);
      cardBtn.setAttribute('aria-pressed', String(pref.enabled));
      cardBtn.title = pref.enabled
        ? `${ALERT_ROUTE_META[id].label} alerts ON (${dirFullLabel(pref.dir)}) — click to turn OFF`
        : `Turn ON ntfy alerts for ${ALERT_ROUTE_META[id].label}`;
      const lbl = cardBtn.querySelector('.route-alert-label');
      if (lbl) {
        lbl.textContent = pref.enabled ? `${dirShortLabel(pref.dir)} On` : 'Alerts';
      }
    }

    // 2. Modal per-route row toggle & direction pills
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

  // 3. Header Bell Button badge
  const headerBtn = document.getElementById('alertsModalBtn');
  const headerBadge = document.getElementById('alertsActiveBadge');
  if (headerBtn) {
    headerBtn.classList.toggle('has-active-alerts', enabledCount > 0);
  }
  if (headerBadge) {
    headerBadge.textContent = String(enabledCount);
    headerBadge.classList.toggle('hidden', enabledCount === 0);
  }

  // 4. Sync topic inputs inside modal
  const topicInput = document.getElementById('ntfyTopicInput');
  if (topicInput && document.activeElement !== topicInput) {
    topicInput.value = alertState.topic;
  }
  const topicDisplay = document.getElementById('ntfyTopicInline');
  if (topicDisplay) topicDisplay.textContent = alertState.topic;
  const webLink = document.getElementById('ntfyWebLink');
  if (webLink) webLink.href = `https://ntfy.sh/${encodeURIComponent(alertState.topic)}`;
}

async function syncAlertsFromServer() {
  if (!alertState.topic) return;
  try {
    const res = await fetch(`/api/alerts?topic=${encodeURIComponent(alertState.topic)}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.ok && data.exists && data.routes) {
      alertState.routes = data.routes;
      saveLocalAlertPrefs();
      renderAlertButtonsUI();
    }
  } catch {
    // Offline or local static server without KV
  }
}

async function pushAlertsToServer(showErrorToast = true) {
  saveLocalAlertPrefs();
  renderAlertButtonsUI();
  alertState.saving = true;
  const statusEl = document.getElementById('alertsSaveStatus');
  if (statusEl) statusEl.textContent = 'Saving…';

  try {
    const res = await fetch('/api/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        topic: alertState.topic,
        routes: alertState.routes,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    if (statusEl) statusEl.textContent = 'Synced · Checking every 5 min';
    return true;
  } catch (err) {
    if (statusEl) statusEl.textContent = 'Saved locally (cloud sync unavailable)';
    if (showErrorToast) {
      showAlertToast(`Could not sync alert setting: ${err.message}`, 'warn');
    }
    return false;
  } finally {
    alertState.saving = false;
  }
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
  pref.enabled = turningOn;

  // When turning ON from a corridor tab, default direction to the user's current travel direction
  // unless they previously chose "both"
  if (turningOn && !fromModal && pref.dir !== 'both') {
    pref.dir = state.order === 'wb' ? 'wb' : 'eb';
  }

  const ok = await pushAlertsToServer(true);

  if (turningOn) {
    if (!alertState.paired && !fromModal) {
      openAlertsModal();
      showAlertToast(`${ALERT_ROUTE_META[corridorId].label} alerts ON — subscribe to your topic in ntfy below!`, 'on');
    } else if (ok) {
      showAlertToast(`${ALERT_ROUTE_META[corridorId].label} ${dirFullLabel(pref.dir)} alerts ON`, 'on');
    }
  } else if (ok) {
    showAlertToast(`${ALERT_ROUTE_META[corridorId].label} alerts OFF`, 'off');
  }
}

async function handleRouteDirChange(corridorId, newDir) {
  const pref = alertState.routes[corridorId];
  if (!pref || !['eb', 'wb', 'both'].includes(newDir)) return;
  pref.dir = newDir;
  if (!pref.enabled) pref.enabled = true;
  const ok = await pushAlertsToServer(true);
  if (ok) {
    showAlertToast(`${ALERT_ROUTE_META[corridorId].label} alerts set to ${dirFullLabel(newDir)}`, 'on');
  }
}

async function handleSendTestAlert() {
  const btn = document.getElementById('ntfyTestBtn');
  const statusEl = document.getElementById('alertsSaveStatus');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Sending…';
  }

  try {
    const pillText = document.querySelector('#chainBannerPill .status-pill-text')?.textContent || '';
    const cfg = typeof getCorridorConfig === 'function' ? getCorridorConfig() : null;
    const summary = cfg ? `${cfg.primaryRoute} ${state.order.toUpperCase()}: ${pillText}` : pillText;

    const res = await fetch('/api/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'test',
        topic: alertState.topic,
        routes: alertState.routes,
        corridor: state.corridor,
        dir: state.order,
        summaryText: summary,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);

    alertState.paired = true;
    saveLocalAlertPrefs();
    if (statusEl) statusEl.textContent = 'Test alert sent to ntfy!';
    showAlertToast('Test alert sent! Check your ntfy app.', 'on');
  } catch (err) {
    if (statusEl) statusEl.textContent = `Test failed: ${err.message}`;
    showAlertToast(`Test alert failed: ${err.message}`, 'warn');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Send Test Alert';
    }
  }
}

async function handleApplyCustomTopic() {
  const input = document.getElementById('ntfyTopicInput');
  if (!input) return;
  const candidate = input.value.trim();
  if (!ALERT_TOPIC_RE.test(candidate)) {
    showAlertToast('Topic must be 8–64 characters (letters, numbers, - or _).', 'warn');
    input.focus();
    return;
  }

  const changed = candidate !== alertState.topic;
  alertState.topic = candidate;
  alertState.paired = true;
  saveLocalAlertPrefs();
  renderAlertButtonsUI();

  if (changed) {
    // Check if this topic already has saved settings from another device
    try {
      const res = await fetch(`/api/alerts?topic=${encodeURIComponent(candidate)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok && data.exists && data.routes) {
        alertState.routes = data.routes;
        saveLocalAlertPrefs();
        renderAlertButtonsUI();
        showAlertToast('Synced existing route alerts from this ntfy topic!', 'on');
        return;
      }
    } catch {
      // Fall through to saving current routes
    }
  }
  await pushAlertsToServer(true);
  showAlertToast(`Saved ntfy topic: ${candidate}`, 'on');
}

async function handleCopyTopic() {
  try {
    await navigator.clipboard.writeText(alertState.topic);
    alertState.paired = true;
    saveLocalAlertPrefs();
    showAlertToast(`Copied topic: ${alertState.topic}`, 'on');
  } catch {
    const input = document.getElementById('ntfyTopicInput');
    if (input) {
      input.select();
      document.execCommand('copy');
      showAlertToast(`Copied topic: ${alertState.topic}`, 'on');
    }
  }
}

function initAlerts() {
  loadLocalAlertPrefs();
  renderAlertButtonsUI();
  syncAlertsFromServer();

  // Header bell button
  document.getElementById('alertsModalBtn')?.addEventListener('click', openAlertsModal);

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

  // Modal per-route ON/OFF toggles
  document.querySelectorAll('[data-modal-alert-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handleRouteBellClick(btn.dataset.modalAlertToggle, true);
    });
  });

  // Modal per-route direction pills (EB / WB / Both)
  document.querySelectorAll('[data-alert-dir-route]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handleRouteDirChange(btn.dataset.alertDirRoute, btn.dataset.alertDir);
    });
  });

  // Copy, Save/Sync Topic, Send Test Alert
  document.getElementById('ntfyCopyBtn')?.addEventListener('click', handleCopyTopic);
  document.getElementById('ntfySaveTopicBtn')?.addEventListener('click', handleApplyCustomTopic);
  document.getElementById('ntfyTestBtn')?.addEventListener('click', handleSendTestAlert);

  document.getElementById('ntfyTopicInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleApplyCustomTopic();
    }
  });

  // Close Alerts modal on Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const modal = document.getElementById('alertsModal');
      if (modal && !modal.classList.contains('hidden')) {
        closeAlertsModal();
      }
    }
  });
}
