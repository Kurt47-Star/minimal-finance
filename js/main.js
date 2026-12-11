/**
 * Minimal Finance Pro — Application Bootstrap (`js/main.js`)
 * Coordinates top/bottom navigation, wallet balance strip, theme & layout toggles,
 * live Google Sheets sync, and mounting of all 6 modular views.
 */

import { store } from './state/store.js';
import { renderWalletStrip } from './components/walletStrip.js';
import { openConnectionModal, showToast } from './components/modal.js';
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
    mobileNav.innerHTML = NAV_ITEMS.map(
      (item) => `
        <button
          type="button"
          class="mobile-nav-item ${item.id === activeTab ? 'active' : ''}"
          data-tab="${item.id}"
          aria-current="${item.id === activeTab ? 'page' : 'false'}"
        >
          <span class="mob-icon" aria-hidden="true">${item.icon}</span>
          <span>${item.shortLabel}</span>
        </button>
      `
    ).join('');
  }
}

function updateChrome(state) {
  // Layout mode body class & toggle button
  const isMobileMode = state.layoutMode === 'mobile';
  document.body.classList.toggle('layout-mobile', isMobileMode);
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

function renderApp(state) {
  updateChrome(state);
  renderNavigation(state.activeTab);

  // Render global Wallet Strip
  const walletStripRoot = document.getElementById('wallet-strip-root');
  renderWalletStrip(walletStripRoot, state.wallets, state.walletBalances, state.netWealth);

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
    const btn = e.target.closest('[data-tab]');
    if (btn) store.setActiveTab(btn.dataset.tab);
  });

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
