/**
 * View 1: Transaction Entry (`js/views/transaction.js`)
 * Supports QuickAdds, Single & Multi-Item Receipt, Transfers, Savings (Deposit/Withdraw/Loan/Repay),
 * Investments, persisted Category/Sub-category sorting, Smart Note suggestions, and Bill-Grouped Recent History.
 */

import { store } from '../state/store.js';
import { sheetsClient } from '../api/sheetsClient.js';
import {
  SORT_MODES,
  getQuickNoteSuggestionsWithStats,
  getSortedCategories,
} from '../services/smartHelpers.js';
import { prorateDiscount } from '../services/billCodec.js';
import { createQueueId } from '../services/oneWriteQueue.js';
import { escapeHtml, formatCurrency, getNowBangkok, normalizeTimeStr, shiftDateStr } from '../services/formatters.js';
import { createMultiItemState, renderMultiItemBuilder } from '../components/multiItemBuilder.js';
import { renderGoalAllocator, resolveAllocations } from '../components/goalAllocator.js';
import { renderOneWritePanel } from '../components/oneWriteTray.js';
import { renderRecentHistory } from '../components/recentHistory.js';
import { showOneWriteSuccessModal, showToast, showTransactionSuccessModal } from '../components/modal.js';

const TX_TYPES = [
  { key: '💸 รายจ่าย', label: '💸 รายจ่าย', ico: '💸', text: 'รายจ่าย', tone: 'expense', sheetType: 'รายจ่าย' },
  { key: '📥 รายรับ', label: '📥 รายรับ', ico: '📥', text: 'รายรับ', tone: 'income', sheetType: 'รายรับ' },
  { key: '🔄 โอนย้ายกระเป๋า', label: '🔄 โอนย้าย', ico: '🔄', text: 'โอนย้าย', tone: 'transfer', sheetType: 'โอนย้ายกระเป๋า' },
  { key: '🐷 เงินออม', label: '🐷 เงินออม', ico: '🐷', text: 'เงินออม', tone: 'savings', sheetType: 'เงินออม' },
  { key: '📈 เงินลงทุน', label: '📈 ลงทุน', ico: '📈', text: 'ลงทุน', tone: 'invest', sheetType: 'เงินลงทุน' },
];

const SAVINGS_ACTIONS = [
  { value: 'เงินออม', label: '📥 ฝากเงินออม' },
  { value: 'ถอนเงินออม', label: '🔓 ถอนเงินออม (ถอนมาใช้เลย ไม่ต้องคืน)' },
  { value: 'กู้เงินออม', label: '🏦 กู้เงินออม (ยืมมาใช้ ต้องคืน)' },
  { value: 'คืนเงินกู้ออม', label: '♻️ คืนเงินกู้ออม (คืนยอดที่กู้ไว้)' },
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
    editingQueueId: null,
    aiBulkOpen: false,
    aiBulkText: '',
    aiBulkDate: now.dateStr,
    aiBulkLoading: false,
  };

  function loadQueueEntryIntoForm(entry) {
    if (!entry) return;
    local.editingQueueId = entry.id;
    const [dPart, tPart] = String(entry.timestamp || '').split(' ');
    if (dPart && /^\d{4}-\d{2}-\d{2}$/.test(dPart)) {
      local.dateMode = 'custom';
      local.customDate = dPart;
    }
    if (tPart && /^\d{1,2}:\d{2}/.test(tPart)) {
      local.timeMode = 'custom';
      local.customTime = tPart.slice(0, 5);
    }

    if (entry.kind === 'transfer') {
      local.txTypeKey = '🔄 โอนย้ายกระเป๋า';
      local.entryStyle = 'single';
      local.fromWallet = entry.fromWallet || entry.wallet || local.fromWallet;
      local.toWallet = entry.toWallet || local.toWallet;
      local.amount = String(entry.amount || '');
      local.note = entry.note || '';
      return;
    }

    if (entry.kind === 'savings') {
      local.txTypeKey = '🐷 เงินออม';
      local.entryStyle = 'single';
      local.wallet = entry.wallet || local.wallet;
      local.savingsAction = entry.actionType || 'เงินออม';
      local.amount = String(entry.amount || '');
      local.note = entry.note || '';
      const allocs = entry.allocations || [];
      if (allocs.length > 1) {
        local.allocState = {
          mode: 'split',
          singleGoal: '',
          splits: allocs.map((a) => ({ goalName: a.goalName, pct: a.pct })),
        };
      } else {
        local.allocState = {
          mode: 'single',
          singleGoal: allocs[0]?.goalName || '',
          splits: [],
        };
      }
      return;
    }

    if (entry.kind === 'multi') {
      local.txTypeKey = entry.typeKey || '💸 รายจ่าย';
      local.entryStyle = 'multi';
      local.wallet = entry.wallet || local.wallet;
      local.multiState = {
        shop: entry.shop || '',
        discount: Number(entry.discount) || 0,
        items: (entry.items || []).map((it) => ({
          id: it.id || createQueueId('mi'),
          mainCat: it.mainCat || 'ทั่วไป',
          subCat: it.subCat || 'ทั่วไป',
          price: String(it.price ?? ''),
          note: it.note || '',
        })),
      };
      return;
    }

    // Standard single
    local.txTypeKey = entry.typeKey || '💸 รายจ่าย';
    local.entryStyle = 'single';
    local.wallet = entry.wallet || local.wallet;
    local.mainCat = entry.mainCat || '';
    local.subCat = entry.subCat || '';
    local.amount = String(entry.amount || '');
    local.note = entry.note || '';
  }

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
      <div class="quick-add-strip" aria-label="Quick Add">
        <span style="font-size:12px; font-weight:700; color:var(--text-muted); white-space:nowrap;">⚡ บันทึกด่วน:</span>
        ${state.quickAdds
          .map(
            (qa, idx) => `
          <button type="button" class="quick-add-pill quick-add-btn" data-qa-idx="${idx}" ${local.submitting ? 'disabled' : ''} title="${escapeHtml(qa.category)} • ตัดจาก ${escapeHtml(local.wallet)}">
            <span>${escapeHtml(qa.label)}</span>
            <span class="qa-amt mono">${formatCurrency(qa.amount, 0)}</span>
          </button>
        `
          )
          .join('')}
      </div>
    `
        : '';

    const isOneWrite = state.writeMode === 'one_write' || Boolean(local.editingQueueId);
    const queueCount = (state.oneWriteQueue || []).length;

    const aiBulkDrawerHtml = local.aiBulkOpen
      ? `
      <section class="card ow-ai-card" aria-label="AI Bulk Parser">
        <div class="row-between" style="margin-bottom:8px;">
          <div>
            <h2 class="card-title" style="font-size:15px;">🤖 พิมพ์รวดเดียวให้ AI แตกเข้าคิว One Write</h2>
            <p class="card-subtitle">พิมพ์หลายรายการรวมกัน (ระบุร้าน/ส่วนลด/กระเป๋าได้) AI จะจัดหมวดหลัก-ย่อยและใส่ลงคิวให้ตรวจก่อนส่ง</p>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-ai-bulk-close">ปิด ✕</button>
        </div>
        <div class="stack-sm">
          <textarea
            id="ai-bulk-textarea"
            class="textarea"
            rows="3"
            placeholder="เช่น เช้า กาแฟลาเต้ 65 ทรูมันนี่, เที่ยง ข้าวหมูกรอบ 70 กรุงไทย, 7-11 น้ำ 15 ขนม 35 กรุงไทย, ค่ารถไฟฟ้า 42"
          >${escapeHtml(local.aiBulkText)}</textarea>
          <div class="row-between" style="gap:8px;">
            <div class="row-wrap" style="gap:6px;">
              <input id="ai-bulk-date" type="date" class="input mono" style="width:auto; padding:6px 10px; font-size:13px;" value="${escapeHtml(local.aiBulkDate || nowBkk.dateStr)}" title="วันที่เริ่มต้นของรายการ" />
              <button type="button" class="chip" id="btn-ai-bulk-sample">✨ ใส่ข้อความตัวอย่าง</button>
            </div>
            <button type="button" class="btn btn-primary" id="btn-ai-bulk-run" ${local.aiBulkLoading ? 'disabled' : ''}>
              ${local.aiBulkLoading ? '⏳ AI กำลังแยกรายการ...' : '✨ แยกลงคิว One Write'}
            </button>
          </div>
        </div>
      </section>
    `
      : '';

    const editingBannerHtml = local.editingQueueId
      ? `
      <div class="ow-editing-banner">
        <span>✏️ <strong>กำลังแก้ไขรายการในคิว One Write</strong> — แก้ข้อมูลแล้วกดปุ่มด้านล่างเพื่ออัปเดต</span>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-cancel-queue-edit">ยกเลิก</button>
      </div>
    `
      : '';

    container.innerHTML = `
      <div class="grid-tx-desktop">
        <div class="stack-md">
          <!-- Write Mode Bar & AI Bulk Toggle -->
          <div class="ow-mode-bar">
            <div class="segmented" id="tx-write-mode-seg" title="เลือกรูปแบบการเขียนลง Google Sheets">
              <button type="button" class="seg-btn ${state.writeMode === 'one_write' ? 'active' : ''}" data-write-mode="one_write">
                📦 One Write ${queueCount > 0 ? `<span class="ow-mini-badge">${queueCount}</span>` : ''}
              </button>
              <button type="button" class="seg-btn ${state.writeMode === 'instant' ? 'active' : ''}" data-write-mode="instant">
                ⚡ บันทึกทันที
              </button>
            </div>
            <button type="button" class="drawer-pill ${local.aiBulkOpen ? 'active' : ''}" id="btn-ai-bulk-toggle">
              🤖 AI แตกข้อความลงคิว
            </button>
          </div>

          ${aiBulkDrawerHtml}
          ${quickAddsHtml}

          <section class="card tx-form-card ${local.editingQueueId ? 'is-editing-form' : ''}" aria-label="New Transaction Form">
            ${editingBannerHtml}
            <div class="row-between tx-form-head" style="margin-bottom:14px;">
              <h1 class="card-title" style="font-size:16.5px;">${
                local.editingQueueId
                  ? '✏️ แก้ไขรายการในคิว'
                  : isOneWrite
                  ? '📦 เพิ่มรายการลงคิว One Write'
                  : '✨ บันทึกรายการใหม่'
              }</h1>
              ${
                !isTransfer && !isSavings
                  ? `
                <div class="segmented" id="tx-sort-seg" title="เรียงลำดับหมวดหมู่">
                  ${SORT_MODES.map(
                    (m) =>
                      `<button type="button" class="seg-btn ${state.categorySort === m.id ? 'active' : ''}" data-sort="${m.id}" style="padding:4px 9px; font-size:12px;">${escapeHtml(m.label)}</button>`
                  ).join('')}
                </div>
              `
                  : ''
              }
            </div>

            <div class="stack-md">
              <!-- Transaction Type -->
              <div class="segmented segmented-full tx-type-seg" id="tx-type-seg">
                ${TX_TYPES.map(
                  (t) =>
                    `<button type="button" class="seg-btn tone-${t.tone} ${t.key === local.txTypeKey ? 'active' : ''}" data-type="${escapeHtml(t.key)}"><span class="tx-type-ico" aria-hidden="true">${t.ico}</span><span class="tx-type-txt">${escapeHtml(t.text)}</span></button>`
                ).join('')}
              </div>

              <!-- Wallet(s) & Style -->
              ${
                isTransfer
                  ? `
                <div class="grid-2">
                  <div class="form-group">
                    <label class="form-label" for="tx-from-wallet">โอนออกจาก</label>
                    <select id="tx-from-wallet" class="select">
                      ${wallets.map((w) => `<option value="${escapeHtml(w)}" ${w === local.fromWallet ? 'selected' : ''}>${escapeHtml(w)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="tx-to-wallet">เข้ากระเป๋า</label>
                    <select id="tx-to-wallet" class="select">
                      ${toOptions.map((w) => `<option value="${escapeHtml(w)}" ${w === local.toWallet ? 'selected' : ''}>${escapeHtml(w)}</option>`).join('')}
                    </select>
                  </div>
                </div>
              `
                  : `
                <div class="grid-2">
                  <div class="form-group">
                    <label class="form-label" for="tx-wallet">กระเป๋าเงิน</label>
                    <select id="tx-wallet" class="select">
                      ${wallets.map((w) => `<option value="${escapeHtml(w)}" ${w === local.wallet ? 'selected' : ''}>${escapeHtml(w)}</option>`).join('')}
                    </select>
                  </div>

                  ${
                    supportsMulti
                      ? `
                    <div class="form-group">
                      <label class="form-label">รูปแบบ</label>
                      <div class="segmented segmented-full" id="tx-style-seg">
                        <button type="button" class="seg-btn ${local.entryStyle === 'single' ? 'active' : ''}" data-style="single">📝 รายการเดียว</button>
                        <button type="button" class="seg-btn ${local.entryStyle === 'multi' ? 'active' : ''}" data-style="multi">🧾 หลายรายการ</button>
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
                  <input id="tx-amount" type="number" inputmode="decimal" step="0.01" min="0" class="input input-amount" placeholder="0.00" value="${escapeHtml(local.amount)}" />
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
                  <input id="tx-amount" type="number" inputmode="decimal" step="0.01" min="0" class="input input-amount" placeholder="0.00" value="${escapeHtml(local.amount)}" />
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

              <div class="tx-save-bar">
                <button type="button" id="btn-save-tx" class="btn btn-primary btn-lg btn-block" ${local.submitting ? 'disabled' : ''}>
                  ${
                    local.submitting
                      ? '⏳ กำลังบันทึก...'
                      : local.editingQueueId
                      ? '✅ อัปเดตรายการในคิว One Write'
                      : isOneWrite
                      ? local.entryStyle === 'multi'
                        ? '🧾 เพิ่มบิลรวมลงคิว One Write (0ms)'
                        : '➕ เพิ่มลงคิว One Write (ไม่ต้องรอโหลด)'
                      : local.entryStyle === 'multi'
                      ? '🧾 บันทึกบิลรวมทันที'
                      : '💾 บันทึกรายการทันที'
                  }
                </button>
              </div>
            </div>
          </section>
        </div>

        <aside class="stack-md">
          <div id="one-write-panel-root"></div>
          <div id="recent-history-root"></div>
        </aside>
      </div>
    `;

    const queueHandlers = {
      editingId: local.editingQueueId,
      onEdit: (id) => {
        const found = (store.getState().oneWriteQueue || []).find((it) => it.id === id);
        if (!found) return;
        loadQueueEntryIntoForm(found);
        render(container, store.getState());
        container.querySelector('.tx-form-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
      onDuplicate: (id) => {
        store.duplicateOneWriteItem(id);
        showToast('📋 ทำซ้ำรายการในคิวแล้ว', 'info', 1600);
      },
      onRemove: (id) => {
        if (local.editingQueueId === id) local.editingQueueId = null;
        store.removeOneWriteItem(id);
        showToast('ลบรายการออกจากคิวแล้ว', 'info', 1500);
      },
      onClear: () => {
        if (!window.confirm('ต้องการล้างรายการทั้งหมดในคิว One Write หรือไม่?')) return;
        local.editingQueueId = null;
        store.clearOneWriteQueue();
        showToast('ล้างคิว One Write เรียบร้อย', 'info', 1600);
      },
      onCommit: async ({ closeDay = false } = {}) => {
        try {
          const result = await store.commitOneWriteQueue();
          local.editingQueueId = null;
          showOneWriteSuccessModal({ ...result, closeDay });
        } catch (err) {
          showToast(`ส่งคิวไม่สำเร็จ: ${err.message}`, 'error', 4500);
        }
      },
    };

    // Mount sub-components
    renderOneWritePanel(container.querySelector('#one-write-panel-root'), state, queueHandlers);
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

    // Bind Write Mode & AI Bulk Parse events
    container.querySelector('#tx-write-mode-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-write-mode]');
      if (!btn) return;
      store.setWriteMode(btn.dataset.writeMode);
    });

    container.querySelector('#btn-ai-bulk-toggle')?.addEventListener('click', () => {
      local.aiBulkOpen = !local.aiBulkOpen;
      if (local.aiBulkOpen && store.getState().writeMode !== 'one_write') {
        store.setWriteMode('one_write');
      } else {
        render(container, store.getState());
      }
    });

    container.querySelector('#btn-ai-bulk-close')?.addEventListener('click', () => {
      local.aiBulkOpen = false;
      render(container, store.getState());
    });

    container.querySelector('#ai-bulk-textarea')?.addEventListener('input', (e) => {
      local.aiBulkText = e.target.value;
    });

    container.querySelector('#ai-bulk-date')?.addEventListener('change', (e) => {
      local.aiBulkDate = e.target.value;
    });

    container.querySelector('#btn-ai-bulk-sample')?.addEventListener('click', () => {
      const w1 = (wallets[0] || 'กรุงไทย').replace(/^\p{Extended_Pictographic}+\s*/u, '').trim();
      const w2 = (wallets[1] || w1).replace(/^\p{Extended_Pictographic}+\s*/u, '').trim();
      local.aiBulkText = `เช้า กาแฟลาเต้ 65 ${w2}, เที่ยง ข้าวหมูกรอบ 70 ${w1}, ค่ารถไฟฟ้า 42 ${w2}, เย็น 7-11 น้ำเปล่า 15 ขนม 35 ${w1}`;
      render(container, store.getState());
    });

    container.querySelector('#btn-ai-bulk-run')?.addEventListener('click', async () => {
      const rawText = String(local.aiBulkText || '').trim();
      if (!rawText) {
        showToast('กรุณาพิมพ์หรือวางข้อความรายการก่อนกดให้ AI แยก', 'warning');
        return;
      }
      local.aiBulkLoading = true;
      render(container, store.getState());
      try {
        const nowCur = getNowBangkok();
        const curState = store.getState();
        const res = await sheetsClient.parseBulkTransactionsAI({
          text: rawText,
          wallets: curState.wallets,
          categoryDict: curState.categoryDict,
          todayDate: local.aiBulkDate || nowCur.dateStr,
          nowTime: nowCur.timeStr,
          defaultWallet: local.wallet || curState.wallets[0] || '',
        });
        const added = store.enqueueManyOneWrite(res.items || []);
        if (added.length === 0) {
          showToast('ไม่พบรายการที่มีจำนวนเงินชัดเจน ลองตรวจสอบข้อความอีกครั้ง', 'warning');
        } else {
          local.aiBulkText = '';
          local.aiBulkOpen = false;
          if (store.getState().writeMode !== 'one_write') {
            store.setWriteMode('one_write');
          }
          showToast(
            `🤖 AI แยกได้ ${added.length} รายการ ใส่ลงคิว One Write แล้ว — ตรวจแล้วกดส่งทีเดียวได้เลย!`,
            'success',
            3600
          );
        }
      } catch (err) {
        showToast(`AI แยกรายการไม่สำเร็จ: ${err.message}`, 'error', 4500);
      } finally {
        local.aiBulkLoading = false;
        render(container, store.getState());
      }
    });

    container.querySelector('#btn-cancel-queue-edit')?.addEventListener('click', () => {
      local.editingQueueId = null;
      local.amount = '';
      local.note = '';
      local.multiState = null;
      render(container, store.getState());
    });

    // Bind events
    container.querySelectorAll('.quick-add-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const qa = state.quickAdds[Number(btn.dataset.qaIdx)];
        if (!qa) return;

        // Instant 0ms enqueue in One Write mode!
        if (store.getState().writeMode === 'one_write') {
          const ts = resolveTimestamp();
          const catParts = String(qa.category || 'ทั่วไป').split(':');
          const qaMain = catParts[0]?.trim() || 'ทั่วไป';
          const qaSub = catParts[1]?.trim() || 'ทั่วไป';
          const typeKey =
            TX_TYPES.find((t) => t.sheetType === qa.type)?.key || '💸 รายจ่าย';

          store.enqueueOneWrite({
            kind: 'single',
            timestamp: ts,
            typeKey,
            sheetType: qa.type,
            wallet: local.wallet || wallets[0],
            mainCat: qaMain,
            subCat: qaSub,
            category: qa.category,
            amount: Number(qa.amount) || 0,
            note: qa.label || 'บันทึกด่วน',
            source: 'quick',
          });
          const count = store.getState().oneWriteQueue.length;
          showToast(`⚡ เพิ่ม "${qa.label}" ลงคิวแล้ว (รวม ${count} รายการ)`, 'success', 1800);
          return;
        }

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

  function commitEntryToQueue(entryPayload, summaryLabel) {
    if (local.editingQueueId) {
      store.updateOneWriteItem(local.editingQueueId, entryPayload);
      local.editingQueueId = null;
      showToast(`✅ อัปเดต "${summaryLabel}" ในคิวแล้ว`, 'success', 2000);
    } else {
      store.enqueueOneWrite(entryPayload);
      const count = store.getState().oneWriteQueue.length;
      showToast(`📦 เพิ่ม "${summaryLabel}" ลงคิวแล้ว (รวม ${count} รายการ)`, 'success', 2000);
    }
  }

  async function handleSave(container) {
    const typeMeta = TX_TYPES.find((t) => t.key === local.txTypeKey) || TX_TYPES[0];
    const timestamp = resolveTimestamp();
    const isTransfer = local.txTypeKey === '🔄 โอนย้ายกระเป๋า';
    const isSavings = local.txTypeKey === '🐷 เงินออม';
    const useOneWrite = store.getState().writeMode === 'one_write' || Boolean(local.editingQueueId);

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

      if (useOneWrite) {
        const shopLabel = local.multiState.shop
          ? `บิล ${local.multiState.shop} (${validItems.length} รายการ)`
          : `บิลรวม ${validItems.length} รายการ`;
        commitEntryToQueue(
          {
            kind: 'multi',
            timestamp,
            typeKey: local.txTypeKey,
            sheetType: typeMeta.sheetType,
            wallet: local.wallet,
            shop: local.multiState.shop || '',
            discount: Number(local.multiState.discount) || 0,
            items: validItems,
            source: 'form',
          },
          shopLabel
        );
        local.multiState = null;
        render(container, store.getState());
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

      if (useOneWrite) {
        commitEntryToQueue(
          {
            kind: 'savings',
            timestamp,
            typeKey: '🐷 เงินออม',
            actionType: local.savingsAction,
            wallet: local.wallet,
            amount: numAmt,
            note: local.note,
            allocations: allocRes.allocations,
            source: 'form',
          },
          `${local.savingsAction} ${formatCurrency(numAmt)}`
        );
        local.amount = '';
        local.note = '';
        render(container, store.getState());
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

    if (useOneWrite) {
      if (isTransfer) {
        commitEntryToQueue(
          {
            kind: 'transfer',
            timestamp,
            typeKey: '🔄 โอนย้ายกระเป๋า',
            sheetType: 'โอนย้ายกระเป๋า',
            fromWallet: local.fromWallet,
            toWallet: local.toWallet,
            amount: numAmt,
            note: local.note,
            source: 'form',
          },
          `โอน ${formatCurrency(numAmt)}`
        );
      } else {
        commitEntryToQueue(
          {
            kind: 'single',
            timestamp,
            typeKey: local.txTypeKey,
            sheetType: typeMeta.sheetType,
            wallet: walletToSave,
            mainCat: local.mainCat,
            subCat: local.subCat,
            category: fullCat,
            amount: numAmt,
            note: local.note,
            source: 'form',
          },
          `${fullCat} ${formatCurrency(numAmt)}`
        );
      }
      local.amount = '';
      local.note = '';
      render(container, store.getState());
      return;
    }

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

  return {
    render,
    unmount: () => {},
    editQueueItem: (id) => {
      const found = (store.getState().oneWriteQueue || []).find((it) => it.id === id);
      if (found) loadQueueEntryIntoForm(found);
    },
    getEditingQueueId: () => local.editingQueueId,
  };
}
