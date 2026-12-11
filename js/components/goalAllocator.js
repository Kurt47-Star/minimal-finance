/**
 * Goal Allocator Component for Savings Deposits / Withdrawals / Loans / Repayments.
 * Supports Single Goal slot and Multi-Goal percentage Split with live THB calculation.
 */

import { getDynamicGoalSlots } from '../services/financeEngine.js';
import { escapeHtml, formatCurrency, round2 } from '../services/formatters.js';

export function renderGoalAllocator(
  container,
  { goals, totalSavingsPool, outstandingLoan, isWithdraw, allocState, amount, onChange }
) {
  const slots = getDynamicGoalSlots(goals, totalSavingsPool, isWithdraw);
  if (!allocState.singleGoal || !slots.some((s) => s.name === allocState.singleGoal)) {
    allocState.singleGoal = slots[0]?.name || '';
  }

  if (allocState.mode === 'split' && allocState.splits.length === 0) {
    const initial = slots.slice(0, Math.min(2, slots.length));
    const evenPct = initial.length > 0 ? round2(100 / initial.length) : 100;
    allocState.splits = initial.map((s, idx) => ({
      goalName: s.name,
      pct: idx === initial.length - 1 ? round2(100 - evenPct * (initial.length - 1)) : evenPct,
    }));
  }

  const totalPct = round2(allocState.splits.reduce((acc, s) => acc + (Number(s.pct) || 0), 0));
  const numAmount = Number(amount) || 0;

  container.innerHTML = `
    <div class="stack-sm">
      <div class="callout">
        <div class="row-between">
          <span>💰 คลังเงินออมสุทธิปัจจุบัน: <strong class="mono">${formatCurrency(totalSavingsPool)}</strong></span>
          ${
            outstandingLoan > 0
              ? `<span class="text-warning">⚠️ หนี้ค้างคืนคลัง: <strong class="mono">${formatCurrency(outstandingLoan)}</strong></span>`
              : ''
          }
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">รูปแบบการจัดสรรเงินออม</label>
        <div class="segmented segmented-full" id="ga-mode-seg">
          <button type="button" class="seg-btn ${allocState.mode === 'single' ? 'active' : ''}" data-mode="single">🎯 เป้าหมายเดียว (Single)</button>
          <button type="button" class="seg-btn ${allocState.mode === 'split' ? 'active' : ''}" data-mode="split">🔀 แบ่งหลายเป้าหมาย (Split)</button>
        </div>
      </div>

      ${
        allocState.mode === 'single'
          ? `
        <div class="form-group">
          <label class="form-label" for="ga-single-select">เลือกเป้าหมายออมเงิน (Goal Slot)</label>
          <select id="ga-single-select" class="select">
            ${slots
              .map(
                (s) =>
                  `<option value="${escapeHtml(s.name)}" ${s.name === allocState.singleGoal ? 'selected' : ''}>${escapeHtml(s.label)}</option>`
              )
              .join('')}
          </select>
        </div>
      `
          : `
        <div class="stack-sm">
          <div class="row-between">
            <span class="form-label" style="margin:0;">เลือกและกำหนดสัดส่วน (%) รวมให้ได้ 100%</span>
            <span class="badge ${Math.abs(totalPct - 100) <= 0.1 ? 'badge-income' : 'badge-danger'} mono">
              รวม ${totalPct.toFixed(1)}%
            </span>
          </div>
          ${allocState.splits
            .map((sp, idx) => {
              const thb = round2(numAmount * ((Number(sp.pct) || 0) / 100));
              return `
                <div class="row-wrap" style="background:var(--bg-surface-subtle); padding:8px 10px; border-radius:8px;">
                  <select class="select ga-split-goal" data-idx="${idx}" style="flex:2; min-width:160px;">
                    ${slots
                      .map(
                        (s) =>
                          `<option value="${escapeHtml(s.name)}" ${s.name === sp.goalName ? 'selected' : ''}>${escapeHtml(s.label)}</option>`
                      )
                      .join('')}
                  </select>
                  <input type="number" step="0.5" min="0" max="100" class="input mono ga-split-pct" data-idx="${idx}" value="${sp.pct}" style="width:90px;" />
                  <span class="mono text-muted" style="min-width:92px; text-align:right;">${formatCurrency(thb)}</span>
                  ${
                    allocState.splits.length > 1
                      ? `<button type="button" class="btn btn-ghost btn-sm ga-split-rm" data-idx="${idx}">✕</button>`
                      : ''
                  }
                </div>
              `;
            })
            .join('')}
          <div class="row-wrap">
            <button type="button" class="btn btn-sm" id="ga-add-split">➕ เพิ่มสล็อต</button>
            <button type="button" class="btn btn-sm btn-ghost" id="ga-balance-split">⚖️ หารเท่ากัน</button>
          </div>
        </div>
      `
      }
    </div>
  `;

  container.querySelector('#ga-mode-seg')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    allocState.mode = btn.dataset.mode;
    onChange?.();
  });

  container.querySelector('#ga-single-select')?.addEventListener('change', (e) => {
    allocState.singleGoal = e.target.value;
    onChange?.();
  });

  container.querySelectorAll('.ga-split-goal').forEach((sel) => {
    sel.addEventListener('change', () => {
      allocState.splits[Number(sel.dataset.idx)].goalName = sel.value;
      onChange?.();
    });
  });

  container.querySelectorAll('.ga-split-pct').forEach((inp) => {
    inp.addEventListener('input', () => {
      allocState.splits[Number(inp.dataset.idx)].pct = Number(inp.value) || 0;
      // Update badge & amounts live without losing focus
      const pctSum = round2(allocState.splits.reduce((acc, s) => acc + (Number(s.pct) || 0), 0));
      const badge = container.querySelector('.badge');
      if (badge) {
        badge.textContent = `รวม ${pctSum.toFixed(1)}%`;
        badge.className = `badge ${Math.abs(pctSum - 100) <= 0.1 ? 'badge-income' : 'badge-danger'} mono`;
      }
      const row = inp.closest('.row-wrap');
      const amtSpan = row?.querySelector('.mono.text-muted');
      if (amtSpan) {
        amtSpan.textContent = formatCurrency(round2((Number(amount) || 0) * ((Number(inp.value) || 0) / 100)));
      }
    });
  });

  container.querySelectorAll('.ga-split-rm').forEach((btn) => {
    btn.addEventListener('click', () => {
      allocState.splits.splice(Number(btn.dataset.idx), 1);
      onChange?.();
    });
  });

  container.querySelector('#ga-add-split')?.addEventListener('click', () => {
    const unused = slots.find((s) => !allocState.splits.some((sp) => sp.goalName === s.name)) || slots[0];
    const rem = Math.max(0, round2(100 - allocState.splits.reduce((a, s) => a + (Number(s.pct) || 0), 0)));
    allocState.splits.push({ goalName: unused?.name || '', pct: rem });
    onChange?.();
  });

  container.querySelector('#ga-balance-split')?.addEventListener('click', () => {
    const n = allocState.splits.length;
    if (n === 0) return;
    const each = round2(100 / n);
    allocState.splits.forEach((sp, i) => {
      sp.pct = i === n - 1 ? round2(100 - each * (n - 1)) : each;
    });
    onChange?.();
  });
}

export function resolveAllocations(allocState, amount) {
  const amt = Number(amount) || 0;
  if (allocState.mode === 'single') {
    return {
      ok: true,
      allocations: [{ goalName: allocState.singleGoal, pct: 100, amount: round2(amt) }],
    };
  }

  const totalPct = round2(allocState.splits.reduce((s, sp) => s + (Number(sp.pct) || 0), 0));
  if (Math.abs(totalPct - 100) > 0.1) {
    return {
      ok: false,
      error: `สัดส่วนรวมต้องเท่ากับ 100% (ตอนนี้รวมได้ ${totalPct.toFixed(1)}%)`,
    };
  }

  let running = 0;
  const allocations = allocState.splits.map((sp, idx) => {
    const val =
      idx === allocState.splits.length - 1
        ? round2(amt - running)
        : round2(amt * ((Number(sp.pct) || 0) / 100));
    running = round2(running + val);
    return { goalName: sp.goalName, pct: Number(sp.pct) || 0, amount: val };
  });

  return { ok: true, allocations };
}
