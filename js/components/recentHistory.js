/**
 * Bill-Grouped Recent History Component
 * Displays single transactions and multi-item receipts (grouped by bill_id with total + sub-items).
 */

import { buildGroupedHistory } from '../services/billCodec.js';
import { escapeHtml, formatCurrency } from '../services/formatters.js';

function getTypeStyle(typeStr) {
  const t = String(typeStr || '');
  if (t.includes('รายรับ') || t.includes('รับคืน') || t.includes('ปรับยอดเพิ่ม')) {
    return { badge: 'badge-income', amountClass: 'text-income', sign: '+', icon: '📥', tone: 'income' };
  }
  if (t.includes('รายจ่าย') || t.includes('เงินทดจ่าย') || t.includes('ปรับยอดลด')) {
    return { badge: 'badge-expense', amountClass: 'text-expense', sign: '-', icon: '💸', tone: 'expense' };
  }
  if (t.includes('ออม') || t.includes('กู้')) {
    return { badge: 'badge-savings', amountClass: 'text-savings', sign: '', icon: '🐷', tone: 'savings' };
  }
  if (t.includes('ลงทุน')) {
    return { badge: 'badge-invest', amountClass: 'text-invest', sign: '', icon: '📈', tone: 'invest' };
  }
  return { badge: 'badge-neutral', amountClass: '', sign: '', icon: '🔄', tone: 'transfer' };
}

export function renderRecentHistory(container, transactions, { maxEntries = 6, title = '🕒 บิล/รายการล่าสุด (Recent History)' } = {}) {
  if (!container) return;

  const entries = buildGroupedHistory(transactions, maxEntries);
  if (entries.length === 0) {
    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${escapeHtml(title)}</h3>
        </div>
        <div class="empty-state">ยังไม่มีรายการบันทึกในระบบ</div>
      </div>
    `;
    return;
  }

  const itemsHtml = entries
    .map((entry) => {
      const style = getTypeStyle(entry.type);

      if (entry.isBill) {
        const shopTitle = entry.shop
          ? `🧾 บิล ${entry.shop} (${entry.items.length} รายการ)`
          : `🧾 บิลรวม ${entry.items.length} รายการ`;
        const discBadge =
          entry.discount > 0
            ? `<span class="badge badge-income">ลด ฿${entry.discount.toFixed(2)}</span>`
            : '';

        const subHtml = entry.items
          .map((it) => {
            const origHtml =
              Math.abs(it.orig - it.net) >= 0.01
                ? `<span class="tx-subitem-orig">${formatCurrency(it.orig)}</span>`
                : '';
            const label = it.note ? `${it.category} — ${it.note}` : it.category;
            return `
              <div class="tx-subitem-row">
                <span>• ${escapeHtml(label)}</span>
                <span class="mono">${origHtml}<strong>${formatCurrency(it.net)}</strong></span>
              </div>
            `;
          })
          .join('');

        return `
          <article class="tx-item">
            <div class="tx-item-top">
              <span class="tx-avatar tone-${style.tone}" aria-hidden="true">🧾</span>
              <div class="tx-item-body">
                <div class="tx-item-title">${escapeHtml(shopTitle)}</div>
                <div class="tx-item-meta">
                  <span class="badge ${style.badge}">${escapeHtml(entry.type)}</span>
                  <span>${escapeHtml(entry.wallet)}</span>
                  <span>• ${escapeHtml(entry.date)}</span>
                  ${discBadge}
                </div>
              </div>
              <div class="tx-item-amount ${style.amountClass}">
                ${style.sign}${formatCurrency(entry.netTotal)}
              </div>
            </div>
            <div class="tx-subitems">${subHtml}</div>
          </article>
        `;
      }

      return `
        <article class="tx-item">
          <div class="tx-item-top">
            <span class="tx-avatar tone-${style.tone}" aria-hidden="true">${style.icon}</span>
            <div class="tx-item-body">
              <div class="tx-item-title">${escapeHtml(entry.category || entry.type)}</div>
              <div class="tx-item-meta">
                <span class="badge ${style.badge}">${escapeHtml(entry.type)}</span>
                <span>${escapeHtml(entry.wallet)}</span>
                <span>• ${escapeHtml(entry.date)}</span>
                ${entry.note ? `<span>• ${escapeHtml(entry.note)}</span>` : ''}
              </div>
            </div>
            <div class="tx-item-amount ${style.amountClass}">
              ${style.sign}${formatCurrency(entry.netTotal)}
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">${escapeHtml(title)}</h3>
          <p class="card-subtitle">รวมรายการที่มีรหัสบิลเดียวกันเป็นก้อนเดียว เทียบยอดตัดบัญชีธนาคารได้ทันที</p>
        </div>
      </div>
      <div class="tx-list">${itemsHtml}</div>
    </div>
  `;
}
