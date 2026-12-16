/**
 * Wallet Strip Component
 * - Desktop: unified, calm balance bar displaying all configured wallets + Net Wealth.
 * - Mobile: banking-app style hero card (total balance + hide/show eye) with swipeable wallet cards.
 * CSS decides which variant is visible (`body.is-mobile`).
 */

import { escapeHtml, formatCurrency } from '../services/formatters.js';

const WALLET_ACCENTS = [
  '#0d9488',
  '#f59e0b',
  '#0284c7',
  '#10b981',
  '#e0523c',
  '#6366f1',
  '#ec4899',
];

const HIDE_KEY = 'mfp_hide_balance';
const MASK = '฿ ••••••';

export function isBalanceHidden() {
  try {
    return localStorage.getItem(HIDE_KEY) === '1';
  } catch {
    return false;
  }
}

function setBalanceHidden(hidden) {
  try {
    localStorage.setItem(HIDE_KEY, hidden ? '1' : '0');
  } catch {
    /* ignore */
  }
}

const EYE_OPEN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-6.5 0-10-7-10-7a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="2" y1="2" x2="22" y2="22"/></svg>`;

function formatSyncTime(lastSyncedAt) {
  const m = String(lastSyncedAt || '').match(/(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
}

export function renderWalletStrip(container, wallets, balances, netWealth, subtitle = '', opts = {}) {
  if (!container) return;
  const hidden = isBalanceHidden();
  const money = (v) => (hidden ? MASK : formatCurrency(v));
  const list = wallets || [];

  const barItems = list
    .map((w, idx) => {
      const color = WALLET_ACCENTS[idx % WALLET_ACCENTS.length];
      const bal = Number(balances?.[w]) || 0;
      return `
        <div class="wallet-bar-item">
          <div class="wallet-card-label">
            <span class="wallet-dot" style="background:${color};"></span>
            <span>${escapeHtml(w)}</span>
          </div>
          <div class="wallet-card-amount">${money(bal)}</div>
        </div>
      `;
    })
    .join('');

  const bankCards = list
    .map((w, idx) => {
      const color = WALLET_ACCENTS[idx % WALLET_ACCENTS.length];
      const bal = Number(balances?.[w]) || 0;
      const trimmed = String(w).trim();
      const emojiMatch = trimmed.match(/^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)\s+(.+)$/u);
      const initial = escapeHtml(emojiMatch ? emojiMatch[1] : Array.from(trimmed)[0] || '฿');
      const displayName = escapeHtml(emojiMatch ? emojiMatch[2] : trimmed);
      return `
        <div class="bank-wallet-card" style="--wc:${color};">
          <span class="bank-wallet-avatar" aria-hidden="true">${initial}</span>
          <span class="bank-wallet-name">${displayName}</span>
          <span class="bank-wallet-amt ${bal < 0 ? 'is-neg' : ''}">${money(bal)}</span>
        </div>
      `;
    })
    .join('');

  const syncTime = formatSyncTime(opts.lastSyncedAt);

  container.innerHTML = `
    ${subtitle ? `<div class="section-heading">${escapeHtml(subtitle)}</div>` : ''}
    <div class="wallet-bar">
      ${barItems}
      <div class="wallet-bar-item wallet-bar-net">
        <div class="wallet-card-label">
          <span>Net Wealth</span>
        </div>
        <div class="wallet-card-amount">${money(netWealth)}</div>
      </div>
    </div>

    <div class="bank-hero">
      <div class="bank-hero-card">
        <div class="bank-hero-top">
          <span class="bank-hero-label">ยอดเงินรวมสุทธิ</span>
          <button type="button" class="bank-eye-btn" id="btn-toggle-balance" aria-label="${hidden ? 'แสดงยอดเงิน' : 'ซ่อนยอดเงิน'}">
            ${hidden ? EYE_OFF : EYE_OPEN}
          </button>
        </div>
        <div class="bank-hero-amount">${money(netWealth)}</div>
        <div class="bank-hero-foot">
          <span>${list.length} กระเป๋าเงิน</span>
          ${syncTime ? `<span>อัปเดต ${escapeHtml(syncTime)} น.</span>` : ''}
        </div>
      </div>
      ${list.length > 0 ? `<div class="bank-wallet-scroll" aria-label="กระเป๋าเงิน">${bankCards}</div>` : ''}
    </div>
  `;

  container.querySelector('#btn-toggle-balance')?.addEventListener('click', () => {
    setBalanceHidden(!hidden);
    renderWalletStrip(container, wallets, balances, netWealth, subtitle, opts);
  });
}
