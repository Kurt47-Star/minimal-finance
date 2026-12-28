/**
 * View 3: Receivables & Bill Splitting (`js/views/receivables.js`)
 * - Track pending, paid, and waived/cancelled items
 * - Add new receivable from ANY wallet (กรุงไทย, TrueMoney, ออมสิน, เงินสด, etc.)
 *   with automatic Goal source selector when borrowing from `ออมสิน`
 * - Mark as paid into ANY wallet, with automatic Goal return selector when returning to `ออมสิน`
 * - Waive/Cancel without double-charging wallet, with optional in-place conversion to a real Expense Category
 */

import { store } from '../state/store.js';
import {
  GENERAL_SAVINGS_SLOT,
  isSavingsWallet,
  parseReceivableGoal,
} from '../services/financeEngine.js';
import { escapeHtml, formatCurrency, round2 } from '../services/formatters.js';
import { showToast } from '../components/modal.js';

export function createReceivablesView() {
  const local = {
    // Add form state (preserved across wallet switches)
    addDebtor: '',
    addAmount: '',
    addDesc: '',
    addWallet: '',
    addSourceGoal: '',
    submittingAdd: false,

    // Manage pending state
    selectedPendingId: '',
    actionMode: 'paid', // 'paid' | 'waive'
    receiveWallet: '',
    receiveTargetGoal: '',
    convertToExpense: true,
    waiveCategory: '',
    submittingAction: false,

    // History filter
    statusFilter: 'ALL',
  };

  function getExpenseCategoryChoices(state) {
    const expMap = state.categoryDict?.['💸 รายจ่าย'] || {};
    const list = [];
    for (const [m, subs] of Object.entries(expMap)) {
      if (!subs.length) list.push(m);
      for (const s of subs) {
        list.push(s && s !== 'ทั่วไป' ? `${m}: ${s}` : m);
      }
    }
    return list.length > 0 ? list.sort((a, b) => a.localeCompare(b, 'th')) : ['อาหาร/เครื่องดื่ม', 'ทั่วไป'];
  }

  function getGoalChoices(state) {
    const goals = state.goals || [];
    return [
      ...goals.map((g) => ({
        value: g.name,
        label: `${g.icon || '🎯'} ${g.name} (สะสมแล้ว ${formatCurrency(g.saved)})`,
      })),
      {
        value: GENERAL_SAVINGS_SLOT,
        label: `💰 ${GENERAL_SAVINGS_SLOT}`,
      },
    ];
  }

  function syncReceiveDefaultsForItem(item, state) {
    const wallets = state.wallets || [];
    const goalChoices = getGoalChoices(state);
    if (!item) {
      local.receiveWallet = wallets[0] || '';
      local.receiveTargetGoal = goalChoices[0]?.value || GENERAL_SAVINGS_SLOT;
      return;
    }

    local.receiveWallet = wallets.includes(item.wallet) ? item.wallet : wallets[0] || '';
    const { goalName } = parseReceivableGoal(item.desc);
    if (goalName && goalChoices.some((g) => g.value === goalName)) {
      local.receiveTargetGoal = goalName;
    } else {
      local.receiveTargetGoal = goalChoices[0]?.value || GENERAL_SAVINGS_SLOT;
    }
  }

  function render(container, state) {
    const wallets = state.wallets || [];
    const all = state.receivables || [];
    const pending = all.filter((r) => r.status.includes('รอคืน'));
    const paid = all.filter((r) => r.status.includes('คืนแล้ว'));
    const waived = all.filter((r) => r.status.includes('ยกเลิก'));

    const pendingTotal = round2(pending.reduce((s, r) => s + r.amount, 0));
    const paidTotal = round2(paid.reduce((s, r) => s + r.amount, 0));
    const waivedTotal = round2(waived.reduce((s, r) => s + r.amount, 0));

    const goalChoices = getGoalChoices(state);

    if (!local.addWallet || !wallets.includes(local.addWallet)) {
      local.addWallet = wallets[0] || '';
    }
    if (!local.addSourceGoal || !goalChoices.some((g) => g.value === local.addSourceGoal)) {
      local.addSourceGoal = goalChoices[0]?.value || GENERAL_SAVINGS_SLOT;
    }

    const prevSelectedId = local.selectedPendingId;
    if (!pending.some((p) => p.id === local.selectedPendingId)) {
      local.selectedPendingId = pending[0]?.id || '';
    }
    const selectedItem = pending.find((p) => p.id === local.selectedPendingId) || null;
    if (local.selectedPendingId !== prevSelectedId || !local.receiveWallet || !wallets.includes(local.receiveWallet)) {
      syncReceiveDefaultsForItem(selectedItem, state);
    }
    if (!local.receiveTargetGoal || !goalChoices.some((g) => g.value === local.receiveTargetGoal)) {
      local.receiveTargetGoal = goalChoices[0]?.value || GENERAL_SAVINGS_SLOT;
    }

    const expenseChoices = getExpenseCategoryChoices(state);
    if (!local.waiveCategory || !expenseChoices.includes(local.waiveCategory)) {
      local.waiveCategory = expenseChoices[0];
    }

    const addIsSavings = isSavingsWallet(local.addWallet);
    const receiveIsSavings = isSavingsWallet(local.receiveWallet);
    const selectedParsed = selectedItem ? parseReceivableGoal(selectedItem.desc) : { cleanDesc: '', goalName: '' };

    const filteredRows =
      local.statusFilter === 'ALL'
        ? all
        : local.statusFilter === 'PENDING'
        ? pending
        : local.statusFilter === 'PAID'
        ? paid
        : waived;

    const walletOptionHtml = (selectedVal) =>
      wallets
        .map((w) => {
          const bal = Number(state.walletBalances?.[w]) || 0;
          return `<option value="${escapeHtml(w)}" ${w === selectedVal ? 'selected' : ''}>${escapeHtml(w)} (${formatCurrency(bal)})</option>`;
        })
        .join('');

    container.innerHTML = `
      <div class="stack-lg">
        <!-- Header & KPIs -->
        <div class="grid-3">
          <div class="metric-card">
            <div class="metric-label"><span>⏳ รอคืนเงิน (Pending)</span><span>${pending.length} รายการ</span></div>
            <div class="metric-value text-warning">${formatCurrency(pendingTotal)}</div>
            <div class="metric-foot">เงินทดจ่ายที่ยังไม่คืน</div>
          </div>
          <div class="metric-card">
            <div class="metric-label"><span>✅ ได้รับคืนแล้ว (Paid)</span><span>${paid.length} รายการ</span></div>
            <div class="metric-value text-income">${formatCurrency(paidTotal)}</div>
            <div class="metric-foot">คืนกลับเข้ากระเป๋าแล้ว</div>
          </div>
          <div class="metric-card">
            <div class="metric-label"><span>🚫 ยกเลิก/ตัดจบ (Waived)</span><span>${waived.length} รายการ</span></div>
            <div class="metric-value text-muted">${formatCurrency(waivedTotal)}</div>
            <div class="metric-foot">ไม่ต้องคืน (ไม่หักกระเป๋าซ้ำ)</div>
          </div>
        </div>

        <div class="grid-2">
          <!-- Add New Receivable -->
          <section class="card">
            <div class="card-header">
              <div>
                <h1 class="card-title" style="font-size:17px;">➕ เพิ่มรายการลูกหนี้ / หารบิล</h1>
                <p class="card-subtitle">หักเงินทดจ่ายได้จากทุกกระเป๋า (กรุงไทย, TrueMoney, ออมสิน, เงินสด ฯลฯ)</p>
              </div>
            </div>
            <form id="rec-add-form" class="stack-sm">
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label" for="rec-debtor">ชื่อคนติดเงิน</label>
                  <input id="rec-debtor" class="input" type="text" required placeholder="เช่น นนท์, มิ้นท์" value="${escapeHtml(local.addDebtor)}" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="rec-amount">จำนวนเงิน (บาท)</label>
                  <input id="rec-amount" class="input mono" type="number" inputmode="decimal" step="0.01" min="0.01" required placeholder="0.00" value="${escapeHtml(local.addAmount)}" />
                </div>
              </div>
              <div class="form-group">
                <label class="form-label" for="rec-desc">รายการ / รายละเอียดบิล</label>
                <input id="rec-desc" class="input" type="text" required placeholder="เช่น ค่าหมูกระทะหาร 3 คน" value="${escapeHtml(local.addDesc)}" />
              </div>
              <div class="form-group">
                <label class="form-label" for="rec-wallet">กระเป๋าที่ออกเงินทดจ่าย</label>
                <select id="rec-wallet" class="select">
                  ${walletOptionHtml(local.addWallet)}
                </select>
                <div class="form-hint">💡 เลือกได้ทุกกระเป๋าที่มีในระบบ (เพิ่มกระเป๋าใหม่เช่น "💵 เงินสด" ได้ที่หน้า ตั้งค่า)</div>
              </div>

              ${
                addIsSavings
                  ? `
                <div class="callout" style="border-color:var(--color-savings); background:var(--color-savings-soft);">
                  <div class="stack-sm" style="width:100%;">
                    <div class="form-group" style="margin:0;">
                      <label class="form-label" for="rec-source-goal" style="color:var(--color-savings);">🎯 ยืมเงินจากเป้าหมาย (Goal) ไหนในออมสิน?</label>
                      <select id="rec-source-goal" class="select" style="background:var(--bg-surface);">
                        ${goalChoices
                          .map(
                            (g) =>
                              `<option value="${escapeHtml(g.value)}" ${g.value === local.addSourceGoal ? 'selected' : ''}>${escapeHtml(g.label)}</option>`
                          )
                          .join('')}
                      </select>
                    </div>
                    <div class="form-hint" style="color:var(--text-secondary);">
                      🌸 ระบบจะหักยอดจากกระเป๋าออมสิน + หักยอดสะสมของ Goal นี้ชั่วคราว และจำไว้ให้อัตโนมัติตอนรับเงินคืน
                    </div>
                  </div>
                </div>
              `
                  : ''
              }

              <button type="submit" class="btn btn-primary btn-block" ${local.submittingAdd ? 'disabled' : ''}>
                ${
                  local.submittingAdd
                    ? '⏳ กำลังบันทึก...'
                    : addIsSavings
                    ? `💾 บันทึกลูกหนี้ (ยืมจากออมสิน • ${escapeHtml(local.addSourceGoal)})`
                    : '💾 บันทึกลูกหนี้ (ตัดเงินทดจ่าย)'
                }
              </button>
            </form>
          </section>

          <!-- Action Panel: Mark Paid or Waive -->
          <section class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title" style="font-size:17px;">⚡ จัดการรายการค้าง (รับคืน / ยกเลิกไม่ต้องจ่าย)</h2>
                <p class="card-subtitle">เลือกรับเงินคืนเข้ากระเป๋าไหนก็ได้ รวมถึงคืนเข้า Goal ในออมสิน</p>
              </div>
            </div>

            ${
              pending.length === 0
                ? `<div class="empty-state">🎉 ไม่มีรายการลูกหนี้ค้างรับในตอนนี้</div>`
                : `
              <div class="stack-sm">
                <div class="form-group">
                  <label class="form-label" for="rec-select-pending">เลือกรายการที่ค้างอยู่</label>
                  <select id="rec-select-pending" class="select">
                    ${pending
                      .map((p) => {
                        const parsed = parseReceivableGoal(p.desc);
                        const goalSuffix = parsed.goalName ? ` [Goal: ${parsed.goalName}]` : '';
                        return `<option value="${escapeHtml(p.id)}" ${p.id === local.selectedPendingId ? 'selected' : ''}>${escapeHtml(p.debtor)} — ${escapeHtml(parsed.cleanDesc)}${escapeHtml(goalSuffix)} (${formatCurrency(p.amount)})</option>`;
                      })
                      .join('')}
                  </select>
                </div>

                ${
                  selectedItem
                    ? `
                  <div class="row-wrap" style="gap:6px; font-size:12.5px; color:var(--text-secondary);">
                    <span class="badge badge-neutral">ออกเงินด้วย: ${escapeHtml(selectedItem.wallet)}</span>
                    ${
                      selectedParsed.goalName
                        ? `<span class="badge badge-savings">🎯 ยืมจาก Goal: ${escapeHtml(selectedParsed.goalName)}</span>`
                        : ''
                    }
                  </div>
                `
                    : ''
                }

                <div class="segmented segmented-full" id="rec-action-seg">
                  <button type="button" class="seg-btn ${local.actionMode === 'paid' ? 'active' : ''}" data-mode="paid">✅ ได้รับเงินคืนแล้ว</button>
                  <button type="button" class="seg-btn ${local.actionMode === 'waive' ? 'active' : ''}" data-mode="waive">🚫 ยกเลิกไม่ต้องจ่าย (ตัดจบ)</button>
                </div>

                ${
                  local.actionMode === 'paid'
                    ? `
                  <div class="form-group">
                    <label class="form-label" for="rec-receive-wallet">รับเงินคืนเข้ากระเป๋า</label>
                    <select id="rec-receive-wallet" class="select">
                      ${walletOptionHtml(local.receiveWallet)}
                    </select>
                  </div>

                  ${
                    receiveIsSavings
                      ? `
                    <div class="callout" style="border-color:var(--color-savings); background:var(--color-savings-soft);">
                      <div class="stack-sm" style="width:100%;">
                        <div class="form-group" style="margin:0;">
                          <label class="form-label" for="rec-target-goal" style="color:var(--color-savings);">🎯 คืนเงินเข้าเป้าหมาย (Goal) ไหนในออมสิน?</label>
                          <select id="rec-target-goal" class="select" style="background:var(--bg-surface);">
                            ${goalChoices
                              .map(
                                (g) =>
                                  `<option value="${escapeHtml(g.value)}" ${g.value === local.receiveTargetGoal ? 'selected' : ''}>${escapeHtml(g.label)}</option>`
                              )
                              .join('')}
                          </select>
                        </div>
                        <div class="form-hint" style="color:var(--text-secondary);">
                          ${
                            selectedParsed.goalName && selectedParsed.goalName === local.receiveTargetGoal
                              ? '✨ ตรงกับ Goal ที่ยืมมาตอนออกเงิน — ระบบจะคืนยอดเข้ากระเป๋าออมสินและบวกกลับเข้า Goal นี้อัตโนมัติ'
                              : '🌸 ระบบจะบวกเงินคืนเข้ากระเป๋าออมสิน และเพิ่มยอดสะสมเข้า Goal ที่เลือกให้อัตโนมัติ'
                          }
                        </div>
                      </div>
                    </div>
                  `
                      : ''
                  }

                  <button type="button" id="btn-rec-paid" class="btn btn-primary btn-block" ${local.submittingAction ? 'disabled' : ''}>
                    ${
                      local.submittingAction
                        ? '⏳ กำลังบันทึก...'
                        : receiveIsSavings
                        ? `✅ ยืนยันรับคืน ${formatCurrency(selectedItem?.amount || 0)} เข้าออมสิน (${escapeHtml(local.receiveTargetGoal)})`
                        : `✅ ยืนยันรับคืน ${formatCurrency(selectedItem?.amount || 0)} เข้า ${escapeHtml(local.receiveWallet)}`
                    }
                  </button>
                `
                    : `
                  <div class="callout">
                    <span>💡 ยอดเงินถูกหักจากกระเป๋าไปแล้วตั้งแต่ตอนสร้างบิล การกดยกเลิกจะปิดรายการลูกหนี้โดย <strong>ไม่หักเงินในกระเป๋าซ้ำ</strong></span>
                  </div>
                  <label class="checkbox-row">
                    <input type="checkbox" id="rec-convert-exp" ${local.convertToExpense ? 'checked' : ''} />
                    <span>แปลงแถว <code>🤝 เงินทดจ่าย</code> เดิมเป็น <strong>รายจ่ายจริง</strong> เพื่อแสดงใน Dashboard Analytics</span>
                  </label>
                  ${
                    local.convertToExpense
                      ? `
                    <div class="form-group">
                      <label class="form-label" for="rec-waive-cat">เลือกหมวดหมู่รายจ่ายที่จะแปลงเป็น</label>
                      <select id="rec-waive-cat" class="select">
                        ${expenseChoices
                          .map(
                            (c) =>
                              `<option value="${escapeHtml(c)}" ${c === local.waiveCategory ? 'selected' : ''}>${escapeHtml(c)}</option>`
                          )
                          .join('')}
                      </select>
                    </div>
                  `
                      : ''
                  }
                  <button type="button" id="btn-rec-waive" class="btn btn-danger btn-block" ${local.submittingAction ? 'disabled' : ''}>
                    ${local.submittingAction ? '⏳ กำลังบันทึก...' : '🚫 ยืนยันยกเลิกไม่ต้องจ่าย (ตัดจบรายการนี้)'}
                  </button>
                `
                }
              </div>
            `
            }
          </section>
        </div>

        <!-- History Table -->
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">📋 ประวัติลูกหนี้ทั้งหมด (${filteredRows.length})</h2>
            <div class="segmented" id="rec-filter-seg">
              <button type="button" class="seg-btn ${local.statusFilter === 'ALL' ? 'active' : ''}" data-f="ALL">ทั้งหมด</button>
              <button type="button" class="seg-btn ${local.statusFilter === 'PENDING' ? 'active' : ''}" data-f="PENDING">⏳ รอคืน</button>
              <button type="button" class="seg-btn ${local.statusFilter === 'PAID' ? 'active' : ''}" data-f="PAID">✅ คืนแล้ว</button>
              <button type="button" class="seg-btn ${local.statusFilter === 'WAIVED' ? 'active' : ''}" data-f="WAIVED">🚫 ยกเลิก</button>
            </div>
          </div>
          ${
            filteredRows.length === 0
              ? `<div class="empty-state">ไม่มีรายการในสถานะที่เลือก</div>`
              : `
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>คนติดเงิน</th>
                    <th>รายการ</th>
                    <th class="num-col">จำนวนเงิน</th>
                    <th>กระเป๋าที่จ่าย</th>
                    <th>วันที่สร้าง</th>
                    <th>สถานะ</th>
                    <th>วันที่คืน / รายละเอียดการคืน</th>
                  </tr>
                </thead>
                <tbody>
                  ${[...filteredRows]
                    .reverse()
                    .map((r) => {
                      const badge = r.status.includes('คืนแล้ว')
                        ? 'badge-income'
                        : r.status.includes('ยกเลิก')
                        ? 'badge-neutral'
                        : 'badge-warning';
                      const parsed = parseReceivableGoal(r.desc);
                      const goalTagHtml = parsed.goalName
                        ? ` <span class="badge badge-savings" style="font-size:11px;">🎯 ${escapeHtml(parsed.goalName)}</span>`
                        : '';
                      return `
                        <tr>
                          <td class="mono" style="font-size:12px;">${escapeHtml(r.id)}</td>
                          <td><strong>${escapeHtml(r.debtor)}</strong></td>
                          <td>${escapeHtml(parsed.cleanDesc)}${goalTagHtml}</td>
                          <td class="num-col mono"><strong>${formatCurrency(r.amount)}</strong></td>
                          <td>${escapeHtml(r.wallet)}</td>
                          <td class="mono" style="font-size:12px;">${escapeHtml(r.createdAt)}</td>
                          <td><span class="badge ${badge}">${escapeHtml(r.status)}</span></td>
                          <td class="mono" style="font-size:12px;">${escapeHtml(r.paidAt || '—')}</td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
          `
          }
        </section>
      </div>
    `;

    // Event bindings — Add form
    container.querySelector('#rec-debtor')?.addEventListener('input', (e) => {
      local.addDebtor = e.target.value;
    });
    container.querySelector('#rec-amount')?.addEventListener('input', (e) => {
      local.addAmount = e.target.value;
    });
    container.querySelector('#rec-desc')?.addEventListener('input', (e) => {
      local.addDesc = e.target.value;
    });
    container.querySelector('#rec-wallet')?.addEventListener('change', (e) => {
      local.addWallet = e.target.value;
      render(container, store.getState());
    });
    container.querySelector('#rec-source-goal')?.addEventListener('change', (e) => {
      local.addSourceGoal = e.target.value;
      render(container, store.getState());
    });

    container.querySelector('#rec-add-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const debtor = local.addDebtor.trim();
      const amount = Number(local.addAmount);
      const desc = local.addDesc.trim();
      const wallet = local.addWallet;
      const sourceGoal = isSavingsWallet(wallet) ? local.addSourceGoal : '';
      if (!debtor || !desc || !amount || amount <= 0) return;

      local.submittingAdd = true;
      render(container, store.getState());
      try {
        await store.addReceivable({ debtor, desc, amount, wallet, sourceGoal });
        local.addDebtor = '';
        local.addAmount = '';
        local.addDesc = '';
        const extraMsg = sourceGoal ? ` (หักจาก ${wallet} • Goal: ${sourceGoal})` : ` (หักจาก ${wallet})`;
        showToast(`บันทึกลูกหนี้ "${debtor}" เรียบร้อย${extraMsg}`, 'success');
      } catch (err) {
        showToast(`บันทึกไม่สำเร็จ: ${err.message}`, 'error');
      } finally {
        local.submittingAdd = false;
        render(container, store.getState());
      }
    });

    // Event bindings — Manage Pending
    container.querySelector('#rec-select-pending')?.addEventListener('change', (e) => {
      local.selectedPendingId = e.target.value;
      const nextItem = pending.find((p) => p.id === local.selectedPendingId) || null;
      syncReceiveDefaultsForItem(nextItem, store.getState());
      render(container, store.getState());
    });

    container.querySelector('#rec-action-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      local.actionMode = btn.dataset.mode;
      render(container, store.getState());
    });

    container.querySelector('#rec-receive-wallet')?.addEventListener('change', (e) => {
      local.receiveWallet = e.target.value;
      if (isSavingsWallet(local.receiveWallet) && selectedParsed.goalName) {
        if (goalChoices.some((g) => g.value === selectedParsed.goalName)) {
          local.receiveTargetGoal = selectedParsed.goalName;
        }
      }
      render(container, store.getState());
    });

    container.querySelector('#rec-target-goal')?.addEventListener('change', (e) => {
      local.receiveTargetGoal = e.target.value;
      render(container, store.getState());
    });

    container.querySelector('#rec-convert-exp')?.addEventListener('change', (e) => {
      local.convertToExpense = e.target.checked;
      render(container, store.getState());
    });

    container.querySelector('#rec-waive-cat')?.addEventListener('change', (e) => {
      local.waiveCategory = e.target.value;
    });

    container.querySelector('#btn-rec-paid')?.addEventListener('click', async () => {
      if (!selectedItem) return;
      const receiveWallet = local.receiveWallet;
      const targetGoal = isSavingsWallet(receiveWallet) ? local.receiveTargetGoal : '';

      local.submittingAction = true;
      render(container, store.getState());
      try {
        await store.markReceivablePaid(selectedItem, receiveWallet, { targetGoal });
        const goalNote = targetGoal ? ` (คืนเข้า Goal: ${targetGoal})` : '';
        showToast(
          `รับคืนเงินจาก "${selectedItem.debtor}" เข้า ${receiveWallet}${goalNote} เรียบร้อย!`,
          'success'
        );
      } catch (err) {
        showToast(`อัปเดตไม่สำเร็จ: ${err.message}`, 'error');
      } finally {
        local.submittingAction = false;
        render(container, store.getState());
      }
    });

    container.querySelector('#btn-rec-waive')?.addEventListener('click', async () => {
      if (!selectedItem) return;
      local.submittingAction = true;
      render(container, store.getState());
      try {
        const res = await store.waiveReceivable(selectedItem, {
          convertToExpense: local.convertToExpense,
          expenseCategory: local.waiveCategory,
        });
        if (local.convertToExpense && res.converted) {
          showToast('ตัดจบรายการและแปลงเป็นรายจ่ายใน Dashboard เรียบร้อย (ไม่หักเงินซ้ำ)!', 'success');
        } else if (local.convertToExpense && !res.converted) {
          showToast('ปิดยอดลูกหนี้แล้ว แต่ไม่พบแถวเงินทดจ่ายต้นฉบับสำหรับแปลงเป็นรายจ่าย', 'warning');
        } else {
          showToast('ยกเลิกตัดจบรายการเรียบร้อย (ไม่หักเงินซ้ำ)!', 'success');
        }
      } catch (err) {
        showToast(`ยกเลิกไม่สำเร็จ: ${err.message}`, 'error');
      } finally {
        local.submittingAction = false;
        render(container, store.getState());
      }
    });

    container.querySelector('#rec-filter-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      local.statusFilter = btn.dataset.f;
      render(container, store.getState());
    });
  }

  return { render, unmount: () => {} };
}
