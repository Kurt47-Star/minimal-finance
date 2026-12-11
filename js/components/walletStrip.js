/**
 * Wallet Strip Component — displays balance cards for every configured wallet + Net Wealth.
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

export function renderWalletStrip(container, wallets, balances, netWealth, subtitle = '') {
  if (!container) return;

  const cards = (wallets || [])
    .map((w, idx) => {
      const color = WALLET_ACCENTS[idx % WALLET_ACCENTS.length];
      const bal = Number(balances?.[w]) || 0;
      return `
        <div class="wallet-card">
          <div class="wallet-card-label">
            <span class="wallet-dot" style="background:${color};"></span>
            <span>${escapeHtml(w)}</span>
          </div>
          <div class="wallet-card-amount">${formatCurrency(bal)}</div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    ${subtitle ? `<div class="section-heading">${escapeHtml(subtitle)}</div>` : ''}
    <div class="wallet-strip">
      ${cards}
      <div class="wallet-card wallet-card-net">
        <div class="wallet-card-label">
          <span>💰 รวมทั้งหมด (Net Wealth)</span>
        </div>
        <div class="wallet-card-amount">${formatCurrency(netWealth)}</div>
      </div>
    </div>
  `;
}
