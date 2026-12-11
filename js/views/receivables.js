/**
 * View 3: Receivables & Bill Splitting (`js/views/receivables.js`)
 * - Track pending, paid, and waived/cancelled items
 * - Add new receivable (deducts wallet via `🤝 เงินทดจ่าย`)
 * - Mark as paid (credits selected wallet via `🤝 รับคืนเงินทดจ่าย`)
 * - Waive/Cancel without double-charging wallet, with optional in-place conversion to a real Expense Category
 */

import { store } from '../state/store.js';
import { escapeHtml, formatCurrency, round2 } from '../services/formatters.js';
import { showToast } from '../components/modal.js';

export function createReceivablesView() {
  const local = {
    selectedPendingId: '',
    actionMode: 'paid', // 'paid' | 'waive'
    convertToExpense: true,
    waiveCategory: '',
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

  function render(container, state) {
    const all = state.receivables || [];
    const pending = all.filter((r) => r.status.includes('รอคืน'));
    const paid = all.filter((r) => r.status.includes('คืนแล้ว'));
    const waived = all.filter((r) => r.status.includes('ยกเลิก'));

    const pendingTotal = round2(pending.reduce((s, r) => s + r.amount, 0));
    const paidTotal = round2(paid.reduce((s, r) => s + r.amount, 0));
    const waivedTotal = round2(waived.reduce((s, r) => s + r.amount, 0));

    if (!pending.some((p) => p.id === local.selectedPendingId)) {
      local.selectedPendingId = pending[0]?.id || '';
    }
    const selectedItem = pending.find((p) => p.id === local.selectedPendingId) || null;
    const expenseChoices = getExpenseCategoryChoices(state);
    if (!local.waiveCategory || !expenseChoices.includes(local.waiveCategory)) {
      local.waiveCategory = expenseChoices[0];
    }

    const filteredRows =
      local.statusFilter === 'ALL'
        ? all
        : local.statusFilter === 'PENDING'
        ? pending
        : local.statusFilter === 'PAID'
        ? paid
        : waived;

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
                <p class="card-subtitle">ระบบจะบันทึก <code>🤝 เงินทดจ่าย</code> หักจากกระเป๋าที่ออกเงินให้ทันที</p>
              </div>
            </div>
            <form id="rec-add-form" class="stack-sm">
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label" for="rec-debtor">ชื่อคนติดเงิน</label>
                  <input id="rec-debtor" class="input" type="text" required placeholder="เช่น นนท์, มิ้นท์" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="rec-amount">จำนวนเงิน (บาท)</label>
                  <input id="rec-amount" class="input mono" type="number" step="0.01" min="0.01" required placeholder="0.00" />
                </div>
              </div>
              <div class="form-group">
                <label class="form-label" for="rec-desc">รายการ / รายละเอียดบิล</label>
                <input id="rec-desc" class="input" type="text" required placeholder="เช่น ค่าหมูกระทะหาร 3 คน" />
              </div>
              <div class="form-group">
                <label class="form-label" for="rec-wallet">กระเป๋าที่ออกเงินทดจ่าย</label>
                <select id="rec-wallet" class="select">
                  ${state.wallets.map((w) => `<option value="${escapeHtml(w)}">${escapeHtml(w)}</option>`).join('')}
                </select>
              </div>
              <button type="submit" class="btn btn-primary btn-block">💾 บันทึกลูกหนี้ (ตัดเงินทดจ่าย)</button>
            </form>
          </section>

          <!-- Action Panel: Mark Paid or Waive -->
          <section class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title" style="font-size:17px;">⚡ จัดการรายการค้าง (รับคืน / ยกเลิกไม่ต้องจ่าย)</h2>
                <p class="card-subtitle">ปิดยอดรับเงินคืนเข้ากระเป๋า หรือยกเลิกตัดจบแบบไม่หักซ้ำ</p>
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
                      .map(
                        (p) =>
                          `<option value="${escapeHtml(p.id)}" ${p.id === local.selectedPendingId ? 'selected' : ''}>${escapeHtml(p.debtor)} — ${escapeHtml(p.desc)} (${formatCurrency(p.amount)})</option>`
                      )
                      .join('')}
                  </select>
                </div>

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
                      ${state.wallets
                        .map(
                          (w) =>
                            `<option value="${escapeHtml(w)}" ${w === selectedItem?.wallet ? 'selected' : ''}>${escapeHtml(w)}</option>`
                        )
                        .join('')}
                    </select>
                  </div>
                  <button type="button" id="btn-rec-paid" class="btn btn-primary btn-block">
                    ✅ ยืนยันรับเงินคืน ${formatCurrency(selectedItem?.amount || 0)}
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
                  <button type="button" id="btn-rec-waive" class="btn btn-danger btn-block">
                    🚫 ยืนยันยกเลิกไม่ต้องจ่าย (ตัดจบรายการนี้)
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
                    <th>กระเป๋า</th>
                    <th>วันที่สร้าง</th>
                    <th>สถานะ</th>
                    <th>วันที่คืน/ยกเลิก</th>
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
                      return `
                        <tr>
                          <td class="mono" style="font-size:12px;">${escapeHtml(r.id)}</td>
                          <td><strong>${escapeHtml(r.debtor)}</strong></td>
                          <td>${escapeHtml(r.desc)}</td>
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

    // Event bindings
    container.querySelector('#rec-add-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const debtor = container.querySelector('#rec-debtor').value.trim();
      const amount = Number(container.querySelector('#rec-amount').value);
      const desc = container.querySelector('#rec-desc').value.trim();
      const wallet = container.querySelector('#rec-wallet').value;
      if (!debtor || !desc || !amount || amount <= 0) return;

      try {
        await store.addReceivable({ debtor, desc, amount, wallet });
        showToast(`บันทึกลูกหนี้ "${debtor}" และตัดเงินทดจ่ายแล้ว!`, 'success');
      } catch (err) {
        showToast(`บันทึกไม่สำเร็จ: ${err.message}`, 'error');
      }
    });

    container.querySelector('#rec-select-pending')?.addEventListener('change', (e) => {
      local.selectedPendingId = e.target.value;
      render(container, store.getState());
    });

    container.querySelector('#rec-action-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      local.actionMode = btn.dataset.mode;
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
      const receiveWallet = container.querySelector('#rec-receive-wallet').value;
      try {
        await store.markReceivablePaid(selectedItem, receiveWallet);
        showToast(`รับคืนเงินจาก "${selectedItem.debtor}" เข้า ${receiveWallet} เรียบร้อย!`, 'success');
      } catch (err) {
        showToast(`อัปเดตไม่สำเร็จ: ${err.message}`, 'error');
      }
    });

    container.querySelector('#btn-rec-waive')?.addEventListener('click', async () => {
      if (!selectedItem) return;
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
