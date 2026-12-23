/**
 * One Write Queue Tray & Mobile Bottom Sheet (`js/components/oneWriteTray.js`)
 *
 * Displays queued draft transactions (single items, transfers, savings, and multi-item receipts),
 * live wallet balance Before -> After preview, edit/duplicate/delete actions, and 1-Write commit.
 */

import { prorateDiscount } from '../services/billCodec.js';
import {
  getQueueEntryAmount,
  previewQueueBalanceImpact,
} from '../services/oneWriteQueue.js';
import { escapeHtml, formatCurrency } from '../services/formatters.js';

function getQueueCardStyle(entry) {
  if (entry.kind === 'transfer') {
    return { icon: '🔄', tone: 'transfer', amountClass: '', sign: '', badge: 'โอนย้าย' };
  }
  if (entry.kind === 'savings') {
    const isOut = entry.actionType === 'ถอนเงินออม' || entry.actionType === 'กู้เงินออม';
    return {
      icon: '🐷',
      tone: 'savings',
      amountClass: 'text-savings',
      sign: isOut ? '-' : '+',
      badge: entry.actionType || 'เงินออม',
    };
  }
  const sheetType = String(entry.sheetType || entry.typeKey || '');
  if (sheetType.includes('รายรับ')) {
    return { icon: '📥', tone: 'income', amountClass: 'text-income', sign: '+', badge: 'รายรับ' };
  }
  if (sheetType.includes('ลงทุน')) {
    return { icon: '📈', tone: 'invest', amountClass: 'text-invest', sign: '', badge: 'ลงทุน' };
  }
  return {
    icon: entry.kind === 'multi' ? '🧾' : '💸',
    tone: 'expense',
    amountClass: 'text-expense',
    sign: '-',
    badge: entry.kind === 'multi' ? 'บิลรวม' : 'รายจ่าย',
  };
}

function renderQueueCard(entry, editingId) {
  const style = getQueueCardStyle(entry);
  const netAmt = getQueueEntryAmount(entry);
  const isEditing = editingId && editingId === entry.id;
  const aiBadge = entry.source === 'ai' ? `<span class="badge badge-savings">🤖 AI</span>` : '';
  const timeShort = String(entry.timestamp || '').slice(0, 16);

  let title = '';
  let subtitleParts = [];
  let subItemsHtml = '';

  if (entry.kind === 'multi') {
    const items = entry.items || [];
    const { netItems, discount } = prorateDiscount(
      items.map((it) => Math.max(0, Number(it.price) || 0)),
      entry.discount || 0
    );
    title = entry.shop
      ? `บิล ${entry.shop} (${items.length} รายการ)`
      : `บิลรวม ${items.length} รายการ`;
    subtitleParts = [entry.wallet, timeShort];
    if (discount > 0) subtitleParts.push(`ลด ${formatCurrency(discount)}`);

    subItemsHtml = `
      <div class="tx-subitems">
        ${items
          .map((it, idx) => {
            const catLabel =
              it.subCat && it.subCat !== 'ทั่วไป' ? `${it.mainCat}: ${it.subCat}` : it.mainCat;
            const desc = it.note ? `${catLabel} — ${it.note}` : catLabel;
            const orig = Number(it.price) || 0;
            const net = netItems[idx] ?? orig;
            const origSpan =
              Math.abs(orig - net) >= 0.01
                ? `<span class="tx-subitem-orig">${formatCurrency(orig)}</span>`
                : '';
            return `
              <div class="tx-subitem-row">
                <span>• ${escapeHtml(desc)}</span>
                <span class="mono">${origSpan}<strong>${formatCurrency(net)}</strong></span>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  } else if (entry.kind === 'transfer') {
    title = `โอน: ${entry.fromWallet} → ${entry.toWallet}`;
    subtitleParts = [timeShort];
    if (entry.note) subtitleParts.push(entry.note);
  } else if (entry.kind === 'savings') {
    const allocs = entry.allocations || [];
    const goalText =
      allocs.length > 1
        ? `แบ่ง ${allocs.length} เป้าหมาย`
        : allocs[0]?.goalName || 'เงินออมทั่วไป';
    title = `${entry.actionType || 'เงินออม'}: ${goalText}`;
    subtitleParts = [entry.wallet, timeShort];
    if (entry.note) subtitleParts.push(entry.note);
  } else {
    title = entry.category
      ? entry.category
      : entry.subCat && entry.subCat !== 'ทั่วไป'
      ? `${entry.mainCat}: ${entry.subCat}`
      : entry.mainCat || 'ทั่วไป';
    subtitleParts = [entry.wallet, timeShort];
    if (entry.note) subtitleParts.push(entry.note);
  }

  return `
    <article class="ow-card ${isEditing ? 'is-editing' : ''}" data-ow-id="${escapeHtml(entry.id)}">
      <div class="tx-item-top">
        <span class="tx-avatar tone-${style.tone}" aria-hidden="true">${style.icon}</span>
        <div class="tx-item-body">
          <div class="tx-item-title">${escapeHtml(title)}</div>
          <div class="tx-item-meta">
            ${aiBadge}
            <span>${escapeHtml(subtitleParts.filter(Boolean).join(' • '))}</span>
          </div>
        </div>
        <div class="tx-item-amount ${style.amountClass}">
          ${style.sign}${formatCurrency(netAmt)}
        </div>
      </div>
      ${subItemsHtml}
      <div class="ow-card-actions">
        ${isEditing ? `<span class="badge badge-warning">✏️ กำลังแก้ไข</span>` : ''}
        <button type="button" class="ow-act-btn" data-ow-action="edit" data-ow-id="${escapeHtml(entry.id)}" title="ดึงกลับขึ้นฟอร์มเพื่อแก้ไข">✏️ แก้ไข</button>
        <button type="button" class="ow-act-btn" data-ow-action="duplicate" data-ow-id="${escapeHtml(entry.id)}" title="ทำซ้ำรายการนี้">📋 ซ้ำ</button>
        <button type="button" class="ow-act-btn is-danger" data-ow-action="remove" data-ow-id="${escapeHtml(entry.id)}" title="ลบออกจากคิว">🗑️ ลบ</button>
      </div>
    </article>
  `;
}

function buildQueueBodyHtml(state, { editingId = null } = {}) {
  const queue = state.oneWriteQueue || [];
  const preview = previewQueueBalanceImpact(
    queue,
    state.wallets,
    state.walletBalances,
    state.netWealth
  );

  if (queue.length === 0) {
    return `
      <div class="ow-empty">
        <div class="ow-empty-ico">📦</div>
        <div class="ow-empty-title">คิว One Write ยังว่างอยู่</div>
        <p class="ow-empty-sub">กรอกรายการด้านซ้าย กด Quick Add รัว ๆ หรือให้ 🤖 AI แตกข้อความลงคิว แล้วค่อยเขียนลง Google Sheets ทีเดียว</p>
      </div>
    `;
  }

  const walletImpactHtml =
    preview.changedWallets.length > 0
      ? `
      <div class="ow-impact-box">
        <div class="ow-impact-head">
          <span>💳 ยอดกระเป๋าเงินจำลอง (ก่อน → หลังส่ง)</span>
          <span class="mono" style="font-weight:700;">Net ${formatCurrency(preview.netAfter)}</span>
        </div>
        <div class="ow-impact-grid">
          ${preview.changedWallets
            .map((d) => {
              const sign = d.delta > 0 ? '+' : '';
              const cls = d.delta > 0 ? 'text-income' : 'text-expense';
              return `
                <div class="ow-impact-row">
                  <span class="ow-impact-wallet">${escapeHtml(d.wallet)}</span>
                  <span class="mono ow-impact-vals">
                    <span class="text-muted">${formatCurrency(d.before)}</span>
                    <span>→</span>
                    <strong>${formatCurrency(d.after)}</strong>
                    <span class="${cls}">(${sign}${formatCurrency(d.delta)})</span>
                  </span>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `
      : '';

  const summaryPills = [
    preview.stats.totalExpense > 0
      ? `<span class="badge badge-expense mono">จ่าย -${formatCurrency(preview.stats.totalExpense)}</span>`
      : '',
    preview.stats.totalIncome > 0
      ? `<span class="badge badge-income mono">รับ +${formatCurrency(preview.stats.totalIncome)}</span>`
      : '',
    preview.stats.totalSavings !== 0
      ? `<span class="badge badge-savings mono">ออม ${preview.stats.totalSavings > 0 ? '+' : ''}${formatCurrency(preview.stats.totalSavings)}</span>`
      : '',
    preview.stats.totalInvest > 0
      ? `<span class="badge badge-invest mono">ลงทุน ${formatCurrency(preview.stats.totalInvest)}</span>`
      : '',
  ]
    .filter(Boolean)
    .join('');

  return `
    <div class="ow-summary-strip">
      <div class="row-wrap" style="gap:6px;">
        <span class="badge badge-neutral"><strong>${preview.stats.entryCount}</strong> รายการ (${preview.stats.rowCount} แถว)</span>
        ${summaryPills}
      </div>
      <button type="button" class="btn btn-ghost btn-sm" data-ow-action="clear" ${state.committingQueue ? 'disabled' : ''}>ล้างคิว</button>
    </div>

    ${walletImpactHtml}

    <div class="ow-list">
      ${queue.map((entry) => renderQueueCard(entry, editingId)).join('')}
    </div>

    <div class="ow-commit-bar">
      <button type="button" class="btn btn-primary btn-lg ow-commit-main" data-ow-action="commit" ${state.committingQueue ? 'disabled' : ''}>
        ${
          state.committingQueue
            ? '⏳ กำลังเขียนลง Sheets...'
            : `☁️ ส่งทั้งหมดลง Sheets (${preview.stats.rowCount} แถวใน 1 Write)`
        }
      </button>
      <button type="button" class="btn btn-ghost btn-sm ow-commit-day" data-ow-action="commit-close-day" ${state.committingQueue ? 'disabled' : ''} title="ส่งทั้งหมดลง Sheets พร้อมสรุปยอดปิดวัน">
        🌙 ส่ง & ปิดวัน
      </button>
    </div>
  `;
}

function wireQueueContainer(root, handlers) {
  if (!root) return;
  root.onclick = (e) => {
    const btn = e.target.closest('[data-ow-action]');
    if (!btn) return;
    const action = btn.dataset.owAction;
    const id = btn.dataset.owId;
    if (action === 'edit') handlers.onEdit?.(id);
    else if (action === 'duplicate') handlers.onDuplicate?.(id);
    else if (action === 'remove') handlers.onRemove?.(id);
    else if (action === 'clear') handlers.onClear?.();
    else if (action === 'commit') handlers.onCommit?.({ closeDay: false });
    else if (action === 'commit-close-day') handlers.onCommit?.({ closeDay: true });
  };
}

/**
 * Render the One Write Queue card inside the Transaction view's right column (Desktop)
 * or inline on Mobile when user wants to review directly.
 */
export function renderOneWritePanel(container, state, handlers = {}) {
  if (!container) return;
  const queue = state.oneWriteQueue || [];
  const showPanel = state.writeMode === 'one_write' || queue.length > 0;

  if (!showPanel) {
    container.innerHTML = '';
    return;
  }

  container.innerHTML = `
    <section class="card ow-panel" aria-label="One Write Queue">
      <div class="card-header" style="margin-bottom:12px;">
        <div>
          <h3 class="card-title">📦 คิวรอส่ง (One Write) ${queue.length > 0 ? `<span class="ow-count-pill">${queue.length}</span>` : ''}</h3>
          <p class="card-subtitle">เก็บในเครื่องอัตโนมัติ (ออฟไลน์ได้) ตรวจทานยอดกระเป๋าก่อนเขียนลง Sheets ทีเดียว</p>
        </div>
      </div>
      ${buildQueueBodyHtml(state, { editingId: handlers.editingId })}
    </section>
  `;

  wireQueueContainer(container, handlers);
}

/**
 * Render the global Mobile Sticky Queue Pill + Slide-up Bottom Sheet so unsent drafts
 * are always 1 tap away from any screen on mobile.
 */
export function renderOneWriteMobileDock(barEl, sheetEl, state, handlers = {}) {
  const queue = state.oneWriteQueue || [];
  const hasItems = queue.length > 0;
  document.body.classList.toggle('has-ow-queue', hasItems);

  if (barEl) {
    if (!hasItems) {
      barEl.innerHTML = '';
      barEl.classList.add('hidden');
    } else {
      const preview = previewQueueBalanceImpact(
        queue,
        state.wallets,
        state.walletBalances,
        state.netWealth
      );
      const netSign = preview.netDelta > 0 ? '+' : '';
      barEl.classList.remove('hidden');
      barEl.innerHTML = `
        <button type="button" class="ow-mobile-pill-btn" data-ow-open-sheet="1">
          <span class="ow-mobile-pill-left">
            <span class="ow-mobile-pill-badge">${preview.stats.entryCount}</span>
            <span class="ow-mobile-pill-text">
              <strong>คิวรอส่ง One Write</strong>
              <span class="mono">${preview.stats.rowCount} แถว • สุทธิ ${netSign}${formatCurrency(preview.netDelta)}</span>
            </span>
          </span>
          <span class="ow-mobile-pill-cta">ตรวจ & ส่ง ☁️</span>
        </button>
      `;
    }
  }

  if (sheetEl) {
    const bodyEl = sheetEl.querySelector('.ow-sheet-body');
    const titleEl = sheetEl.querySelector('.ow-sheet-count');
    if (titleEl) titleEl.textContent = queue.length > 0 ? `(${queue.length})` : '';
    if (bodyEl) {
      bodyEl.innerHTML = buildQueueBodyHtml(state, { editingId: handlers.editingId });
      wireQueueContainer(bodyEl, handlers);
    }
    if (!hasItems && sheetEl.classList.contains('open')) {
      sheetEl.classList.remove('open');
      document.body.classList.remove('sheet-open');
    }
  }
}
