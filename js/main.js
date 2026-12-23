/**
 * Minimal Finance Pro — Application Bootstrap (`js/main.js`)
 * Coordinates top/bottom navigation, wallet balance strip, theme & layout toggles,
 * live Google Sheets sync, and mounting of all 6 modular views.
 */

import { store } from './state/store.js';
import { renderWalletStrip } from './components/walletStrip.js';
import { renderOneWriteMobileDock } from './components/oneWriteTray.js';
import { openConnectionModal, showOneWriteSuccessModal, showToast } from './components/modal.js';
import { createTransactionView } from './views/transaction.js';
import { createDashboardView } from './views/dashboard.js';
import { createReceivablesView } from './views/receivables.js';
import { createGoalsView } from './views/goals.js';
import { createLoansView } from './views/loans.js';
import { createSettingsView } from './views/settings.js';

const NAV_ITEMS = [
  { id: 'transaction', icon: '✨', label: 'Transaction', shortLabel: 'บันทึก' },
  { id: 'dashboard', icon: '📊', label: 'Dashboard', shortLabel: 'ภาพรวม' },
  { id: 'receivables', icon: '🤝', label: 'Receivables', shortLabel: 'ลูกหนี้' },
  { id: 'goals', icon: '🎯', label: 'Goals', shortLabel: 'เป้าหมาย' },
  { id: 'loans', icon: '🏦', label: 'Loans', shortLabel: 'สินเชื่อ' },
  { id: 'settings', icon: '⚙️', label: 'Settings', shortLabel: 'ตั้งค่า' },
];

const views = {
  transaction: createTransactionView(),
  dashboard: createDashboardView(),
  receivables: createReceivablesView(),
  goals: createGoalsView(),
  loans: createLoansView(),
  settings: createSettingsView(),
};

let mountedTab = null;

const svg = (paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

const ICONS = {
  dashboard: svg('<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>'),
  receivables: svg(
    '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'
  ),
  goals: svg('<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>'),
  more: svg(
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'
  ),
  plus: svg('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>'),
};

// Mobile bottom tab bar (banking-app style): 4 tabs + raised center "record" button
const MOBILE_TABS = [
  { id: 'dashboard', label: 'ภาพรวม', icon: ICONS.dashboard },
  { id: 'receivables', label: 'ลูกหนี้', icon: ICONS.receivables },
  { id: 'transaction', label: 'บันทึก', icon: ICONS.plus, fab: true },
  { id: 'goals', label: 'เป้าหมาย', icon: ICONS.goals },
  { id: 'more', label: 'เพิ่มเติม', icon: ICONS.more },
];
const MORE_TAB_IDS = ['loans', 'settings'];

const mobileMq = window.matchMedia ? window.matchMedia('(max-width: 860px)') : null;

function isMobileUi(state) {
  return state.layoutMode === 'mobile' || Boolean(mobileMq?.matches);
}

function getGreeting() {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' }).format(
      new Date()
    )
  );
  if (hour >= 5 && hour < 12) return 'สวัสดีตอนเช้า ☀️';
  if (hour >= 12 && hour < 17) return 'สวัสดีตอนบ่าย 🌤️';
  if (hour >= 17 && hour < 21) return 'สวัสดีตอนเย็น 🌇';
  return 'สวัสดีตอนค่ำ 🌙';
}

function renderNavigation(activeTab) {
  const desktopNav = document.getElementById('desktop-nav');
  const mobileNav = document.getElementById('mobile-nav');

  if (desktopNav) {
    desktopNav.innerHTML = NAV_ITEMS.map(
      (item) => `
        <button
          type="button"
          class="nav-tab ${item.id === activeTab ? 'active' : ''}"
          data-tab="${item.id}"
          aria-current="${item.id === activeTab ? 'page' : 'false'}"
        >
          <span aria-hidden="true">${item.icon}</span>
          <span>${item.label}</span>
        </button>
      `
    ).join('');
  }

  if (mobileNav) {
    mobileNav.innerHTML = MOBILE_TABS.map((item) => {
      const isActive =
        item.id === activeTab || (item.id === 'more' && MORE_TAB_IDS.includes(activeTab));
      const dataAttr = item.id === 'more' ? 'data-more="1"' : `data-tab="${item.id}"`;
      return `
        <button
          type="button"
          class="mobile-nav-item ${item.fab ? 'mobile-nav-fab' : ''} ${isActive ? 'active' : ''}"
          ${dataAttr}
          aria-current="${isActive ? 'page' : 'false'}"
        >
          <span class="mob-icon">${item.icon}</span>
          <span class="mob-label">${item.label}</span>
        </button>
      `;
    }).join('');
  }
}

function renderMoreSheet(state) {
  const sheet = document.getElementById('more-sheet');
  if (!sheet) return;
  const isDark = store.getResolvedTheme() === 'dark';
  const tiles = [
    { action: 'tab:loans', icon: '🏦', label: 'สินเชื่อ', tone: 'blue' },
    { action: 'tab:settings', icon: '⚙️', label: 'ตั้งค่า', tone: 'slate' },
    { action: 'sync', icon: '🔄', label: 'ซิงค์ข้อมูล', tone: 'teal' },
    { action: 'connect', icon: '🔗', label: 'เชื่อมต่อ Sheets', tone: 'green' },
    { action: 'theme', icon: isDark ? '☀️' : '🌙', label: isDark ? 'โหมดสว่าง' : 'โหมดมืด', tone: 'amber' },
    {
      action: 'layout',
      icon: state.layoutMode === 'mobile' ? '💻' : '📱',
      label: state.layoutMode === 'mobile' ? 'โหมด Desktop' : 'ล็อกโหมดมือถือ',
      tone: 'violet',
    },
  ];
  sheet.querySelector('.more-sheet-grid').innerHTML = tiles
    .map(
      (t) => `
      <button type="button" class="more-tile tone-${t.tone}" data-action="${t.action}">
        <span class="more-tile-icon" aria-hidden="true">${t.icon}</span>
        <span class="more-tile-label">${t.label}</span>
      </button>
    `
    )
    .join('');
}

function openMoreSheet() {
  renderMoreSheet(store.getState());
  document.getElementById('more-sheet')?.classList.add('open');
  document.body.classList.add('sheet-open');
}

function closeMoreSheet() {
  document.getElementById('more-sheet')?.classList.remove('open');
  document.body.classList.remove('sheet-open');
}

function updateChrome(state) {
  // Layout mode body class & toggle button
  const isMobileMode = state.layoutMode === 'mobile';
  document.body.classList.toggle('layout-mobile', isMobileMode);
  document.body.classList.toggle('is-mobile', isMobileUi(state));
  document.body.dataset.tab = state.activeTab;
  const greetingEl = document.getElementById('brand-greeting');
  if (greetingEl) greetingEl.textContent = getGreeting();
  const layoutIcon = document.getElementById('layout-toggle-icon');
  const layoutLabel = document.getElementById('layout-toggle-label');
  if (layoutIcon) layoutIcon.textContent = isMobileMode ? '💻' : '📱';
  if (layoutLabel) layoutLabel.textContent = isMobileMode ? 'Mobile' : 'Desktop';

  // Theme toggle icon
  const resolvedTheme = store.getResolvedTheme();
  const themeIcon = document.getElementById('theme-toggle-icon');
  if (themeIcon) themeIcon.textContent = resolvedTheme === 'dark' ? '☀️' : '🌙';

  // Sync button spinner
  const syncBtn = document.getElementById('btn-sync');
  if (syncBtn) {
    syncBtn.classList.toggle('spinning', state.syncing);
    syncBtn.disabled = state.syncing;
  }

  // Connection badge & Demo banner
  const badge = document.getElementById('connection-badge');
  const badgeText = document.getElementById('connection-badge-text');
  const demoBanner = document.getElementById('demo-banner');

  if (badge && badgeText) {
    badge.classList.remove('conn-live', 'conn-demo', 'conn-error');
    if (state.error) {
      badge.classList.add('conn-error');
      badgeText.textContent = 'Sync Error';
    } else if (state.isDemo) {
      badge.classList.add('conn-demo');
      badgeText.textContent = 'Demo Mode';
    } else {
      badge.classList.add('conn-live');
      badgeText.textContent = 'Live Sheets';
    }
  }

  if (demoBanner) {
    demoBanner.classList.toggle('hidden', !state.isDemo);
  }
}

function openOneWriteSheet() {
  document.getElementById('ow-mobile-sheet')?.classList.add('open');
  document.body.classList.add('sheet-open');
}

function closeOneWriteSheet() {
  document.getElementById('ow-mobile-sheet')?.classList.remove('open');
  if (!document.getElementById('more-sheet')?.classList.contains('open')) {
    document.body.classList.remove('sheet-open');
  }
}

function renderApp(state) {
  updateChrome(state);
  renderNavigation(state.activeTab);

  // Desktop Transaction tab badge when One Write queue has unsent items
  const txTabBtn = document.querySelector('#desktop-nav [data-tab="transaction"]');
  const owCount = (state.oneWriteQueue || []).length;
  if (txTabBtn) {
    let badge = txTabBtn.querySelector('.ow-nav-badge');
    if (owCount > 0) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'ow-nav-badge';
        txTabBtn.appendChild(badge);
      }
      badge.textContent = String(owCount);
    } else if (badge) {
      badge.remove();
    }
  }

  // Render global Mobile One Write Sticky Pill & Bottom Sheet
  renderOneWriteMobileDock(
    document.getElementById('ow-mobile-bar'),
    document.getElementById('ow-mobile-sheet'),
    state,
    {
      editingId: views.transaction.getEditingQueueId?.(),
      onEdit: (id) => {
        closeOneWriteSheet();
        views.transaction.editQueueItem?.(id);
        if (store.getState().activeTab !== 'transaction') {
          store.setActiveTab('transaction');
        } else {
          renderApp(store.getState());
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      },
      onDuplicate: (id) => {
        store.duplicateOneWriteItem(id);
        showToast('📋 ทำซ้ำรายการในคิวแล้ว', 'info', 1600);
      },
      onRemove: (id) => {
        store.removeOneWriteItem(id);
        showToast('ลบรายการออกจากคิวแล้ว', 'info', 1500);
      },
      onClear: () => {
        if (!window.confirm('ต้องการล้างรายการทั้งหมดในคิว One Write หรือไม่?')) return;
        store.clearOneWriteQueue();
        closeOneWriteSheet();
        showToast('ล้างคิว One Write เรียบร้อย', 'info', 1600);
      },
      onCommit: async ({ closeDay = false } = {}) => {
        try {
          const result = await store.commitOneWriteQueue();
          closeOneWriteSheet();
          showOneWriteSuccessModal({ ...result, closeDay });
        } catch (err) {
          showToast(`ส่งคิวไม่สำเร็จ: ${err.message}`, 'error', 4500);
        }
      },
    }
  );

  // Render global Wallet Strip
  const walletStripRoot = document.getElementById('wallet-strip-root');
  renderWalletStrip(walletStripRoot, state.wallets, state.walletBalances, state.netWealth, '', {
    lastSyncedAt: state.lastSyncedAt,
  });

  const viewRoot = document.getElementById('view-root');
  if (!viewRoot) return;

  if (state.loading && !state.lastSyncedAt) {
    viewRoot.innerHTML = `<div class="card empty-state">⏳ กำลังโหลดข้อมูลการเงินจาก Google Sheets...</div>`;
    return;
  }

  if (mountedTab && mountedTab !== state.activeTab) {
    views[mountedTab]?.unmount?.();
  }
  mountedTab = state.activeTab;

  const activeView = views[state.activeTab] || views.transaction;
  activeView.render(viewRoot, state);
}

function bindGlobalControls() {
  document.getElementById('desktop-nav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (btn) store.setActiveTab(btn.dataset.tab);
  });

  document.getElementById('mobile-nav')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) {
      openMoreSheet();
      return;
    }
    const btn = e.target.closest('[data-tab]');
    if (btn) {
      const changed = btn.dataset.tab !== store.getState().activeTab;
      store.setActiveTab(btn.dataset.tab);
      if (changed) window.scrollTo({ top: 0, behavior: 'instant' });
    }
  });

  document.getElementById('ow-mobile-bar')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-ow-open-sheet]')) {
      openOneWriteSheet();
    }
  });

  const owSheet = document.getElementById('ow-mobile-sheet');
  owSheet?.addEventListener('click', (e) => {
    if (e.target === owSheet || e.target.closest('[data-close-ow-sheet]')) {
      closeOneWriteSheet();
    }
  });

  const moreSheet = document.getElementById('more-sheet');
  moreSheet?.addEventListener('click', async (e) => {
    if (e.target === moreSheet || e.target.closest('[data-close-sheet]')) {
      closeMoreSheet();
      return;
    }
    const tile = e.target.closest('[data-action]');
    if (!tile) return;
    const action = tile.dataset.action;
    closeMoreSheet();
    if (action.startsWith('tab:')) {
      store.setActiveTab(action.slice(4));
      window.scrollTo({ top: 0, behavior: 'instant' });
    } else if (action === 'theme') {
      store.toggleTheme();
    } else if (action === 'layout') {
      document.getElementById('btn-layout-toggle')?.click();
    } else if (action === 'sync') {
      document.getElementById('btn-sync')?.click();
    } else if (action === 'connect') {
      document.getElementById('btn-connect')?.click();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeMoreSheet();
      closeOneWriteSheet();
    }
  });

  mobileMq?.addEventListener?.('change', () => renderApp(store.getState()));

  document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
    store.toggleTheme();
  });

  document.getElementById('btn-layout-toggle')?.addEventListener('click', () => {
    store.toggleLayoutMode();
    showToast(
      store.getState().layoutMode === 'mobile'
        ? 'สลับเป็น Mobile Mode แล้ว'
        : 'สลับเป็น Desktop Mode แล้ว',
      'info',
      1800
    );
  });

  document.getElementById('btn-sync')?.addEventListener('click', async () => {
    try {
      await store.syncAll({ forceRefresh: true });
      showToast('ดึงข้อมูลสดเรียบร้อยแล้ว!', 'success', 2200);
    } catch (err) {
      showToast(`ซิงค์ข้อมูลไม่สำเร็จ: ${err.message}`, 'error');
    }
  });

  const openConn = () =>
    openConnectionModal({
      onConnected: async () => {
        try {
          await store.syncAll({ forceRefresh: true });
        } catch (err) {
          showToast(`ซิงค์ข้อมูลไม่สำเร็จ: ${err.message}`, 'error');
        }
      },
    });

  document.getElementById('btn-connect')?.addEventListener('click', openConn);
  document.getElementById('connection-badge')?.addEventListener('click', openConn);
  document.getElementById('btn-banner-connect')?.addEventListener('click', openConn);

  // React to OS color scheme changes when themePref === 'system'
  window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener('change', () => {
    if (store.getState().themePref === 'system') {
      store.setTheme('system');
    }
  });
}

async function bootstrap() {
  bindGlobalControls();
  store.subscribe(renderApp);

  // Initialize theme & layout immediately
  store.setTheme(store.getState().themePref);
  store.setLayoutMode(store.getState().layoutMode);

  try {
    await store.syncAll({ forceRefresh: false });
  } catch (err) {
    showToast(`ไม่สามารถซิงค์ข้อมูลได้: ${err.message}`, 'error', 5000);
  }
}

bootstrap();
