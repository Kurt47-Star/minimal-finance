/**
 * View 4: Goals (`js/views/goals.js`)
 * Priority-sorted savings goals with progress bars, unallocated savings pool calculation,
 * add new goal form, and full inline editor (edit/delete).
 */

import { store } from '../state/store.js';
import { PRIORITY_LEVELS, computeGoalsSummary } from '../services/financeEngine.js';
import { escapeHtml, formatCurrency } from '../services/formatters.js';
import { showToast } from '../components/modal.js';

export function createGoalsView() {
  const local = {
    draft: null,
  };

  function render(container, state) {
    const totalSav = state.savingsMetrics.netFlow;
    const { sortedGoals, totalAllocated, unallocated } = computeGoalsSummary(state.goals, totalSav);

    if (!local.draft) {
      local.draft = state.goals.map((g) => ({ ...g }));
    }

    container.innerHTML = `
      <div class="stack-lg">
        <!-- Summary Metrics -->
        <div class="grid-3">
          <div class="metric-card">
            <div class="metric-label"><span>🐷 คลังเงินออมสุทธิ (Total Savings Pool)</span></div>
            <div class="metric-value text-savings">${formatCurrency(totalSav)}</div>
            <div class="metric-foot">รวมยอดฝากออมสุทธิทั้งหมด</div>
          </div>
          <div class="metric-card">
            <div class="metric-label"><span>🎯 จัดสรรลงเป้าหมายแล้ว (Allocated)</span></div>
            <div class="metric-value">${formatCurrency(totalAllocated)}</div>
            <div class="metric-foot">${sortedGoals.length} เป้าหมาย</div>
          </div>
          <div class="metric-card">
            <div class="metric-label"><span>📦 คลังออมทั่วไป (Unallocated)</span></div>
            <div class="metric-value ${unallocated < 0 ? 'text-danger' : 'text-income'}">${formatCurrency(unallocated)}</div>
            <div class="metric-foot">${unallocated < 0 ? 'ยอดจัดสรรเกินคลังจริง (อาจมีเงินกู้ออมค้าง)' : 'พร้อมจัดสรรหรือสำรองไว้ใช้'}</div>
          </div>
        </div>

        <!-- Goal Progress Cards -->
        <section class="stack-sm">
          <div class="row-between">
            <h1 class="card-title" style="font-size:18px;">🎯 เป้าหมายออมเงิน (เรียงตามความสำคัญ)</h1>
          </div>
          ${
            sortedGoals.length === 0
              ? `<div class="empty-state">ยังไม่มีเป้าหมายออมเงิน — เพิ่มเป้าหมายแรกได้ด้านล่าง</div>`
              : `
            <div class="grid-3">
              ${sortedGoals
                .map((g) => {
                  const isDone = g.pct >= 100;
                  return `
                    <article class="goal-card">
                      <div class="goal-card-head">
                        <div class="row-wrap" style="gap:10px;">
                          <span class="goal-icon">${escapeHtml(g.icon)}</span>
                          <div>
                            <div style="font-weight:700; font-size:15px;">${escapeHtml(g.name)}</div>
                            <span class="badge ${isDone ? 'badge-income' : 'badge-neutral'}" style="margin-top:3px;">${escapeHtml(g.priority)}</span>
                          </div>
                        </div>
                        <strong class="mono" style="font-size:15px; color:var(--accent-primary);">${g.pct.toFixed(1)}%</strong>
                      </div>
                      <div class="progress-track">
                        <div class="progress-fill" style="width:${g.pct}%;"></div>
                      </div>
                      <div class="row-between" style="font-size:13px;">
                        <span class="text-secondary">สะสมแล้ว <strong class="mono">${formatCurrency(g.saved)}</strong></span>
                        <span class="text-muted">เป้า <strong class="mono">${formatCurrency(g.target)}</strong></span>
                      </div>
                      <div style="font-size:12px;" class="${isDone ? 'text-income' : 'text-muted'}">
                        ${isDone ? '✅ บรรลุเป้าหมายเรียบร้อยแล้ว!' : `ขาดอีก ${formatCurrency(g.remaining)}`}
                      </div>
                    </article>
                  `;
                })
                .join('')}
            </div>
          `
          }
        </section>

        <!-- Add & Edit Goals -->
        <div class="grid-sidebar-split">
          <section class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">➕ เพิ่มเป้าหมายใหม่ (Add Goal)</h2>
                <p class="card-subtitle">กำหนดไอคอน เป้าหมาย และระดับความสำคัญ</p>
              </div>
            </div>
            <form id="goal-add-form" class="stack-sm">
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label" for="goal-icon">ไอคอน (Emoji)</label>
                  <input id="goal-icon" class="input" type="text" value="🎯" maxlength="4" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="goal-priority">ความสำคัญ</label>
                  <select id="goal-priority" class="select">
                    ${PRIORITY_LEVELS.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="form-group">
                <label class="form-label" for="goal-name">ชื่อเป้าหมาย</label>
                <input id="goal-name" class="input" type="text" required placeholder="เช่น Emergency Fund, ทริปยุโรป" />
              </div>
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label" for="goal-target">เป้าหมาย (บาท)</label>
                  <input id="goal-target" class="input mono" type="number" step="100" min="1" required placeholder="50000" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="goal-saved">สะสมแล้วเริ่มต้น (บาท)</label>
                  <input id="goal-saved" class="input mono" type="number" step="100" min="0" value="0" />
                </div>
              </div>
              <button type="submit" class="btn btn-primary btn-block">💾 เพิ่มเป้าหมายออมเงิน</button>
            </form>
          </section>

          <section class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">✏️ แก้ไข / ลบเป้าหมาย (Goals Editor)</h2>
                <p class="card-subtitle">ปรับเป้าหมาย ยอดสะสม หรือความสำคัญ แล้วกดบันทึก</p>
              </div>
              <button type="button" id="btn-goals-save" class="btn btn-primary btn-sm">💾 บันทึกทั้งหมด</button>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th style="width:64px;">ไอคอน</th>
                    <th>ชื่อเป้าหมาย</th>
                    <th style="width:125px;">เป้าหมาย (฿)</th>
                    <th style="width:125px;">สะสมแล้ว (฿)</th>
                    <th style="width:185px;">ความสำคัญ</th>
                    <th style="width:48px;"></th>
                  </tr>
                </thead>
                <tbody>
                  ${local.draft
                    .map(
                      (g, idx) => `
                    <tr>
                      <td><input class="table-input g-icon" data-idx="${idx}" value="${escapeHtml(g.icon)}" style="min-width:44px; text-align:center;" /></td>
                      <td><input class="table-input g-name" data-idx="${idx}" value="${escapeHtml(g.name)}" /></td>
                      <td><input type="number" step="100" class="table-input mono g-target" data-idx="${idx}" value="${g.target}" /></td>
                      <td><input type="number" step="100" class="table-input mono g-saved" data-idx="${idx}" value="${g.saved}" /></td>
                      <td>
                        <select class="table-input g-pri" data-idx="${idx}">
                          ${PRIORITY_LEVELS.map(
                            (p) => `<option value="${escapeHtml(p)}" ${p === g.priority ? 'selected' : ''}>${escapeHtml(p)}</option>`
                          ).join('')}
                        </select>
                      </td>
                      <td><button type="button" class="btn btn-ghost btn-sm g-del" data-idx="${idx}" title="ลบเป้าหมาย">✕</button></td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    `;

    // Bind add form
    container.querySelector('#goal-add-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const icon = container.querySelector('#goal-icon').value.trim() || '🎯';
      const priority = container.querySelector('#goal-priority').value;
      const name = container.querySelector('#goal-name').value.trim();
      const target = Number(container.querySelector('#goal-target').value);
      const saved = Number(container.querySelector('#goal-saved').value) || 0;
      if (!name || !target || target <= 0) return;

      try {
        await store.addGoal({ icon, name, target, saved, priority });
        local.draft = null;
        render(container, store.getState());
        showToast(`เพิ่มเป้าหมาย "${name}" เรียบร้อยแล้ว!`, 'success');
      } catch (err) {
        showToast(`เพิ่มเป้าหมายไม่สำเร็จ: ${err.message}`, 'error');
      }
    });

    const ensureDraft = () => {
      if (!Array.isArray(local.draft)) {
        local.draft = (store.getState().goals || []).map((g) => ({ ...g }));
      }
      return local.draft;
    };

    // Bind inline editor
    container.querySelectorAll('.g-icon').forEach((el) => {
      el.addEventListener('input', () => {
        const draft = ensureDraft();
        if (draft[Number(el.dataset.idx)]) draft[Number(el.dataset.idx)].icon = el.value;
      });
    });
    container.querySelectorAll('.g-name').forEach((el) => {
      el.addEventListener('input', () => {
        const draft = ensureDraft();
        if (draft[Number(el.dataset.idx)]) draft[Number(el.dataset.idx)].name = el.value;
      });
    });
    container.querySelectorAll('.g-target').forEach((el) => {
      el.addEventListener('input', () => {
        const draft = ensureDraft();
        if (draft[Number(el.dataset.idx)]) draft[Number(el.dataset.idx)].target = Number(el.value) || 0;
      });
    });
    container.querySelectorAll('.g-saved').forEach((el) => {
      el.addEventListener('input', () => {
        const draft = ensureDraft();
        if (draft[Number(el.dataset.idx)]) draft[Number(el.dataset.idx)].saved = Number(el.value) || 0;
      });
    });
    container.querySelectorAll('.g-pri').forEach((el) => {
      el.addEventListener('change', () => {
        const draft = ensureDraft();
        if (draft[Number(el.dataset.idx)]) draft[Number(el.dataset.idx)].priority = el.value;
      });
    });
    container.querySelectorAll('.g-del').forEach((btn) => {
      btn.addEventListener('click', () => {
        const draft = ensureDraft();
        draft.splice(Number(btn.dataset.idx), 1);
        render(container, store.getState());
      });
    });

    container.querySelector('#btn-goals-save')?.addEventListener('click', async () => {
      try {
        const draft = ensureDraft();
        const valid = draft.filter((g) => String(g.name || '').trim() !== '');
        await store.saveGoalsTable(valid);
        local.draft = null;
        render(container, store.getState());
        showToast('บันทึกการเปลี่ยนแปลงเป้าหมายเรียบร้อย!', 'success');
      } catch (err) {
        showToast(`บันทึกเป้าหมายไม่สำเร็จ: ${err.message}`, 'error');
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
