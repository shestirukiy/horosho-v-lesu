import { fetchStats, updateStat, CoupleStats } from './api';
import { APP_VERSION, APP_BUILD, LATEST_APK_VERSION, LATEST_APK_BUILD } from './version';

function parseApkBuildNumber(verStr: string | null): number {
  if (!verStr) return 0;
  const match = verStr.match(/сборка\s+(\d+)/i);
  return match ? parseInt(match[1], 10) : 0;
}

function isApkUpToDate(verStr: string | null): boolean {
  if (!verStr) return false;
  const build = parseApkBuildNumber(verStr);
  return build >= LATEST_APK_BUILD;
}

// Partners and Categories
type Partner = 'Ирина' | 'Артем';
type Category = 'Секс' | 'Общение' | 'Быт';
type UserMode = 'none' | 'Артем' | 'Ирина';

const PARTNERS: Partner[] = ['Ирина', 'Артем'];
const CATEGORIES: Category[] = ['Секс', 'Общение', 'Быт'];

const PARTNER_ID: Record<Partner, string> = {
  'Ирина': 'irina',
  'Артем': 'artem',
};

const CATEGORY_ID: Record<Category, string> = {
  'Секс': 'sex',
  'Общение': 'comm',
  'Быт': 'dom',
};

// Word conversion 1-10 (5 color tiers x 2 points)
function getStateWord(val: number): { text: string; cssClass: string } {
  const v = Math.max(1, Math.min(10, Math.round(val)));
  const labels: Record<number, { text: string; cssClass: string }> = {
    1: { text: 'Критично', cssClass: 'status-bad' },
    2: { text: 'Очень плохо', cssClass: 'status-bad' },
    3: { text: 'Плохо', cssClass: 'status-so' },
    4: { text: 'Так себе', cssClass: 'status-so' },
    5: { text: 'Терпимо', cssClass: 'status-ok' },
    6: { text: 'Нормально', cssClass: 'status-ok' },
    7: { text: 'Хорошо', cssClass: 'status-good' },
    8: { text: 'Очень хорошо', cssClass: 'status-good' },
    9: { text: 'Отлично', cssClass: 'status-great' },
    10: { text: 'Идеально', cssClass: 'status-great' },
  };
  return labels[v] ?? { text: 'Терпимо', cssClass: 'status-ok' };
}

// Absence & Attention Alert State
const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;
let partnerAlertActive = false;

function getPartnerSignature(stats: CoupleStats, p: Partner): string {
  return [
    p,
    stats['Секс']?.[p] ?? 5,
    stats['Общение']?.[p] ?? 8,
    stats['Быт']?.[p] ?? 7,
    stats['Секс динамика']?.[p] ?? '(=)',
    stats['Общение динамика']?.[p] ?? '(=)',
    stats['Быт динамика']?.[p] ?? '(=)',
    stats['Секс пожелания']?.[p] ?? '',
    stats['Общение пожелания']?.[p] ?? '',
    stats['Быт пожелания']?.[p] ?? '',
  ].join('#');
}

function renderComicBubbles() {
  const bubbleIrina = document.getElementById('comic-bubble-irina');
  const bubbleArtem = document.getElementById('comic-bubble-artem');
  const partner = currentUserMode === 'Артем' ? 'Ирина' : currentUserMode === 'Ирина' ? 'Артем' : 'Ирина';

  if (bubbleIrina) {
    bubbleIrina.style.display = partnerAlertActive && partner === 'Ирина' ? 'block' : 'none';
  }
  if (bubbleArtem) {
    bubbleArtem.style.display = partnerAlertActive && partner === 'Артем' ? 'block' : 'none';
  }
}

function checkAbsenceAlert(stats: CoupleStats) {
  if ((window as any).__PARTNER_ALERT_ACTIVE__ !== undefined) {
    partnerAlertActive = Boolean((window as any).__PARTNER_ALERT_ACTIVE__);
    renderComicBubbles();
    return;
  }

  const lastVisit = Number(localStorage.getItem('horosho_last_visit_time') || 0);
  const now = Date.now();
  const partner: Partner = currentUserMode === 'Артем' ? 'Ирина' : currentUserMode === 'Ирина' ? 'Артем' : 'Ирина';

  if (lastVisit > 0 && now - lastVisit >= TWO_DAYS_MS) {
    const savedSig = localStorage.getItem(`horosho_partner_sig_${partner}`);
    const currentSig = getPartnerSignature(stats, partner);
    if (savedSig && savedSig !== currentSig) {
      partnerAlertActive = true;
    }
  }

  renderComicBubbles();
}

function clearAbsenceAlert() {
  partnerAlertActive = false;
  renderComicBubbles();

  localStorage.setItem('horosho_last_visit_time', String(Date.now()));
  if (cachedStats) {
    for (const p of PARTNERS) {
      localStorage.setItem(`horosho_partner_sig_${p}`, getPartnerSignature(cachedStats, p));
    }
  }

  (window as any).AndroidNativeBridge?.resetAbsenceAlert?.();
}

// Sync stats to native Android widget immediately
function syncStatsToNativeWidget(stats: CoupleStats | null) {
  if (!stats) return;
  try {
    const jsonStr = JSON.stringify(stats);
    (window as any).AndroidNativeBridge?.updateWidgetStats?.(jsonStr);
  } catch (e) {
    console.error('Failed to sync stats to native widget', e);
  }
}

// Directions cycling
const DIRECTIONS = ['(=)', '(+)', '(-)'] as const;
function getDirIcon(val: string): string {
  const clean = (val || '').trim();
  if (clean.includes('+')) return './dir_plus.png';
  if (clean.includes('-')) return './dir_minus.png';
  return './dir_equal.png';
}

// App State & Persistent Storage Keys
const CACHE_STATS_KEY = 'horosho_cached_stats';
const OFFLINE_QUEUE_KEY = 'horosho_offline_queue';

export interface OfflineMutation {
  id: string;
  category: string;
  partner: string;
  value: number | string;
  timestamp: number;
}

const DEFAULT_INITIAL_STATS: CoupleStats = {
  "Секс": { "Артем": 7, "Ирина": 5 },
  "Секс пожелания": { "Артем": "", "Ирина": "" },
  "Общение": { "Артем": 8, "Ирина": 8 },
  "Общение пожелания": { "Артем": "", "Ирина": "" },
  "Быт": { "Артем": 7, "Ирина": 7 },
  "Быт пожелания": { "Артем": "", "Ирина": "" },
  "Цвет": { "Артем": "#000000", "Ирина": "#000000" },
  "Секс динамика": { "Артем": "(=)", "Ирина": "(=)" },
  "Общение динамика": { "Артем": "(=)", "Ирина": "(=)" },
  "Быт динамика": { "Артем": "(=)", "Ирина": "(=)" },
};

function loadCachedStats(): CoupleStats {
  try {
    const raw = localStorage.getItem(CACHE_STATS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed["Секс"]) {
        return parsed;
      }
    }
  } catch (e) {
    console.error('Failed to load cached stats from storage', e);
  }
  return DEFAULT_INITIAL_STATS;
}

function saveCachedStatsToStorage(stats: CoupleStats | null) {
  if (!stats) return;
  try {
    localStorage.setItem(CACHE_STATS_KEY, JSON.stringify(stats));
  } catch (e) {
    console.error('Failed to persist cached stats', e);
  }
}

function getOfflineQueue(): OfflineMutation[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function saveOfflineQueue(queue: OfflineMutation[]) {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch (e) {
    console.error('Failed to save offline queue', e);
  }
}

function enqueueMutation(category: string, partner: string, value: number | string) {
  const queue = getOfflineQueue();
  const existingIdx = queue.findIndex((item) => item.category === category && item.partner === partner);
  const mutation: OfflineMutation = {
    id: `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    category,
    partner,
    value,
    timestamp: Date.now(),
  };

  if (existingIdx >= 0) {
    queue[existingIdx] = mutation;
  } else {
    queue.push(mutation);
  }
  saveOfflineQueue(queue);
}

let isFlushingQueue = false;

async function triggerFlushOfflineQueue(): Promise<boolean> {
  if (isFlushingQueue) return false;
  const queue = getOfflineQueue();
  if (queue.length === 0) return true;

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    setSyncState(`В очереди: ${queue.length} (офлайн)`, 'offline');
    return false;
  }

  isFlushingQueue = true;
  setSyncState(`Отправка очереди (${queue.length})...`, 'syncing');

  while (queue.length > 0) {
    const item = queue[0];
    try {
      const success = await updateStat(item.category, item.partner, item.value);
      if (success) {
        queue.shift();
        saveOfflineQueue(queue);
      } else {
        throw new Error('Server returned non-OK');
      }
    } catch (err) {
      console.warn('Offline sync paused (network unavailable):', err);
      setSyncState(`В очереди: ${queue.length} (офлайн)`, 'offline');
      isFlushingQueue = false;
      return false;
    }
  }

  isFlushingQueue = false;
  setSyncState('Синхронизировано');
  return true;
}

let cachedStats: CoupleStats | null = null;
let activeCommentTarget: { partner: Partner; category: Category } | null = null;

// User Mode (Role locking: Artyom / Irina / none)
let currentUserMode: UserMode = (localStorage.getItem('horosho_v_lesu_user_mode') as UserMode) || 'none';

// UI Elements
const appWindow = document.getElementById('app-window') as HTMLDivElement;
const minimizedBar = document.getElementById('minimized-bar') as HTMLDivElement;
const closedAppScreen = document.getElementById('closed-app-screen') as HTMLDivElement;
const btnWinMinimize = document.getElementById('btn-win-minimize') as HTMLButtonElement;
const btnWinClose = document.getElementById('btn-win-close') as HTMLButtonElement;

const syncBulb = document.getElementById('sync-bulb') as HTMLDivElement;
const syncStatusMsg = document.getElementById('sync-status-msg') as HTMLSpanElement;
const btnMainRefresh = document.getElementById('btn-main-refresh') as HTMLButtonElement;
const refreshIcon = document.getElementById('refresh-icon') as HTMLSpanElement;
const btnUpdateApp = document.getElementById('btn-update-app') as HTMLButtonElement;

// User Mode Elements
const userModeBadge = document.getElementById('user-mode-badge') as HTMLDivElement;
const badgeUserImg = document.getElementById('badge-user-img') as HTMLImageElement;
const badgeUserName = document.getElementById('badge-user-name') as HTMLSpanElement;
const btnUserLogout = document.getElementById('btn-user-logout') as HTMLButtonElement;
const toastNotification = document.getElementById('toast-notification') as HTMLDivElement;
const appFavicon = document.getElementById('app-favicon') as HTMLLinkElement;
const appTouchIcon = document.getElementById('app-touch-icon') as HTMLLinkElement;

// Comment Modal Elements
const commentWidget = document.getElementById('comment-widget') as HTMLDivElement;
const commentModalTitle = document.getElementById('comment-modal-title') as HTMLDivElement;
const commentInput = document.getElementById('comment-input') as HTMLTextAreaElement;
const btnCommentClear = document.getElementById('btn-comment-clear') as HTMLButtonElement;
const btnCommentEnter = document.getElementById('btn-comment-enter') as HTMLButtonElement;
const btnCommentClose = document.getElementById('btn-comment-close') as HTMLButtonElement;

// Toast Utility
let toastTimer: any = null;
function showToast(message: string, durationMs = 2500) {
  if (!toastNotification) return;
  if (toastTimer) clearTimeout(toastTimer);
  toastNotification.textContent = message;
  toastNotification.style.display = 'flex';
  toastTimer = setTimeout(() => {
    toastNotification.style.display = 'none';
    toastTimer = null;
  }, durationMs);
}

// App Icon switching (Changes to spouse's picture when logged in)
function updateAppIcon(_mode: UserMode) {
  const iconUrl = './Heart.png';

  // Favicon & Apple touch icon with cache-busting
  document.querySelectorAll("link[rel*='icon']").forEach((el) => el.remove());
  const newLink = document.createElement('link');
  newLink.rel = 'icon';
  newLink.type = 'image/png';
  newLink.href = `${iconUrl}?v=${Date.now()}`;
  document.head.appendChild(newLink);

  const newApple = document.createElement('link');
  newApple.rel = 'apple-touch-icon';
  newApple.href = `${iconUrl}?v=${Date.now()}`;
  document.head.appendChild(newApple);
}

// Apply User Mode UI (cards styles, tags, sliders disabled state, user badge photo)
function applyUserModeUI() {
  updateAppIcon(currentUserMode);

  // Sync partner to native widget:
  // If Artem logged in -> widget shows spouse Irina
  // If Irina logged in -> widget shows spouse Artem
  if (currentUserMode === 'Артем') {
    (window as any).AndroidNativeBridge?.setTargetPartner?.('Ирина');
  } else if (currentUserMode === 'Ирина') {
    (window as any).AndroidNativeBridge?.setTargetPartner?.('Артем');
  }
  if (cachedStats) {
    syncStatsToNativeWidget(cachedStats);
  }

  if (currentUserMode === 'none') {
    if (userModeBadge) userModeBadge.style.display = 'none';
  } else {
    if (userModeBadge) {
      userModeBadge.style.display = 'flex';
      badgeUserName.textContent = `Вы: ${currentUserMode}`;
      // In the badge next to "Вы: Ирина" / "Вы: Артём" show the logged in user's portrait!
      const userPhoto = currentUserMode === 'Артем' ? './icon-artem-192.png' : './icon-irina-192.png';
      if (badgeUserImg) badgeUserImg.src = userPhoto;
    }
  }

  for (const partner of PARTNERS) {
    const pId = PARTNER_ID[partner];
    const card = document.getElementById(`card-${pId}`);
    const roleTag = document.getElementById(`role-tag-${pId}`);

    const isUser = currentUserMode === partner;
    const isSpouse = currentUserMode !== 'none' && currentUserMode !== partner;

    if (card) {
      if (isUser) {
        card.classList.add('is-active-user');
        card.classList.remove('is-readonly');
      } else if (isSpouse) {
        card.classList.remove('is-active-user');
        card.classList.add('is-readonly');
      } else {
        card.classList.remove('is-active-user');
        card.classList.remove('is-readonly');
      }
    }

    if (roleTag) {
      if (isUser) {
        roleTag.className = 'role-tag-badge active-role';
        roleTag.textContent = 'ВЫ';
      } else if (isSpouse) {
        roleTag.className = 'role-tag-badge readonly-role';
        roleTag.textContent = 'ПРОСМОТР';
      } else {
        roleTag.className = 'role-tag-badge';
        roleTag.textContent = '';
      }
    }

    // Disable/enable sliders on spouse's card
    for (const cat of CATEGORIES) {
      const cId = CATEGORY_ID[cat];
      const slider = document.getElementById(`slider-${pId}-${cId}`) as HTMLInputElement;
      if (slider) {
        slider.disabled = isSpouse;
      }
    }
  }
}

function setUserMode(mode: UserMode) {
  currentUserMode = mode;
  if (mode === 'none') {
    localStorage.removeItem('horosho_v_lesu_user_mode');
  } else {
    localStorage.setItem('horosho_v_lesu_user_mode', mode);
  }
  applyUserModeUI();
}

// 10-tap interaction on partner avatar
const tapCounters: Record<Partner, { count: number; lastTime: number }> = {
  'Артем': { count: 0, lastTime: 0 },
  'Ирина': { count: 0, lastTime: 0 },
};

function handleAvatarTap(partner: Partner) {
  const now = Date.now();
  const tracker = tapCounters[partner];

  if (now - tracker.lastTime > 3000) {
    tracker.count = 1;
  } else {
    tracker.count++;
  }
  tracker.lastTime = now;

  try {
    if ('vibrate' in navigator) navigator.vibrate(20);
  } catch {}

  if (currentUserMode === partner) {
    showToast(`Вы уже авторизованы как ${partner} 👤`, 1200);
    return;
  }

  if (tracker.count < 10) {
    const left = 10 - tracker.count;
    const word = left === 1 ? 'нажатие' : left < 5 ? 'нажатия' : 'нажатий';
    showToast(`Вход как ${partner}: ${tracker.count}/10 (ещё ${left} ${word})...`, 900);
  } else if (tracker.count >= 10) {
    tracker.count = 0;
    setUserMode(partner);
    const spouse = partner === 'Артем' ? 'Ирины' : 'Артёма';
    showToast(`👤 Вы вошли как ${partner}! Иконка изменена на ${partner === 'Артем' ? 'Ирину' : 'Артёма'}. Параметры ${spouse} заблокированы.`, 4000);
  }
}

function setSyncState(text: string, state: 'ok' | 'syncing' | 'error' | 'offline' = 'ok') {
  syncStatusMsg.textContent = text;
  if (state === 'syncing') {
    syncBulb.style.backgroundColor = '#f1c40f';
  } else if (state === 'error') {
    syncBulb.style.backgroundColor = '#e74c3c';
  } else if (state === 'offline') {
    syncBulb.style.backgroundColor = '#e67e22';
  } else {
    syncBulb.style.backgroundColor = '#2ecc71';
  }
}

// Update all UI components from cachedStats
function renderAll() {
  if (!cachedStats) return;

  for (const partner of PARTNERS) {
    const pId = PARTNER_ID[partner];

    // Categories
    for (const cat of CATEGORIES) {
      const cId = CATEGORY_ID[cat];

      // Value & Slider
      const val = (cachedStats[cat]?.[partner] as number) ?? 5;
      const slider = document.getElementById(`slider-${pId}-${cId}`) as HTMLInputElement;
      const numLabel = document.getElementById(`num-${pId}-${cId}`);
      const statusLabel = document.getElementById(`status-text-${pId}-${cId}`);

      if (slider) slider.value = String(val);
      if (numLabel) numLabel.textContent = String(val);

      if (statusLabel) {
        const { text, cssClass } = getStateWord(val);
        statusLabel.textContent = text;
        statusLabel.className = `need-status-label ${cssClass}`;
      }

      // Direction
      const dirKey = `${cat} динамика` as keyof CoupleStats;
      const currentDir = (cachedStats[dirKey] as any)?.[partner] || '(=)';
      const dirImg = document.getElementById(`dir-img-${pId}-${cId}`) as HTMLImageElement;
      if (dirImg) {
        dirImg.src = getDirIcon(currentDir);
      }

      // Note Button
      const noteKey = `${cat} пожелания` as keyof CoupleStats;
      const noteText = (cachedStats[noteKey] as any)?.[partner] || '';
      const noteBtn = document.getElementById(`note-btn-${pId}-${cId}`);
      if (noteBtn) {
        if (noteText.trim()) {
          noteBtn.textContent = `💬 ${noteText}`;
          noteBtn.classList.add('has-content');
        } else {
          noteBtn.textContent = `+ Добавить пожелание...`;
          noteBtn.classList.remove('has-content');
        }
      }
    }
  }

  // Ensure read-only and slider states are retained after render
  applyUserModeUI();
}

// Refresh data from Google Apps Script
async function refreshData() {
  refreshIcon.style.display = 'inline-block';
  refreshIcon.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], {
    duration: 800,
    iterations: Infinity,
  });

  // Flush any pending mutations first
  const hasPending = getOfflineQueue().length > 0;
  if (hasPending) {
    await triggerFlushOfflineQueue();
  }

  setSyncState('Загрузка из Google Docs...', 'syncing');

  try {
    const stats = await fetchStats();
    cachedStats = stats;
    saveCachedStatsToStorage(stats);
    renderAll();
    checkAbsenceAlert(stats);
    syncStatsToNativeWidget(stats);
    if (getOfflineQueue().length === 0) {
      setSyncState('Синхронизировано');
    }
  } catch (err: any) {
    console.warn('Network error during fetchStats, using cached values:', err);
    if (!cachedStats) {
      cachedStats = loadCachedStats();
    }
    renderAll();
    syncStatsToNativeWidget(cachedStats);

    const queueLen = getOfflineQueue().length;
    if (queueLen > 0) {
      setSyncState(`В очереди: ${queueLen} (офлайн)`, 'offline');
    } else {
      setSyncState('Офлайн (локальные данные)', 'offline');
    }
  } finally {
    refreshIcon.getAnimations().forEach((a) => a.cancel());
  }
}

// Handle Slider drag/change with permission check
async function handleSliderChange(partner: Partner, category: Category, newVal: number) {
  if (!cachedStats) {
    cachedStats = loadCachedStats();
  }

  if (currentUserMode !== 'none' && currentUserMode !== partner) {
    showToast(`🔒 Вы вошли как ${currentUserMode}. Параметры ${partner} доступны только для чтения!`);
    renderAll();
    return;
  }

  const pId = PARTNER_ID[partner];
  const cId = CATEGORY_ID[category];

  // Optimistic local update
  (cachedStats[category] as any)[partner] = newVal;
  saveCachedStatsToStorage(cachedStats);
  syncStatsToNativeWidget(cachedStats);

  const numLabel = document.getElementById(`num-${pId}-${cId}`);
  const statusLabel = document.getElementById(`status-text-${pId}-${cId}`);
  if (numLabel) numLabel.textContent = String(newVal);
  if (statusLabel) {
    const { text, cssClass } = getStateWord(newVal);
    statusLabel.textContent = text;
    statusLabel.className = `need-status-label ${cssClass}`;
  }

  enqueueMutation(category, partner, newVal);
  triggerFlushOfflineQueue();
}

// Handle Direction Cycle with permission check
async function handleDirectionCycle(partner: Partner, category: Category) {
  if (!cachedStats) {
    cachedStats = loadCachedStats();
  }

  if (currentUserMode !== 'none' && currentUserMode !== partner) {
    showToast(`🔒 Вы вошли как ${currentUserMode}. Динамика ${partner} доступна только для чтения!`);
    return;
  }

  const pId = PARTNER_ID[partner];
  const cId = CATEGORY_ID[category];
  const dirKey = `${category} динамика` as keyof CoupleStats;

  const currentDir = (cachedStats[dirKey] as any)?.[partner] || '(=)';
  const idx = DIRECTIONS.indexOf(currentDir as any);
  const nextDir = DIRECTIONS[(idx + 1) % DIRECTIONS.length];

  (cachedStats[dirKey] as any)[partner] = nextDir;
  saveCachedStatsToStorage(cachedStats);
  syncStatsToNativeWidget(cachedStats);

  const dirImg = document.getElementById(`dir-img-${pId}-${cId}`) as HTMLImageElement;
  if (dirImg) dirImg.src = getDirIcon(nextDir);

  enqueueMutation(dirKey, partner, nextDir);
  triggerFlushOfflineQueue();
}


// CommentWidget Note Editing (View-only if spouse)
function openCommentModal(partner: Partner, category: Category) {
  if (!cachedStats) return;

  activeCommentTarget = { partner, category };
  const noteKey = `${category} пожелания` as keyof CoupleStats;
  const note = (cachedStats[noteKey] as any)?.[partner] || '';

  const isSpouse = currentUserMode !== 'none' && currentUserMode !== partner;

  if (isSpouse) {
    commentModalTitle.textContent = `Заметка: ${category} (${partner}) [Просмотр]`;
    commentInput.value = note || '(Пожелание не заполнено)';
    commentInput.readOnly = true;
    btnCommentClear.style.display = 'none';
    btnCommentEnter.style.display = 'none';
  } else {
    commentModalTitle.textContent = `Заметка: ${category} (${partner})`;
    commentInput.value = note;
    commentInput.readOnly = false;
    btnCommentClear.style.display = 'inline-block';
    btnCommentEnter.style.display = 'inline-block';
  }

  commentWidget.classList.add('open');
  if (!isSpouse) {
    commentInput.focus();
  }
}

function closeCommentModal() {
  activeCommentTarget = null;
  commentWidget.classList.remove('open');
}

async function saveComment(text: string) {
  if (!activeCommentTarget) return;
  if (!cachedStats) {
    cachedStats = loadCachedStats();
  }

  const { partner, category } = activeCommentTarget;
  if (currentUserMode !== 'none' && currentUserMode !== partner) {
    closeCommentModal();
    return;
  }

  const noteKey = `${category} пожелания` as keyof CoupleStats;
  (cachedStats[noteKey] as any)[partner] = text;
  saveCachedStatsToStorage(cachedStats);
  syncStatsToNativeWidget(cachedStats);
  closeCommentModal();
  renderAll();

  enqueueMutation(noteKey, partner, text);
  triggerFlushOfflineQueue();
}

// Window Controls (Свернуть / Закрыть / Обновить программу)
function initWindowControls() {
  // PWA Install prompt
  let deferredPrompt: any = null;
  const btnPwaInstall = document.getElementById('btn-pwa-install') as HTMLButtonElement;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (btnPwaInstall) {
      btnPwaInstall.style.display = 'inline-flex';
    }
  });

  btnPwaInstall?.addEventListener('click', async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        btnPwaInstall.style.display = 'none';
      }
      deferredPrompt = null;
    }
  });

  // Свернуть
  btnWinMinimize.addEventListener('click', () => {
    appWindow.style.display = 'none';
    minimizedBar.classList.add('visible');
  });

  minimizedBar.addEventListener('click', () => {
    minimizedBar.classList.remove('visible');
    appWindow.style.display = 'flex';
  });

  // Закрыть
  btnWinClose.addEventListener('click', () => {
    closedAppScreen.classList.add('visible');
    try {
      window.close();
    } catch {
      // browser may block window.close
    }
  });

  closedAppScreen.addEventListener('click', () => {
    closedAppScreen.classList.remove('visible');
  });

  // Обновить программу (тихое OTA-обновление веб-части без скачивания APK)
  btnUpdateApp.addEventListener('click', async () => {
    setSyncState('Обновление интерфейса...', 'syncing');
    showToast('🚀 Загружаем свежую версию...', 2500);
    btnUpdateApp.disabled = true;

    try {
      if (swRegistration) {
        await swRegistration.update().catch(() => {});
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // Ignore cache clear errors
    }

    setTimeout(() => {
      const url = new URL(window.location.href);
      url.searchParams.set('ota', String(Date.now()));
      window.location.replace(url.toString());
    }, 250);
  });

  const openExternal = (url: string) => {
    const bridge = (window as any).AndroidNativeBridge;
    if (bridge?.openExternalUrl) {
      bridge.openExternalUrl(url);
    } else {
      window.open(url, '_system');
    }
  };

  // Direct Download buttons (open via system browser to avoid in-app webview freeze)
  document.getElementById('btn-download-apk')?.addEventListener('click', (e) => {
    e.preventDefault();
    const url = 'https://shestirukiy.github.io/horosho-v-lesu/download.html';
    showToast('📲 Открытие страницы загрузки...', 2500);
    openExternal(url);
  });

  document.getElementById('btn-download-zip')?.addEventListener('click', (e) => {
    e.preventDefault();
    const url = `https://github.com/shestirukiy/horosho-v-lesu/releases/download/latest/HoroshoVLesu-v${LATEST_APK_VERSION}.zip`;
    showToast('📦 Открытие загрузчика ZIP...', 2500);
    openExternal(url);
  });
}

// Setup Event Listeners
function initListeners() {
  initWindowControls();

  btnMainRefresh.addEventListener('click', refreshData);

  // User Mode Logout
  btnUserLogout?.addEventListener('click', () => {
    setUserMode('none');
    showToast('🔓 Вы вышли из режима аккаунта. Все параметры доступны.');
  });

  // 10-tap Avatar Listeners with fast touch responsiveness
  const bindFastTap = (boxId: string, partner: Partner) => {
    const el = document.getElementById(boxId);
    if (!el) return;
    let lastTap = 0;
    const handler = (e: Event) => {
      e.preventDefault();
      const now = Date.now();
      if (now - lastTap < 120) return; // debounce double trigger
      lastTap = now;
      handleAvatarTap(partner);
    };
    el.addEventListener('pointerdown', handler);
    el.addEventListener('click', handler);
  };

  bindFastTap('avatar-box-irina', 'Ирина');
  bindFastTap('avatar-box-artem', 'Артем');


  // Comment modal actions
  btnCommentClear.addEventListener('click', () => {
    commentInput.value = '';
    saveComment('');
  });
  btnCommentEnter.addEventListener('click', () => {
    saveComment(commentInput.value.trim());
  });
  btnCommentClose?.addEventListener('click', closeCommentModal);

  // Close comment modal on backdrop click
  commentWidget.addEventListener('click', (e) => {
    if (e.target === commentWidget) closeCommentModal();
  });

  // Bind controls for both Irina and Artem
  for (const partner of PARTNERS) {
    const pId = PARTNER_ID[partner];
    for (const cat of CATEGORIES) {
      const cId = CATEGORY_ID[cat];

      // Slider input & change
      const slider = document.getElementById(`slider-${pId}-${cId}`) as HTMLInputElement;
      if (slider) {
        slider.addEventListener('input', () => {
          const val = parseInt(slider.value, 10);
          const numLabel = document.getElementById(`num-${pId}-${cId}`);
          const statusLabel = document.getElementById(`status-text-${pId}-${cId}`);
          if (numLabel) numLabel.textContent = String(val);
          if (statusLabel) {
            const { text, cssClass } = getStateWord(val);
            statusLabel.textContent = text;
            statusLabel.className = `need-status-label ${cssClass}`;
          }
        });
        slider.addEventListener('change', () => {
          handleSliderChange(partner, cat, parseInt(slider.value, 10));
        });
      }

      // Direction button
      document.getElementById(`dir-btn-${pId}-${cId}`)?.addEventListener('click', () => {
        handleDirectionCycle(partner, cat);
      });

      // Note button
      document.getElementById(`note-btn-${pId}-${cId}`)?.addEventListener('click', () => {
        openCommentModal(partner, cat);
      });
    }
  }

  // Comic speech bubble click listeners: dismiss alert on tap
  document.getElementById('comic-bubble-irina')?.addEventListener('click', () => {
    clearAbsenceAlert();
    showToast('Спасибо за внимание! ❤️ Облачко скрыто', 2500);
  });
  document.getElementById('comic-bubble-artem')?.addEventListener('click', () => {
    clearAbsenceAlert();
    showToast('Спасибо за внимание! ❤️ Облачко скрыто', 2500);
  });

  // Global test simulation helpers
  (window as any).__onPartnerAlertStatus = (active: boolean) => {
    partnerAlertActive = Boolean(active);
    renderComicBubbles();
  };

  (window as any).simulateAbsenceAlert = () => {
    partnerAlertActive = true;
    renderComicBubbles();
    (window as any).AndroidNativeBridge?.simulateAbsenceAlert?.();
    showToast('💭 Тест: "Никто на меня не обращает внимания..." активировано!', 3000);
  };

  (window as any).resetAbsenceAlert = () => {
    clearAbsenceAlert();
    showToast('✅ Статус внимания сброшен', 2000);
  };

  // Initial apply of saved user mode
  applyUserModeUI();

  // Initialize version display
  setupVersionDisplay();
}

function setupVersionDisplay() {
  const headerBadge = document.getElementById('header-version-badge');
  const footerBadge = document.getElementById('app-version-badge');

  function updateBadges(apkVer: string | null) {
    if (apkVer) {
      const isLatest = isApkUpToDate(apkVer);
      if (isLatest) {
        const text = `APK ${apkVer}`;
        if (headerBadge) {
          headerBadge.textContent = text;
          headerBadge.style.color = '#2ecc71';
          headerBadge.title = `Установлен актуальный APK ${apkVer} с RPG HUD виджетом`;
        }
        if (footerBadge) {
          footerBadge.textContent = `${text} • Web v${APP_VERSION} (сб. ${APP_BUILD})`;
          footerBadge.style.color = '#2ecc71';
          footerBadge.style.opacity = '0.9';
        }
      } else {
        const text = `⚠️ Доступен v${LATEST_APK_VERSION} (нажмите обновить)`;
        if (headerBadge) {
          headerBadge.textContent = text;
          headerBadge.style.color = '#e67e22';
          headerBadge.title = `У вас ${apkVer}. Нажмите, чтобы обновиться до v${LATEST_APK_VERSION} (сб. ${LATEST_APK_BUILD})!`;
        }
        if (footerBadge) {
          footerBadge.textContent = `У вас ${apkVer} ➔ Доступен v${LATEST_APK_VERSION}`;
          footerBadge.style.color = '#e67e22';
          footerBadge.style.opacity = '0.9';
        }
      }
    } else {
      const isCapacitor = !!(window as any).Capacitor;
      if (isCapacitor) {
        const text = `⚠️ Старый APK (обновите!)`;
        if (headerBadge) {
          headerBadge.textContent = text;
          headerBadge.style.color = '#e67e22';
          headerBadge.title = `Обновите APK до v${LATEST_APK_VERSION} в релизах, чтобы появился виджет`;
        }
        if (footerBadge) {
          footerBadge.textContent = `${text} • Web v${APP_VERSION}`;
          footerBadge.style.color = '#e67e22';
        }
      } else {
        const text = `Web v${APP_VERSION} (сб. ${APP_BUILD})`;
        if (headerBadge) headerBadge.textContent = text;
        if (footerBadge) footerBadge.textContent = text;
      }
    }
  }

  // 1. Synchronous check via AndroidNativeBridge
  const bridgeVer = (window as any).AndroidNativeBridge?.getApkVersion?.();
  if (bridgeVer) {
    updateBadges(bridgeVer);
  } else if ((window as any).__NATIVE_APK_VERSION__) {
    updateBadges((window as any).__NATIVE_APK_VERSION__);
  } else {
    setTimeout(() => {
      const lateVer = (window as any).AndroidNativeBridge?.getApkVersion?.() || (window as any).__NATIVE_APK_VERSION__;
      updateBadges(lateVer || null);
    }, 600);
  }

  // 2. Callback from native evaluateJavascript
  (window as any).__onNativeVersion = (ver: string) => {
    updateBadges(ver);
  };

  // Click on badge shows details toast / download offer
  const showVersionInfo = () => {
    const cur = (window as any).AndroidNativeBridge?.getApkVersion?.() || (window as any).__NATIVE_APK_VERSION__;
    const isLatest = isApkUpToDate(cur);

    if (cur && isLatest) {
      showToast(`Установлен актуальный APK: ${cur}. RPG виджет активен!`, 3500);
    } else {
      showToast(`📥 Скачивание единого обновления APK v${LATEST_APK_VERSION}...`, 4000);
      const apkUrl = `https://github.com/shestirukiy/horosho-v-lesu/releases/download/latest/HoroshoVLesu-v${LATEST_APK_VERSION}.apk`;
      setTimeout(() => {
        window.location.href = apkUrl;
      }, 500);
    }
  };

  headerBadge?.addEventListener('click', showVersionInfo);
  footerBadge?.addEventListener('click', showVersionInfo);

  // 5-tap secret debug trigger on header badge for testing
  let badgeTapCount = 0;
  let lastBadgeTap = 0;
  headerBadge?.addEventListener('click', () => {
    const now = Date.now();
    if (now - lastBadgeTap > 2500) badgeTapCount = 1;
    else badgeTapCount++;
    lastBadgeTap = now;

    if (badgeTapCount >= 5) {
      badgeTapCount = 0;
      (window as any).simulateAbsenceAlert();
    }
  });

  // Offline sync & network event listeners
  window.addEventListener('online', () => {
    setSyncState('Сеть появилась, синхронизация...', 'syncing');
    triggerFlushOfflineQueue().then((flushed) => {
      if (flushed) {
        refreshData().finally(() => {
          checkForInstantWebUpdate();
        });
      }
    });
  });

  window.addEventListener('offline', () => {
    const queueLen = getOfflineQueue().length;
    if (queueLen > 0) {
      setSyncState(`В очереди: ${queueLen} (офлайн)`, 'offline');
    } else {
      setSyncState('Офлайн (локальные данные)', 'offline');
    }
  });

  window.addEventListener('focus', () => {
    if (typeof navigator !== 'undefined' && navigator.onLine && getOfflineQueue().length > 0) {
      triggerFlushOfflineQueue();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && typeof navigator !== 'undefined' && navigator.onLine && getOfflineQueue().length > 0) {
      triggerFlushOfflineQueue();
    }
  });
}

// Register Service Worker for seamless background auto-updates
let swRegistration: ServiceWorkerRegistration | null = null;
let isCheckingWebUpdate = false;
let pendingWebUpdateBuild: number | null = null;
let pendingUpdateRetryTimer: ReturnType<typeof setTimeout> | null = null;
let lastUserInteractionAt = 0;

const markUserInteraction = () => {
  lastUserInteractionAt = Date.now();
};
window.addEventListener('pointerdown', markUserInteraction, { passive: true });
window.addEventListener('input', markUserInteraction, { passive: true });
window.addEventListener('keydown', markUserInteraction, { passive: true });

function isUserBusyForReload(): boolean {
  if (commentWidget?.classList.contains('open')) return true;
  const activeTag = document.activeElement?.tagName;
  if (activeTag === 'TEXTAREA' || activeTag === 'INPUT') return true;
  if (isFlushingQueue || getOfflineQueue().length > 0) return true;
  if (lastUserInteractionAt > 0 && Date.now() - lastUserInteractionAt < 8000) return true;
  return false;
}

async function applyPendingWebUpdateIfSafe(isResume = false): Promise<void> {
  if (!pendingWebUpdateBuild) return;
  if (isFlushingQueue || getOfflineQueue().length > 0) {
    if (!pendingUpdateRetryTimer) {
      pendingUpdateRetryTimer = setTimeout(() => {
        pendingUpdateRetryTimer = null;
        applyPendingWebUpdateIfSafe(false);
      }, 5000);
    }
    return;
  }

  if (!isResume && isUserBusyForReload()) {
    if (!pendingUpdateRetryTimer) {
      pendingUpdateRetryTimer = setTimeout(() => {
        pendingUpdateRetryTimer = null;
        applyPendingWebUpdateIfSafe(false);
      }, 5000);
    }
    return;
  }

  const targetBuild = pendingWebUpdateBuild;
  const guardKey = `hvl_reloaded_build_${targetBuild}`;
  if (sessionStorage.getItem(guardKey)) {
    pendingWebUpdateBuild = null;
    return;
  }

  sessionStorage.setItem(guardKey, '1');
  pendingWebUpdateBuild = null;
  setSyncState(`Обновление до сб. ${targetBuild}...`, 'syncing');

  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // Ignore cache clear errors
  }

  setTimeout(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('ota', String(targetBuild));
    window.location.replace(url.toString());
  }, 300);
}

async function checkForInstantWebUpdate() {
  if (isCheckingWebUpdate || !navigator.onLine || !window.location.protocol.startsWith('http')) return;
  isCheckingWebUpdate = true;
  try {
    if (swRegistration) {
      swRegistration.update().catch(() => {});
    }
    const resp = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!resp.ok) return;
    const remote = await resp.json();
    const remoteBuild = Number(remote?.build || 0);
    const guardKey = `hvl_reloaded_build_${remoteBuild}`;
    if (remoteBuild > APP_BUILD && !sessionStorage.getItem(guardKey)) {
      pendingWebUpdateBuild = remoteBuild;
      await applyPendingWebUpdateIfSafe(false);
    }
  } catch {
    // Offline or network glitch - ignore silently
  } finally {
    isCheckingWebUpdate = false;
  }
}

if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((registration) => {
    swRegistration = registration;
    // Check for updates
    registration.onupdatefound = () => {
      const installingWorker = registration.installing;
      if (installingWorker) {
        installingWorker.onstatechange = () => {
          if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
            console.log('Доступна новая версия, автообновление при простое...');
            pendingWebUpdateBuild = pendingWebUpdateBuild ?? APP_BUILD + 1;
            applyPendingWebUpdateIfSafe(false);
          }
        };
      }
    };
  }).catch((err) => console.log('SW registration error:', err));

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (pendingWebUpdateBuild) {
        applyPendingWebUpdateIfSafe(true);
      } else {
        checkForInstantWebUpdate();
      }
    }
  });
  window.addEventListener('focus', () => {
    if (pendingWebUpdateBuild) {
      applyPendingWebUpdateIfSafe(true);
    } else {
      checkForInstantWebUpdate();
    }
  });
  setTimeout(() => checkForInstantWebUpdate(), 1500);
}

// Start: render cached stats immediately for 0-latency offline display
cachedStats = loadCachedStats();
renderAll();
checkAbsenceAlert(cachedStats);
syncStatsToNativeWidget(cachedStats);

initListeners();
refreshData();
