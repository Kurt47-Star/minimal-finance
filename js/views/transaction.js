/**
 * View 1: Transaction Entry (`js/views/transaction.js`)
 * Supports QuickAdds, Single & Multi-Item Receipt, Transfers, Savings (Deposit/Withdraw/Loan/Repay),
 * Investments, persisted Category/Sub-category sorting, Smart Note suggestions, and Bill-Grouped Recent History.
 */

import { store } from '../state/store.js';
import {
  SORT_MODES,
  getQuickNoteSuggestionsWithStats,
  getSortedCategories,
} from '../services/smartHelpers.js';
import { prorateDiscount } from '../services/billCodec.js';
import { escapeHtml, formatCurrency, getNowBangkok, normalizeTimeStr, shiftDateStr } from '../services/formatters.js';
import { createMultiItemState, renderMultiItemBuilder } from '../components/multiItemBuilder.js';
import { renderGoalAllocator, resolveAllocations } from '../components/goalAllocator.js';
import { renderRecentHistory } from '../components/recentHistory.js';
import { showToast, showTransactionSuccessModal } from '../components/modal.js';

const TX_TYPES = [
  { key: '💸 รายจ่าย', label: '💸 รายจ่าย', sheetType: 'รายจ่าย' },
  { key: '📥 รายรับ', label: '📥 รายรับ', sheetType: 'รายรับ' },
  { key: '🔄 โอนย้ายกระเป๋า', label: '🔄 โอนย้าย', sheetType: 'โอนย้ายกระเป๋า' },
  { key: '🐷 เงินออม', label: '🐷 เงินออม', sheetType: 'เงินออม' },
  { key: '📈 เงินลงทุน', label: '📈 ลงทุน', sheetType: 'เงินลงทุน' },
];

const SAVINGS_ACTIONS = [
  { value: 'เงินออม', label: '📥 ฝากเงินออม' },
  { value: 'ถอนเงินออม', label: '🔓 ถอนเงินออม' },
  { value: 'กู้เงินออม', label: '🏦 กู้เงินออม' },
  { value: 'คืนเงินกู้ออม', label: '♻️ คืนเงินกู้ออม' },
];

export function createTransactionView() {
  const now = getNowBangkok();
  const local = {
    txTypeKey: '💸 รายจ่าย',
    entryStyle: 'single', // 'single' | 'multi'
    wallet: '',
    fromWallet: '',
    toWallet: '',
    savingsAction: 'เงินออม',
    allocState: { mode: 'single', singleGoal: '', splits: [] },
    mainCat: '',
    subCat: '',
    amount: '',
    note: '',
    dateMode: 'today', // 'today' | 'yesterday' | 'custom'
    customDate: now.dateStr,
    timeMode: 'now', // 'now' | 'custom'
    customTime: now.timeShort,
    multiState: null,
    submitting: false,
  };

  function getCategoryMapForType(state, typeKey) {
    const dict = state.categoryDict || {};
    const map = dict[typeKey];
    if (map && Object.keys(map).length > 0) return map;
    return { ทั่วไป: ['ทั่วไป'] };
  }

  function render(container, state) {
    const wallets = state.wallets || [];
    if (!local.wallet || !wallets.includes(local.wallet)) local.wallet = wallets[0] || '';
    if (!local.fromWallet || !wallets.includes(local.fromWallet)) local.fromWallet = wallets[0] || '';
    const toOptions = wallets.length > 1 ? wallets.filter((w) => w !== local.fromWallet) : wallets;
    if (!local.toWallet || !toOptions.includes(local.toWallet)) local.toWallet = toOptions[0] || '';

    const isTransfer = local.txTypeKey === '🔄 โอนย้ายกระเป๋า';
    const isSavings = local.txTypeKey === '🐷 เงินออม';
    const supportsMulti = !isTransfer && !isSavings;
    if (!supportsMulti) local.entryStyle = 'single';

    const catSubMap = getCategoryMapForType(state, local.txTypeKey);
    const sortedMains = getSortedCategories(
      state.transactions,
      Object.keys(catSubMap),
      state.categorySort
    );
    if (!sortedMains.includes(local.mainCat)) local.mainCat = sortedMains[0];

    const rawSubs = catSubMap[local.mainCat]?.length ? catSubMap[local.mainCat] : ['ทั่วไป'];
    const sortedSubs = getSortedCategories(state.transactions, rawSubs, state.categorySort, {
      isSub: true,
      parentCat: local.mainCat,
    });
    if (!sortedSubs.includes(local.subCat)) local.subCat = sortedSubs[0];

    if (!local.multiState) {
      local.multiState = createMultiItemState(sortedMains, catSubMap);
    }

    const noteMainKey = isTransfer
      ? 'โอนย้ายระหว่างกระเป๋า'
      : isSavings
      ? 'บริหารเงินออม'
      : local.mainCat;
    const noteSubKey = isTransfer
      ? `เข้า ${local.toWallet}`
      : isSavings
      ? local.savingsAction
      : local.subCat;

    const noteSuggestions = getQuickNoteSuggestionsWithStats(
      state.transactions,
      noteMainKey,
      noteSubKey,
      { learnedNotes: state.learnedQuickNotes, limit: 10 }
    );
    const knownNoteSet = new Set(noteSuggestions.map((s) => s.note.toLowerCase()));
    const isNewCustomNote = (val) => {
      const clean = String(val || '').trim();
      return clean.length > 0 && !knownNoteSet.has(clean.toLowerCase());
    };

    const nowBkk = getNowBangkok();
    const displayDate =
      local.dateMode === 'yesterday'
        ? shiftDateStr(nowBkk.dateStr, -1)
        : local.dateMode === 'custom' && local.customDate
        ? local.customDate
        : nowBkk.dateStr;
    const displayTime =
      local.timeMode === 'custom' && local.customTime ? local.customTime : nowBkk.timeShort;

    const quickAddsHtml =
      state.quickAdds.length > 0
        ? `
      <div class="card card-compact">
        <div class="row-between" style="margin-bottom:10px;">
          <h2 class="card-title" style="font-size:14.5px;">⚡ Quick Add (บันทึกด่วน 1 คลิก)</h2>
          <span class="form-hint">ตัดจาก ${escapeHtml(local.wallet)}</span>
        </div>
        <div class="quick-add-grid">
          ${state.quickAdds
            .map(
              (qa, idx) => `
            <button type="button" class="quick-add-btn" data-qa-idx="${idx}" ${local.submitting ? 'disabled' : ''}>
              <span class="qa-title">${escapeHtml(qa.label)}</span>
              <span class="qa-meta">
                <span>${escapeHtml(qa.type)}</span>
                <strong class="mono">${formatCurrency(qa.amount, 0)}</strong>
              </span>
            </button>
          `
            )
            .join('')}
        </div>
      </div>
    `
        : '';

    container.innerHTML = `
      <div class="grid-tx-desktop">
        <div class="stack-md">
          ${quickAddsHtml}

          <section class="card" aria-label="New Transaction Form">
            <div class="card-header">
              <div>
                <h1 class="card-title" style="font-size:18px;">✨ บันทึกรายการใหม่ (New Transaction)</h1>
                <p class="card-subtitle">รองรับรายรับ รายจ่าย โอนกระเป๋า เงินออม เงินลงทุน และบิลรวมหลายรายการพร้อมส่วนลดเฉลี่ย</p>
              </div>
            </div>

            <div class="stack-md">
              <!-- Transaction Type -->
              <div class="form-group">
                <label class="form-label">ประเภทรายการ (Type)</label>
                <div class="segmented segmented-full" id="tx-type-seg">
                  ${TX_TYPES.map(
                    (t) =>
                      `<button type="button" class="seg-btn ${t.key === local.txTypeKey ? 'active' : ''}" data-type="${escapeHtml(t.key)}">${escapeHtml(t.label)}</button>`
                  ).join('')}
                </div>
              </div>

              <!-- Wallet(s) -->
              ${
                isTransfer
                  ? `
                <div class="grid-2">
                  <div class="form-group">
                    <label class="form-label" for="tx-from-wallet">โอนออกจาก (From Wallet)</label>
                    <select id="tx-from-wallet" class="select">
                      ${wallets.map((w) => `<option value="${escapeHtml(w)}" ${w === local.fromWallet ? 'selected' : ''}>${escapeHtml(w)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="tx-to-wallet">เข้ากระเป๋า (To Wallet)</label>
                    <select id="tx-to-wallet" class="select">
                      ${toOptions.map((w) => `<option value="${escapeHtml(w)}" ${w === local.toWallet ? 'selected' : ''}>${escapeHtml(w)}</option>`).join('')}
                    </select>
                  </div>
                </div>
              `
                  : `
                <div class="grid-2">
                  <div class="form-group">
                    <label class="form-label" for="tx-wallet">กระเป๋าเงิน (Wallet)</label>
                    <select id="tx-wallet" class="select">
                      ${wallets.map((w) => `<option value="${escapeHtml(w)}" ${w === local.wallet ? 'selected' : ''}>${escapeHtml(w)}</option>`).join('')}
                    </select>
                  </div>

                  ${
                    supportsMulti
                      ? `
                    <div class="form-group">
                      <label class="form-label">รูปแบบการบันทึก</label>
                      <div class="segmented segmented-full" id="tx-style-seg">
                        <button type="button" class="seg-btn ${local.entryStyle === 'single' ? 'active' : ''}" data-style="single">📝 รายการเดียว</button>
                        <button type="button" class="seg-btn ${local.entryStyle === 'multi' ? 'active' : ''}" data-style="multi">🧾 หลายรายการ (1 บิล)</button>
                      </div>
                    </div>
                  `
                      : `
                    <div class="form-group">
                      <label class="form-label" for="tx-sav-action">การดำเนินการเงินออม</label>
                      <select id="tx-sav-action" class="select">
                        ${SAVINGS_ACTIONS.map(
                          (a) =>
                            `<option value="${escapeHtml(a.value)}" ${a.value === local.savingsAction ? 'selected' : ''}>${escapeHtml(a.label)}</option>`
                        ).join('')}
                      </select>
                    </div>
                  `
                  }
                </div>
              `
              }

              <!-- Category Sorting Control (persisted across reloads) -->
              ${
                !isTransfer && !isSavings
                  ? `
                <div class="row-between" style="padding:8px 12px; background:var(--bg-surface-subtle); border-radius:10px;">
                  <span style="font-size:12.5px; font-weight:600; color:var(--text-secondary);">🔀 เรียงหมวดหมู่ตาม:</span>
                  <div class="segmented" id="tx-sort-seg">
                    ${SORT_MODES.map(
                      (m) =>
                        `<button type="button" class="seg-btn ${state.categorySort === m.id ? 'active' : ''}" data-sort="${m.id}">${escapeHtml(m.label)}</button>`
                    ).join('')}
                  </div>
                </div>
              `
                  : ''
              }

              <!-- Date & Time Controls (Directly visible & editable + 1-click shortcuts) -->
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label" for="tx-custom-date">
                    <span>📅 วันที่ทำรายการ (Date)</span>
                    <span style="display:inline-flex; gap:4px;">
                      <button type="button" class="chip" id="btn-date-today" style="padding:2px 8px; font-size:11px; ${local.dateMode === 'today' ? 'border-color:var(--accent-primary); color:var(--accent-primary);' : ''}">วันนี้</button>
                      <button type="button" class="chip" id="btn-date-yesterday" style="padding:2px 8px; font-size:11px; ${local.dateMode === 'yesterday' ? 'border-color:var(--accent-primary); color:var(--accent-primary);' : ''}">เมื่อวาน</button>
                    </span>
                  </label>
                  <input id="tx-custom-date" type="date" class="input mono" value="${escapeHtml(displayDate)}" />
                </div>

                <div class="form-group">
                  <label class="form-label" for="tx-custom-time">
                    <span>⏰ เวลาที่ทำรายการ (Time)</span>
                    <button type="button" class="chip" id="btn-time-now" style="padding:2px 8px; font-size:11px; ${local.timeMode === 'now' ? 'border-color:var(--accent-primary); color:var(--accent-primary);' : ''}">⏱️ ตอนนี้</button>
                  </label>
                  <input id="tx-custom-time" type="time" class="input mono" value="${escapeHtml(displayTime)}" />
                </div>
              </div>

              <!-- Body: Savings / Single / Multi-Item -->
              ${
                isSavings
                  ? `
                <div class="form-group">
                  <label class="form-label" for="tx-amount">จำนวนเงิน (THB)</label>
                  <input id="tx-amount" type="number" step="0.01" min="0" class="input input-amount" placeholder="0.00" value="${escapeHtml(local.amount)}" />
                </div>
                <div id="goal-allocator-root"></div>
                ${
                  noteSuggestions.length > 0
                    ? `
                  <div class="form-group">
                    <span class="form-label">⚡ Quick Notes (รายละเอียดที่ใช้บ่อย — คลิกเพื่อใส่ทันที)</span>
                    <div class="chip-list" id="tx-note-chips">
                      ${noteSuggestions
                        .slice(0, 8)
                        .map(
                          (s) =>
                            `<button type="button" class="chip ${local.note === s.note ? 'active' : ''}" data-note="${escapeHtml(s.note)}">${escapeHtml(s.note)} <span style="opacity:0.65; font-size:11px;">×${s.count}</span></button>`
                        )
                        .join('')}
                    </div>
                  </div>
                `
                    : ''
                }
                <div class="form-group">
                  <label class="form-label" for="tx-note">รายละเอียด (Note)</label>
                  <input id="tx-note" type="text" class="input" list="tx-note-datalist" placeholder="พิมพ์รายละเอียดใหม่ (ระบบจะจำไว้แนะนำในครั้งถัดไปอัตโนมัติ)..." value="${escapeHtml(local.note)}" />
                  <datalist id="tx-note-datalist">
                    ${noteSuggestions.map((s) => `<option value="${escapeHtml(s.note)}"></option>`).join('')}
                  </datalist>
                  <div id="tx-note-auto-hint" class="form-hint" style="color:var(--accent-primary); ${isNewCustomNote(local.note) ? '' : 'display:none;'}">
                    ✨ รายละเอียดใหม่ — ระบบจะบันทึกเป็น Quick Note ให้อัตโนมัติเมื่อกดบันทึก เพื่อแสดงแนะนำในครั้งถัดไป
                  </div>
                </div>
              `
                  : local.entryStyle === 'multi'
                  ? `
                <div id="multi-item-root"></div>
              `
                  : `
                ${
                  !isTransfer
                    ? `
                  <div class="grid-2">
                    <div class="form-group">
                      <label class="form-label" for="tx-main-cat">หมวดหมู่หลัก (Category)</label>
                      <select id="tx-main-cat" class="select">
                        ${sortedMains.map((m) => `<option value="${escapeHtml(m)}" ${m === local.mainCat ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('')}
                      </select>
                    </div>
                    <div class="form-group">
                      <label class="form-label" for="tx-sub-cat">หมวดหมู่ย่อย (Sub-category)</label>
                      <select id="tx-sub-cat" class="select">
                        ${sortedSubs.map((s) => `<option value="${escapeHtml(s)}" ${s === local.subCat ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
                      </select>
                    </div>
                  </div>
                `
                    : ''
                }

                <div class="form-group">
                  <label class="form-label" for="tx-amount">จำนวนเงิน (THB)</label>
                  <input id="tx-amount" type="number" step="0.01" min="0" class="input input-amount" placeholder="0.00" value="${escapeHtml(local.amount)}" />
                </div>

                ${
                  noteSuggestions.length > 0
                    ? `
                  <div class="form-group">
                    <span class="form-label">⚡ Quick Notes (รายละเอียดที่ใช้บ่อยที่สุด — คลิกเลือกได้เลย)</span>
                    <div class="chip-list" id="tx-note-chips">
                      ${noteSuggestions
                        .slice(0, 8)
                        .map(
                          (s) =>
                            `<button type="button" class="chip ${local.note === s.note ? 'active' : ''}" data-note="${escapeHtml(s.note)}" style="${local.note === s.note ? 'border-color:var(--accent-primary); background:var(--accent-primary-soft); color:var(--accent-primary);' : ''}">${escapeHtml(s.note)} <span style="opacity:0.65; font-size:11px;">×${s.count}</span></button>`
                        )
                        .join('')}
                    </div>
                  </div>
                `
                    : ''
                }

                <div class="form-group">
                  <label class="form-label" for="tx-note">รายละเอียด (Note)</label>
                  <input id="tx-note" type="text" class="input" list="tx-note-datalist" placeholder="คลิก Quick Note ด้านบน หรือพิมพ์รายละเอียดใหม่ (บันทึกจำให้อัตโนมัติ)..." value="${escapeHtml(local.note)}" />
                  <datalist id="tx-note-datalist">
                    ${noteSuggestions.map((s) => `<option value="${escapeHtml(s.note)}"></option>`).join('')}
                  </datalist>
                  <div id="tx-note-auto-hint" class="form-hint" style="color:var(--accent-primary); ${isNewCustomNote(local.note) ? '' : 'display:none;'}">
                    ✨ รายละเอียดใหม่ — ระบบจะบันทึกเป็น Quick Note ให้อัตโนมัติเมื่อกดบันทึก เพื่อแสดงแนะนำในครั้งถัดไป
                  </div>
                </div>
              `
              }

              <button type="button" id="btn-save-tx" class="btn btn-primary btn-lg btn-block" ${local.submitting ? 'disabled' : ''}>
                ${local.submitting ? '⏳ กำลังบันทึก...' : local.entryStyle === 'multi' ? '🧾 บันทึกบิลรวม (Save Multi-Item Receipt)' : '💾 บันทึกรายการ (Save Transaction)'}
              </button>
            </div>
          </section>
        </div>

        <aside id="recent-history-root"></aside>
      </div>
    `;

    // Mount sub-components
    renderRecentHistory(container.querySelector('#recent-history-root'), state.transactions, {
      maxEntries: 6,
    });

    if (isSavings) {
      const gaRoot = container.querySelector('#goal-allocator-root');
      const isWithdraw = local.savingsAction === 'ถอนเงินออม' || local.savingsAction === 'กู้เงินออม';
      renderGoalAllocator(gaRoot, {
        goals: state.goals,
        totalSavingsPool: state.savingsMetrics.netFlow,
        outstandingLoan: state.savingsMetrics.outstandingLoan,
        isWithdraw,
        allocState: local.allocState,
        amount: local.amount,
        onChange: () => render(container, store.getState()),
      });
    } else if (local.entryStyle === 'multi') {
      renderMultiItemBuilder(container.querySelector('#multi-item-root'), {
        state: local.multiState,
        transactions: state.transactions,
        learnedQuickNotes: state.learnedQuickNotes,
        catSubMap,
        sortMode: state.categorySort,
        onChange: (needsFullRerender) => {
          if (needsFullRerender) render(container, store.getState());
        },
      });
    }

    // Bind events
    container.querySelectorAll('.quick-add-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const qa = state.quickAdds[Number(btn.dataset.qaIdx)];
        if (!qa) return;
        local.submitting = true;
        render(container, store.getState());
        try {
          const ts = getNowBangkok().timestamp;
          await store.addSingleTransaction({
            timestamp: ts,
            type: qa.type,
            category: qa.category,
            amount: qa.amount,
            note: 'บันทึกด่วน (Quick Action)',
            wallet: local.wallet || wallets[0],
          });
          showTransactionSuccessModal({
            type: qa.type,
            category: qa.category,
            amount: qa.amount,
            wallet: local.wallet || wallets[0],
            note: 'บันทึกด่วน (Quick Action)',
          });
        } catch (err) {
          showToast(`บันทึกไม่สำเร็จ: ${err.message}`, 'error');
        } finally {
          local.submitting = false;
          render(container, store.getState());
        }
      });
    });

    container.querySelector('#tx-type-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      local.txTypeKey = btn.dataset.type;
      local.mainCat = '';
      local.subCat = '';
      local.multiState = null;
      render(container, store.getState());
    });

    container.querySelector('#tx-style-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      local.entryStyle = btn.dataset.style;
      render(container, store.getState());
    });

    container.querySelector('#tx-sort-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      store.setCategorySort(btn.dataset.sort);
    });

    container.querySelector('#tx-wallet')?.addEventListener('change', (e) => {
      local.wallet = e.target.value;
      render(container, store.getState());
    });

    container.querySelector('#tx-from-wallet')?.addEventListener('change', (e) => {
      local.fromWallet = e.target.value;
      render(container, store.getState());
    });

    container.querySelector('#tx-to-wallet')?.addEventListener('change', (e) => {
      local.toWallet = e.target.value;
    });

    container.querySelector('#tx-sav-action')?.addEventListener('change', (e) => {
      local.savingsAction = e.target.value;
      local.allocState.singleGoal = '';
      local.allocState.splits = [];
      render(container, store.getState());
    });

    container.querySelector('#btn-date-today')?.addEventListener('click', () => {
      local.dateMode = 'today';
      local.customDate = getNowBangkok().dateStr;
      render(container, store.getState());
    });

    container.querySelector('#btn-date-yesterday')?.addEventListener('click', () => {
      local.dateMode = 'yesterday';
      local.customDate = shiftDateStr(getNowBangkok().dateStr, -1);
      render(container, store.getState());
    });

    container.querySelector('#tx-custom-date')?.addEventListener('change', (e) => {
      local.dateMode = 'custom';
      local.customDate = e.target.value;
    });

    container.querySelector('#btn-time-now')?.addEventListener('click', () => {
      local.timeMode = 'now';
      local.customTime = getNowBangkok().timeShort;
      render(container, store.getState());
    });

    container.querySelector('#tx-custom-time')?.addEventListener('change', (e) => {
      local.timeMode = 'custom';
      local.customTime = e.target.value;
    });

    container.querySelector('#tx-main-cat')?.addEventListener('change', (e) => {
      local.mainCat = e.target.value;
      local.subCat = '';
      render(container, store.getState());
    });

    container.querySelector('#tx-sub-cat')?.addEventListener('change', (e) => {
      local.subCat = e.target.value;
      render(container, store.getState());
    });

    container.querySelector('#tx-amount')?.addEventListener('input', (e) => {
      local.amount = e.target.value;
    });

    container.querySelector('#tx-note')?.addEventListener('input', (e) => {
      local.note = e.target.value;
      const hint = container.querySelector('#tx-note-auto-hint');
      if (hint) {
        hint.style.display = isNewCustomNote(local.note) ? '' : 'none';
      }
    });

    container.querySelector('#tx-note-chips')?.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      local.note = chip.dataset.note;
      const input = container.querySelector('#tx-note');
      if (input) input.value = local.note;
      const hint = container.querySelector('#tx-note-auto-hint');
      if (hint) hint.style.display = 'none';
    });

    container.querySelector('#btn-save-tx')?.addEventListener('click', async () => {
      await handleSave(container);
    });
  }

  function resolveTimestamp() {
    const nowBkk = getNowBangkok();
    let dateStr = nowBkk.dateStr;
    if (local.dateMode === 'yesterday') dateStr = shiftDateStr(nowBkk.dateStr, -1);
    else if (local.dateMode === 'custom' && local.customDate) dateStr = local.customDate;

    const timeStr =
      local.timeMode === 'now'
        ? nowBkk.timeStr
        : normalizeTimeStr(local.customTime, nowBkk.timeStr);

    return `${dateStr} ${timeStr}`;
  }

  async function handleSave(container) {
    const typeMeta = TX_TYPES.find((t) => t.key === local.txTypeKey) || TX_TYPES[0];
    const timestamp = resolveTimestamp();
    const isTransfer = local.txTypeKey === '🔄 โอนย้ายกระเป๋า';
    const isSavings = local.txTypeKey === '🐷 เงินออม';

    // Validate before lock
    if (local.entryStyle === 'multi' && !isTransfer && !isSavings) {
      const validItems = (local.multiState?.items || [])
        .map((it) => ({ ...it, price: Number(it.price) || 0 }))
        .filter((it) => it.price > 0);

      if (validItems.length === 0) {
        showToast('กรุณากรอกราคาอย่างน้อย 1 รายการในบิล', 'warning');
        return;
      }
      const calc = prorateDiscount(
        validItems.map((it) => it.price),
        local.multiState.discount
      );
      if (calc.netTotal <= 0) {
        showToast('ยอดสุทธิหลังหักส่วนลดต้องมากกว่า 0 บาท', 'warning');
        return;
      }

      local.submitting = true;
      render(container, store.getState());
      try {
        const res = await store.addMultiItemBill({
          timestamp,
          type: typeMeta.sheetType,
          wallet: local.wallet,
          shop: local.multiState.shop,
          discount: local.multiState.discount,
          items: validItems,
        });
        local.multiState = null;
        showTransactionSuccessModal({
          type: typeMeta.sheetType,
          category: `🧾 บิลรวม ${res.count} รายการ`,
          amount: res.netTotal,
          wallet: local.wallet,
          note: `Bill ID: ${res.billId}`,
          metaLine: `ราคาป้าย ${formatCurrency(res.subtotal)} | ส่วนลด ${formatCurrency(res.discount)}`,
        });
      } catch (err) {
        showToast(`บันทึกบิลไม่สำเร็จ: ${err.message}`, 'error');
      } finally {
        local.submitting = false;
        render(container, store.getState());
      }
      return;
    }

    const numAmt = Number(local.amount);
    if (!Number.isFinite(numAmt) || numAmt <= 0) {
      showToast('กรุณาระบุจำนวนเงินมากกว่า 0 บาท', 'warning');
      return;
    }

    if (isSavings) {
      const allocRes = resolveAllocations(local.allocState, numAmt);
      if (!allocRes.ok) {
        showToast(allocRes.error, 'warning');
        return;
      }
      local.submitting = true;
      render(container, store.getState());
      try {
        await store.addSavingsTransaction({
          timestamp,
          actionType: local.savingsAction,
          wallet: local.wallet,
          amount: numAmt,
          note: local.note,
          allocations: allocRes.allocations,
        });
        const savedNote = local.note;
        local.amount = '';
        local.note = '';
        showTransactionSuccessModal({
          type: local.savingsAction,
          category:
            allocRes.allocations.length > 1
              ? `บริหารเงินออม (แบ่ง ${allocRes.allocations.length} เป้าหมาย)`
              : `บริหารเงินออม: ${allocRes.allocations[0].goalName}`,
          amount: numAmt,
          wallet: local.wallet,
          note: savedNote,
        });
      } catch (err) {
        showToast(`บันทึกเงินออมไม่สำเร็จ: ${err.message}`, 'error');
      } finally {
        local.submitting = false;
        render(container, store.getState());
      }
      return;
    }

    // Standard single transaction or wallet transfer
    const walletToSave = isTransfer ? local.fromWallet : local.wallet;
    const fullCat = isTransfer
      ? `โอนย้ายระหว่างกระเป๋า: เข้า ${local.toWallet}`
      : local.subCat && local.subCat !== 'ทั่วไป'
      ? `${local.mainCat}: ${local.subCat}`
      : local.mainCat;

    local.submitting = true;
    render(container, store.getState());
    try {
      await store.addSingleTransaction({
        timestamp,
        type: typeMeta.sheetType,
        category: fullCat,
        amount: numAmt,
        note: local.note,
        wallet: walletToSave,
      });
      const savedNote = local.note;
      local.amount = '';
      local.note = '';
      showTransactionSuccessModal({
        type: typeMeta.sheetType,
        category: fullCat,
        amount: numAmt,
        wallet: walletToSave,
        note: savedNote,
      });
    } catch (err) {
      showToast(`บันทึกรายการไม่สำเร็จ: ${err.message}`, 'error');
    } finally {
      local.submitting = false;
      render(container, store.getState());
    }
  }

  return { render, unmount: () => {} };
}
