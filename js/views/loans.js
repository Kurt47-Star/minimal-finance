/**
 * View 5: Multi-Loan Simulator (`js/views/loans.js`)
 * - Manage multiple active/closed loan contracts simultaneously
 * - Open new loan deducting principal from a chosen Goal (protecting other Goals)
 * - Generate EMI amortization schedule (supports both 0% and positive interest rates)
 * - Pay installments returning principal (+ optional interest) back to the linked Goal
 * - Full contract editor
 */

import { store } from '../state/store.js';
import {
  GENERAL_SAVINGS_SLOT,
  calculateEmiSchedule,
  getDynamicGoalSlots,
  getLoanRemainingPrincipal,
} from '../services/financeEngine.js';
import { escapeHtml, formatCurrency, getNowBangkok, round2 } from '../services/formatters.js';
import { showToast } from '../components/modal.js';

export function createLoansView() {
  const local = {
    selectedLoanRow: null,
    addInterestToGoal: false,
    allowEarlyPay: false,
    payWallet: '',
    draft: null,
  };

  function render(container, state) {
    const loans = state.loans || [];
    const activeLoans = loans.filter((l) => l.paidMonths < l.months && !l.status.includes('ปิด'));
    const totalRemainingPrincipal = round2(
      activeLoans.reduce((s, l) => s + getLoanRemainingPrincipal(l), 0)
    );
    const totalMonthlyEmi = round2(
      activeLoans.reduce((s, l) => s + calculateEmiSchedule(l.principal, l.annualRate, l.months).emi, 0)
    );

    if (!loans.some((l) => l.sheetRow === local.selectedLoanRow)) {
      local.selectedLoanRow = activeLoans[0]?.sheetRow ?? loans[0]?.sheetRow ?? null;
    }
    const selLoan = loans.find((l) => l.sheetRow === local.selectedLoanRow) || null;
    if (!local.payWallet || !state.wallets.includes(local.payWallet)) {
      local.payWallet = selLoan?.recvWallet || state.wallets[0] || '';
    }

    const goalSlots = getDynamicGoalSlots(state.goals, state.savingsMetrics.netFlow, true);
    const allGoalNames = [GENERAL_SAVINGS_SLOT, ...state.goals.map((g) => g.name)];

    if (!local.draft) {
      local.draft = loans.map((l) => ({ ...l }));
    }

    const nowYm = getNowBangkok().yearMonth;

    let selectedLoanSectionHtml = `<div class="empty-state">ยังไม่มีสัญญาเงินกู้ในระบบ — กดเปิดสัญญาใหม่ด้านบนเพื่อจำลองการกู้จากคลังออม</div>`;

    if (selLoan) {
      const emiInfo = calculateEmiSchedule(selLoan.principal, selLoan.annualRate, selLoan.months);
      const isFinished = selLoan.paidMonths >= selLoan.months;
      const nextRow = !isFinished ? emiInfo.schedule[selLoan.paidMonths] : null;
      const alreadyPaidThisMonth = selLoan.lastPaid === nowYm;
      const canPay = !isFinished && (!alreadyPaidThisMonth || local.allowEarlyPay);
      const remPrincipal = getLoanRemainingPrincipal(selLoan);
      const progressPct = Math.min(100, round2((selLoan.paidMonths / selLoan.months) * 100));

      selectedLoanSectionHtml = `
        <section class="card stack-md">
          <div class="row-between">
            <div>
              <h2 class="card-title" style="font-size:17px;">📄 รายละเอียดสัญญา & ตารางผ่อนชำระ (Amortization)</h2>
              <p class="card-subtitle">เลือกสัญญาเพื่อดูตาราง EMI และกดชำระค่างวดคืนกลับเข้า Goal</p>
            </div>
            <select id="loan-select" class="select" style="width:auto; min-width:280px;">
              ${loans
                .map(
                  (l) =>
                    `<option value="${l.sheetRow}" ${l.sheetRow === selLoan.sheetRow ? 'selected' : ''}>${escapeHtml(l.title)} (${l.paidMonths}/${l.months} งวด • ${escapeHtml(l.sourceGoal)})</option>`
                )
                .join('')}
            </select>
          </div>

          <div class="callout">
            <div class="row-between">
              <span><strong>${escapeHtml(selLoan.title)}</strong> • แหล่งเงิน: <strong>${escapeHtml(selLoan.sourceGoal)}</strong> • ดอกเบี้ย: <strong>${selLoan.annualRate.toFixed(2)}%/ปี</strong></span>
              <span class="badge ${isFinished ? 'badge-income' : 'badge-savings'}">${escapeHtml(selLoan.status)}</span>
            </div>
            <div class="progress-track" style="margin-top:6px;">
              <div class="progress-fill" style="width:${progressPct}%;"></div>
            </div>
            <span style="font-size:12px;">ชำระแล้ว ${selLoan.paidMonths} / ${selLoan.months} งวด (${progressPct.toFixed(0)}%) ${selLoan.lastPaid ? `• จ่ายล่าสุดเดือน ${escapeHtml(selLoan.lastPaid)}` : ''}</span>
          </div>

          <div class="grid-4">
            <div class="metric-card">
              <div class="metric-label">ยอดชำระต่องวด (EMI)</div>
              <div class="metric-value text-savings">${formatCurrency(emiInfo.emi)}</div>
            </div>
            <div class="metric-card">
              <div class="metric-label">เงินต้นคงเหลือ</div>
              <div class="metric-value">${formatCurrency(remPrincipal)}</div>
            </div>
            <div class="metric-card">
              <div class="metric-label">ดอกเบี้ยทั้งสัญญา</div>
              <div class="metric-value text-invest">${formatCurrency(emiInfo.totalInterest)}</div>
            </div>
            <div class="metric-card">
              <div class="metric-label">ยอดชำระรวมทั้งสัญญา</div>
              <div class="metric-value">${formatCurrency(emiInfo.totalPayment)}</div>
            </div>
          </div>

          ${
            !isFinished && nextRow
              ? `
            <div class="recheck-box">
              <div style="font-weight:700;">💳 ชำระค่างวดถัดไป: งวดที่ ${nextRow.month} / ${selLoan.months}</div>
              <div class="recheck-line">
                <span>คืนเงินต้น (Principal)</span>
                <strong class="mono">${formatCurrency(nextRow.principalPayment)}</strong>
              </div>
              <div class="recheck-line">
                <span>ดอกเบี้ย (Interest)</span>
                <strong class="mono">${formatCurrency(nextRow.interestPayment)}</strong>
              </div>
              <div class="grid-2" style="margin-top:6px;">
                <div class="form-group">
                  <label class="form-label" for="loan-pay-wallet">ชำระจากกระเป๋า</label>
                  <select id="loan-pay-wallet" class="select">
                    ${state.wallets
                      .map(
                        (w) =>
                          `<option value="${escapeHtml(w)}" ${w === local.payWallet ? 'selected' : ''}>${escapeHtml(w)}</option>`
                      )
                      .join('')}
                  </select>
                </div>
                <div class="stack-sm" style="justify-content:center;">
                  <label class="checkbox-row">
                    <input type="checkbox" id="loan-int-to-goal" ${local.addInterestToGoal ? 'checked' : ''} />
                    <span>🎁 ทบดอกเบี้ย (${formatCurrency(nextRow.interestPayment)}) กลับเข้า <strong>${escapeHtml(selLoan.sourceGoal)}</strong> ด้วย</span>
                  </label>
                  ${
                    alreadyPaidThisMonth
                      ? `
                    <label class="checkbox-row">
                      <input type="checkbox" id="loan-early-pay" ${local.allowEarlyPay ? 'checked' : ''} />
                      <span class="text-warning">ปลดล็อกจ่ายล่วงหน้า (เดือนนี้ ${escapeHtml(nowYm)} จ่ายแล้ว)</span>
                    </label>
                  `
                      : ''
                  }
                </div>
              </div>
              <button type="button" id="btn-pay-installment" class="btn btn-primary" ${canPay ? '' : 'disabled'}>
                ${
                  canPay
                    ? `✅ จ่ายงวดที่ ${nextRow.month} (${formatCurrency(emiInfo.emi)}) & คืนเงินเข้า ${escapeHtml(selLoan.sourceGoal)}`
                    : `🔒 ชำระงวดเดือน ${escapeHtml(nowYm)} ไปแล้ว (ติ๊กปลดล็อกหากต้องการจ่ายล่วงหน้า)`
                }
              </button>
            </div>
          `
              : `<div class="callout">🎉 ปิดสัญญาเงินกู้นี้เรียบร้อยแล้ว! คืนเงินต้นกลับเข้า "${escapeHtml(selLoan.sourceGoal)}" ครบทุกงวด</div>`
          }

          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>งวดที่</th>
                  <th class="num-col">ยอดชำระ (EMI)</th>
                  <th class="num-col">ตัดเงินต้น</th>
                  <th class="num-col">จ่ายดอกเบี้ย</th>
                  <th class="num-col">เงินต้นคงเหลือ</th>
                  <th>สถานะ</th>
                </tr>
              </thead>
              <tbody>
                ${emiInfo.schedule
                  .map((row) => {
                    const paid = row.month <= selLoan.paidMonths;
                    return `
                      <tr class="${paid ? 'row-paid' : ''}">
                        <td class="mono"><strong>#${row.month}</strong></td>
                        <td class="num-col mono">${formatCurrency(row.emi)}</td>
                        <td class="num-col mono">${formatCurrency(row.principalPayment)}</td>
                        <td class="num-col mono">${formatCurrency(row.interestPayment)}</td>
                        <td class="num-col mono">${formatCurrency(row.remainingBalance)}</td>
                        <td><span class="badge ${paid ? 'badge-income' : 'badge-neutral'}">${paid ? '✅ จ่ายแล้ว' : '⏳ รอชำระ'}</span></td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </section>
      `;
    }

    container.innerHTML = `
      <div class="stack-lg">
        <!-- Overview KPIs -->
        <div class="grid-3">
          <div class="metric-card">
            <div class="metric-label"><span>🏦 สัญญากำลังผ่อน (Active Loans)</span></div>
            <div class="metric-value text-savings">${activeLoans.length} สัญญา</div>
            <div class="metric-foot">ทั้งหมด ${loans.length} สัญญาในระบบ</div>
          </div>
          <div class="metric-card">
            <div class="metric-label"><span>💸 เงินต้นค้างคืนคลังรวม</span></div>
            <div class="metric-value text-warning">${formatCurrency(totalRemainingPrincipal)}</div>
            <div class="metric-foot">ยอดที่ต้องทยอยคืนกลับเข้า Goal</div>
          </div>
          <div class="metric-card">
            <div class="metric-label"><span>📅 ภาระค่างวดรวมต่อเดือน</span></div>
            <div class="metric-value">${formatCurrency(totalMonthlyEmi)}</div>
            <div class="metric-foot">รวมทุกสัญญาที่ยังเปิดอยู่</div>
          </div>
        </div>

        <!-- Open New Loan Contract -->
        <details class="expander" ${loans.length === 0 ? 'open' : ''}>
          <summary>➕ เปิดสัญญาเงินกู้ก้อนใหม่ (Add New Loan Contract & Deduct from Goal)</summary>
          <div class="expander-body">
            <form id="loan-add-form" class="stack-sm">
              <p class="form-hint">💡 เลือกหักเงินต้นจาก Goal ที่ต้องการ (เช่น Emergency Fund เพื่อกันงบเป้าหมายอื่นไว้) ระบบจะบันทึก <code>กู้เงินออม</code> และโอนเงินเข้ากระเป๋าที่เลือกอัตโนมัติ</p>
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label" for="loan-title">ชื่อสัญญา</label>
                  <input id="loan-title" class="input" type="text" required placeholder="เช่น ผ่อน iPad Air 0%, ซ่อมรถฉุกเฉิน" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="loan-source-goal">🎯 แหล่งเงินออมที่จะยืม (หักจาก Goal นี้)</label>
                  <select id="loan-source-goal" class="select">
                    ${goalSlots
                      .map(
                        (s) =>
                          `<option value="${escapeHtml(s.name)}" data-limit="${s.limit}">${escapeHtml(s.label)}</option>`
                      )
                      .join('')}
                  </select>
                </div>
              </div>
              <div class="grid-4">
                <div class="form-group">
                  <label class="form-label" for="loan-principal">เงินต้น (บาท)</label>
                  <input id="loan-principal" class="input mono" type="number" step="100" min="1" required placeholder="10000" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="loan-rate">ดอกเบี้ย (%/ปี — ใส่ 0 ได้)</label>
                  <input id="loan-rate" class="input mono" type="number" step="0.1" min="0" value="0" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="loan-months">ระยะเวลา (เดือน)</label>
                  <input id="loan-months" class="input mono" type="number" step="1" min="1" max="120" value="6" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="loan-recv-wallet">กระเป๋าที่รับเงินกู้</label>
                  <select id="loan-recv-wallet" class="select">
                    ${state.wallets.map((w) => `<option value="${escapeHtml(w)}">${escapeHtml(w)}</option>`).join('')}
                  </select>
                </div>
              </div>
              <button type="submit" class="btn btn-primary">💾 เปิดสัญญาเงินกู้ใหม่ & หักยอดจาก Goal ทันที</button>
            </form>
          </div>
        </details>

        <!-- Selected Contract Schedule & Pay -->
        ${selectedLoanSectionHtml}

        <!-- Manage All Contracts Table -->
        <details class="expander">
          <summary>🛠️ แก้ไข / ลบสัญญาเงินกู้ทั้งหมด (Contracts Editor)</summary>
          <div class="expander-body stack-sm">
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>ชื่อสัญญา</th>
                    <th>เงินต้น</th>
                    <th>ดอกเบี้ย %</th>
                    <th>เดือน</th>
                    <th>จ่ายแล้ว</th>
                    <th>แหล่งเงิน (Goal)</th>
                    <th>สถานะ</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  ${local.draft
                    .map(
                      (l, idx) => `
                    <tr>
                      <td><input class="table-input l-title" data-idx="${idx}" value="${escapeHtml(l.title)}" /></td>
                      <td><input type="number" class="table-input mono l-prin" data-idx="${idx}" value="${l.principal}" style="width:95px;" /></td>
                      <td><input type="number" step="0.1" class="table-input mono l-rate" data-idx="${idx}" value="${l.annualRate}" style="width:72px;" /></td>
                      <td><input type="number" class="table-input mono l-mon" data-idx="${idx}" value="${l.months}" style="width:65px;" /></td>
                      <td><input type="number" class="table-input mono l-paid" data-idx="${idx}" value="${l.paidMonths}" style="width:65px;" /></td>
                      <td>
                        <select class="table-input l-goal" data-idx="${idx}">
                          ${allGoalNames
                            .map(
                              (gn) =>
                                `<option value="${escapeHtml(gn)}" ${gn === l.sourceGoal ? 'selected' : ''}>${escapeHtml(gn)}</option>`
                            )
                            .join('')}
                        </select>
                      </td>
                      <td>
                        <select class="table-input l-status" data-idx="${idx}">
                          <option value="🟢 กำลังผ่อน" ${l.status === '🟢 กำลังผ่อน' ? 'selected' : ''}>🟢 กำลังผ่อน</option>
                          <option value="✅ ปิดสัญญาแล้ว" ${l.status === '✅ ปิดสัญญาแล้ว' ? 'selected' : ''}>✅ ปิดสัญญาแล้ว</option>
                        </select>
                      </td>
                      <td><button type="button" class="btn btn-ghost btn-sm l-del" data-idx="${idx}">✕</button></td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
            <div class="row-between">
              <span class="form-hint">แก้ไขพารามิเตอร์สัญญาหรือสถานะได้โดยตรงแล้วกดบันทึก</span>
              <button type="button" id="btn-loans-save" class="btn btn-primary btn-sm">💾 บันทึกตารางสัญญา</button>
            </div>
          </div>
        </details>
      </div>
    `;

    // Event bindings
    container.querySelector('#loan-add-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = container.querySelector('#loan-title').value.trim();
      const sourceSel = container.querySelector('#loan-source-goal');
      const sourceGoal = sourceSel.value;
      const limitVal = Number(sourceSel.selectedOptions[0]?.dataset.limit);
      const principal = Number(container.querySelector('#loan-principal').value);
      const annualRate = Number(container.querySelector('#loan-rate').value) || 0;
      const months = Math.max(1, Math.floor(Number(container.querySelector('#loan-months').value) || 1));
      const recvWallet = container.querySelector('#loan-recv-wallet').value;

      if (!principal || principal <= 0) {
        showToast('กรุณาระบุเงินต้นมากกว่า 0 บาท', 'warning');
        return;
      }
      if (sourceGoal !== GENERAL_SAVINGS_SLOT && Number.isFinite(limitVal) && principal > limitVal + 0.01) {
        showToast(
          `ยอดเงินใน "${sourceGoal}" มีอยู่ ${formatCurrency(limitVal)} ไม่พอสำหรับกู้ ${formatCurrency(principal)}`,
          'error'
        );
        return;
      }

      try {
        await store.createLoan({ title, principal, annualRate, months, sourceGoal, recvWallet });
        local.draft = null;
        render(container, store.getState());
        showToast(`เปิดสัญญา "${title}" หักจาก ${sourceGoal} เรียบร้อย!`, 'success');
      } catch (err) {
        showToast(`เปิดสัญญาไม่สำเร็จ: ${err.message}`, 'error');
      }
    });

    container.querySelector('#loan-select')?.addEventListener('change', (e) => {
      local.selectedLoanRow = Number(e.target.value);
      local.allowEarlyPay = false;
      render(container, store.getState());
    });

    container.querySelector('#loan-pay-wallet')?.addEventListener('change', (e) => {
      local.payWallet = e.target.value;
    });

    container.querySelector('#loan-int-to-goal')?.addEventListener('change', (e) => {
      local.addInterestToGoal = e.target.checked;
    });

    container.querySelector('#loan-early-pay')?.addEventListener('change', (e) => {
      local.allowEarlyPay = e.target.checked;
      render(container, store.getState());
    });

    container.querySelector('#btn-pay-installment')?.addEventListener('click', async () => {
      if (!selLoan) return;
      try {
        const res = await store.payLoanInstallment(selLoan, {
          payWallet: local.payWallet,
          addInterestToGoal: local.addInterestToGoal,
        });
        local.draft = null;
        local.allowEarlyPay = false;
        render(container, store.getState());
        if (res) {
          showToast(
            `ชำระงวดที่ ${res.nextPaidCount} สำเร็จ! คืน ${formatCurrency(res.goalReturnAmt)} กลับเข้า "${selLoan.sourceGoal}"`,
            'success'
          );
        }
      } catch (err) {
        showToast(`ชำระค่างวดไม่สำเร็จ: ${err.message}`, 'error');
      }
    });

    const ensureLoanDraft = () => {
      if (!Array.isArray(local.draft)) {
        local.draft = (store.getState().loans || []).map((l) => ({ ...l }));
      }
      return local.draft;
    };

    // Editor bindings
    const bindField = (sel, prop, isNum = false) => {
      container.querySelectorAll(sel).forEach((el) => {
        el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
          const draft = ensureLoanDraft();
          if (draft[Number(el.dataset.idx)]) {
            draft[Number(el.dataset.idx)][prop] = isNum ? Number(el.value) || 0 : el.value;
          }
        });
      });
    };
    bindField('.l-title', 'title');
    bindField('.l-prin', 'principal', true);
    bindField('.l-rate', 'annualRate', true);
    bindField('.l-mon', 'months', true);
    bindField('.l-paid', 'paidMonths', true);
    bindField('.l-goal', 'sourceGoal');
    bindField('.l-status', 'status');

    container.querySelectorAll('.l-del').forEach((btn) => {
      btn.addEventListener('click', () => {
        const draft = ensureLoanDraft();
        draft.splice(Number(btn.dataset.idx), 1);
        render(container, store.getState());
      });
    });

    container.querySelector('#btn-loans-save')?.addEventListener('click', async () => {
      try {
        const draft = ensureLoanDraft();
        await store.saveLoansTable(draft);
        local.draft = null;
        render(container, store.getState());
        showToast('บันทึกตารางสัญญาเงินกู้เรียบร้อย!', 'success');
      } catch (err) {
        showToast(`บันทึกสัญญาไม่สำเร็จ: ${err.message}`, 'error');
      }
    });
  }

  return {
    render,
    unmount: () => {
      local.draft = null;
    },
  };
}
