/**
 * View 2: Dashboard & Analytics (`js/views/dashboard.js`)
 * - Cycle selector + All Time view, Cycle Control (cut-off & new cycle), Multi-Wallet Balance Calibration
 * - 5 KPI cards (Net Wealth, Income, Expenses, Savings w/ pool & loan balance, Investments)
 * - Cycle-by-cycle Savings & Investments Comparison
 * - Smart Budget Tracker (toggle + inline editor + progress cards)
 * - Periodic Bar Analysis (Daily / Weekly / Monthly / Yearly) with category/sub-category filters & color grouping
 * - Expense Analysis: Donut (Main/Sub toggle), Horizontal Bar, Sub-category Breakdown Table, and Treemap down to bill notes
 */

import * as echarts from 'echarts';
import { store } from '../state/store.js';
import {
  cleanTypeName,
  computeCycleComparison,
  computeDashboardMetrics,
  computeWalletBalances,
  evaluateBudgets,
  filterTransactionsByCycle,
} from '../services/financeEngine.js';
import { escapeHtml, formatCurrency, formatNumber, round2 } from '../services/formatters.js';
import { showToast } from '../components/modal.js';

const CHART_PALETTE = [
  '#0d9488',
  '#e0523c',
  '#0284c7',
  '#d97706',
  '#16a34a',
  '#6366f1',
  '#ec4899',
  '#14b8a6',
  '#f59e0b',
  '#64748b',
];

function getBucketKey(tx, period) {
  const dt = tx.dateObj;
  if (!dt) return String(tx.dateOnly || 'Unknown');
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');

  if (period === 'daily') return `${y}-${m}-${d}`;
  if (period === 'monthly') return `${y}-${m}`;
  if (period === 'yearly') return `${y}`;
  // Weekly: ISO week start (Monday)
  const copy = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  const day = copy.getDay();
  const diff = (day === 0 ? -6 : 1) - day;
  copy.setDate(copy.getDate() + diff);
  return `W ${copy.getFullYear()}-${String(copy.getMonth() + 1).padStart(2, '0')}-${String(copy.getDate()).padStart(2, '0')}`;
}

export function createDashboardView() {
  const charts = new Map();
  let resizeHandler = null;

  const local = {
    budgetOpen: true,
    budgetDraft: null,
    period: 'daily', // 'daily' | 'weekly' | 'monthly' | 'yearly'
    barTypeFilter: 'ALL',
    barMainFilter: 'ALL',
    barSubFilter: 'ALL',
    barColorDim: 'type', // 'type' | 'mainCat' | 'subCat'
    pieLevel: 'mainCat', // 'mainCat' | 'subCat'
    treemapMainFilter: 'ALL',
  };

  function disposeCharts() {
    for (const inst of charts.values()) {
      try {
        inst.dispose();
      } catch {
        // ignore
      }
    }
    charts.clear();
    if (resizeHandler) {
      window.removeEventListener('resize', resizeHandler);
      resizeHandler = null;
    }
  }

  function mountChart(el, key, option) {
    if (!el) return;
    const prev = charts.get(key);
    if (prev) {
      try {
        prev.dispose();
      } catch {
        // ignore
      }
    }
    const inst = echarts.init(el);
    inst.setOption(option);
    charts.set(key, inst);
  }

  function getThemeColors() {
    const isDark = store.getResolvedTheme() === 'dark';
    return {
      isDark,
      text: isDark ? '#e2e8f0' : '#1e293b',
      muted: isDark ? '#94a3b8' : '#64748b',
      gridLine: isDark ? 'rgba(241, 245, 249, 0.08)' : 'rgba(15, 23, 42, 0.08)',
      tooltipBg: isDark ? '#19212c' : '#ffffff',
      tooltipBorder: isDark ? 'rgba(241, 245, 249, 0.14)' : 'rgba(15, 23, 42, 0.12)',
    };
  }

  function buildExpenseBudgetOptions(state) {
    const expMap = state.categoryDict?.['💸 รายจ่าย'] || {};
    const opts = new Set();
    for (const [m, subs] of Object.entries(expMap)) {
      opts.add(m);
      for (const s of subs) {
        if (s && s !== 'ทั่วไป') opts.add(`${m}: ${s}`);
      }
    }
    for (const b of state.budgets || []) {
      if (b.targetCategory) opts.add(b.targetCategory);
    }
    return [...opts].sort((a, b) => a.localeCompare(b, 'th'));
  }

  function render(container, state) {
    disposeCharts();

    const cyclesDesc = [...(state.cycles || [])].reverse();
    const selectedCycle =
      state.selectedCycleId === 'ALL_TIME'
        ? { id: 'ALL_TIME', name: '🌟 แสดงข้อมูลทั้งหมด (All Time)' }
        : cyclesDesc.find((c) => c.id === state.selectedCycleId) || cyclesDesc[0] || { id: 'ALL_TIME', name: 'All Time' };

    const { cycleTransactions, cumulativeTransactions } = filterTransactionsByCycle(
      state.transactions,
      selectedCycle
    );
    const metrics = computeDashboardMetrics(cycleTransactions);
    const { balances: cycleWalletBalances, netWealth: cycleNetWealth } = computeWalletBalances(
      cumulativeTransactions,
      state.wallets
    );
    const cycleComparison = computeCycleComparison(state.transactions, state.cycles);
    const budgetCards = evaluateBudgets(metrics.expenseRows, state.budgets);
    const budgetOptions = buildExpenseBudgetOptions(state);

    if (!local.budgetDraft) {
      local.budgetDraft = state.budgets.map((b) => ({ ...b }));
    }

    // Periodic bar filter options
    const cleanTypes = [...new Set(cycleTransactions.map((t) => cleanTypeName(t.type)))].sort();
    let barFiltered = cycleTransactions.filter(
      (t) => local.barTypeFilter === 'ALL' || cleanTypeName(t.type) === local.barTypeFilter
    );
    const barMainOptions = [...new Set(barFiltered.map((t) => t.mainCat))].sort((a, b) =>
      a.localeCompare(b, 'th')
    );
    if (local.barMainFilter !== 'ALL' && !barMainOptions.includes(local.barMainFilter)) {
      local.barMainFilter = 'ALL';
    }
    barFiltered = barFiltered.filter(
      (t) => local.barMainFilter === 'ALL' || t.mainCat === local.barMainFilter
    );
    const barSubOptions = [...new Set(barFiltered.map((t) => t.subCat))].sort((a, b) =>
      a.localeCompare(b, 'th')
    );
    if (local.barSubFilter !== 'ALL' && !barSubOptions.includes(local.barSubFilter)) {
      local.barSubFilter = 'ALL';
    }
    barFiltered = barFiltered.filter(
      (t) => local.barSubFilter === 'ALL' || t.subCat === local.barSubFilter
    );

    // Expense sub-category breakdown table
    const totalExp = metrics.expenses;
    const subStatsMap = new Map();
    for (const tx of metrics.expenseRows) {
      const key = `${tx.mainCat} › ${tx.subCat}`;
      const prev = subStatsMap.get(key) || {
        mainCat: tx.mainCat,
        subCat: tx.subCat,
        count: 0,
        sum: 0,
      };
      prev.count += 1;
      prev.sum = round2(prev.sum + tx.amount);
      subStatsMap.set(key, prev);
    }
    const subStats = [...subStatsMap.values()]
      .map((s) => ({
        ...s,
        avg: s.count > 0 ? round2(s.sum / s.count) : 0,
        share: totalExp > 0 ? round2((s.sum / totalExp) * 100) : 0,
      }))
      .sort((a, b) => b.sum - a.sum);

    const expMainCats = [...new Set(metrics.expenseRows.map((r) => r.mainCat))].sort((a, b) =>
      a.localeCompare(b, 'th')
    );
    if (local.treemapMainFilter !== 'ALL' && !expMainCats.includes(local.treemapMainFilter)) {
      local.treemapMainFilter = 'ALL';
    }

    const activeCycle = state.cycles.find((c) => c.status === 'ACTIVE');

    container.innerHTML = `
      <div class="stack-lg">
        <!-- Top Bar: Title + Cycle Selector -->
        <div class="card card-compact">
          <div class="row-between">
            <div>
              <h1 class="card-title" style="font-size:19px;">📊 Dashboard & Analytics</h1>
              <p class="card-subtitle">วิเคราะห์ภาพรวมการเงินตามรอบบัญชี (Accounting Cycles)</p>
            </div>
            <div class="row-wrap" style="min-width:260px;">
              <label for="dash-cycle-select" class="sr-only">เลือกรอบบัญชี</label>
              <select id="dash-cycle-select" class="select" style="min-width:260px;">
                ${cyclesDesc
                  .map((c) => {
                    const label =
                      c.status === 'ACTIVE'
                        ? `🟢 ${c.name} (เริ่ม ${c.start.slice(0, 10)})`
                        : `📅 ${c.name} (${c.start.slice(0, 10)} - ${c.end.slice(0, 10)})`;
                    return `<option value="${escapeHtml(c.id)}" ${selectedCycle.id === c.id ? 'selected' : ''}>${escapeHtml(label)}</option>`;
                  })
                  .join('')}
                <option value="ALL_TIME" ${selectedCycle.id === 'ALL_TIME' ? 'selected' : ''}>🌟 แสดงข้อมูลทั้งหมด (All Time)</option>
              </select>
            </div>
          </div>
        </div>

        <!-- 5 KPI Metric Cards -->
        <section class="grid-5" aria-label="Key Metrics">
          <div class="metric-card">
            <div class="metric-label"><span>Net Wealth (ณ รอบนี้)</span></div>
            <div class="metric-value ${cycleNetWealth < 0 ? 'text-danger' : ''}">${formatCurrency(cycleNetWealth, 0)}</div>
            <div class="metric-foot">รวมทุกกระเป๋าเงิน</div>
          </div>
          <div class="metric-card">
            <div class="metric-label"><span>Income (รายรับ)</span><span class="text-income">↗</span></div>
            <div class="metric-value text-income">${formatCurrency(metrics.income, 0)}</div>
            <div class="metric-foot">รอบบัญชีที่เลือก</div>
          </div>
          <div class="metric-card">
            <div class="metric-label"><span>Expenses (รายจ่าย)</span><span class="text-expense">↘</span></div>
            <div class="metric-value text-expense">${formatCurrency(metrics.expenses, 0)}</div>
            <div class="metric-foot">${metrics.expenseRows.length} รายการ</div>
          </div>
          <div class="metric-card">
            <div class="metric-label"><span>Savings (เงินออม)</span><span class="text-savings">🐷</span></div>
            <div class="metric-value text-savings">${formatCurrency(metrics.savingsFlow, 0)}</div>
            <div class="metric-foot">คลังรวม ${formatCurrency(state.savingsMetrics.netFlow, 0)}${state.savingsMetrics.outstandingLoan > 0 ? ` • กู้ค้าง ${formatCurrency(state.savingsMetrics.outstandingLoan, 0)}` : ''}</div>
          </div>
          <div class="metric-card">
            <div class="metric-label"><span>Investments (ลงทุน)</span><span class="text-invest">📈</span></div>
            <div class="metric-value text-invest">${formatCurrency(metrics.investments, 0)}</div>
            <div class="metric-foot">ยอดลงทุนในรอบนี้</div>
          </div>
        </section>

        <!-- Multi-Wallet Calibration + Cycle Control -->
        <div class="grid-2">
          <details class="expander">
            <summary>⚖️ คาลิเบรทเงินจริงทุกกระเป๋า (Multi-Wallet Sync)</summary>
            <div class="expander-body stack-sm">
              <p class="form-hint">กรอกยอดเงินจริงที่เหลืออยู่ในแต่ละแอปตอนนี้ ระบบจะเพิ่มรายการ <code>ปรับยอดเพิ่ม/ลด</code> โดยไม่กระทบสถิติรายจ่าย</p>
              <div class="grid-2">
                ${state.wallets
                  .map(
                    (w, i) => `
                  <div class="form-group">
                    <label class="form-label" for="cal-w-${i}">${escapeHtml(w)}</label>
                    <input
                      id="cal-w-${i}"
                      type="number"
                      step="0.01"
                      class="input mono cal-wallet-inp"
                      data-wallet="${escapeHtml(w)}"
                      placeholder="ยอดในระบบ: ${formatNumber(cycleWalletBalances[w] || 0)}"
                    />
                  </div>
                `
                  )
                  .join('')}
              </div>
              <button type="button" id="btn-calibrate-save" class="btn btn-warning">⚡ ปรับยอดจริงทุกกระเป๋า (1-Click Sync)</button>
            </div>
          </details>

          <details class="expander">
            <summary>🔄 เปิดรอบบัญชีใหม่ & สั่งตัดรอบ (Cycle Control)</summary>
            <div class="expander-body stack-sm">
              <p class="form-hint">รอบปัจจุบัน: <strong>${escapeHtml(activeCycle?.name || 'ไม่มีรอบ ACTIVE')}</strong> — การเปิดรอบใหม่จะปิดรอบเดิมอัตโนมัติ</p>
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label" for="new-cycle-name">ชื่อรอบบัญชีใหม่</label>
                  <input id="new-cycle-name" class="input" type="text" placeholder="เช่น January 2027" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="new-cycle-carry">ยอดยกมา (Carry Forward)</label>
                  <input id="new-cycle-carry" class="input mono" type="number" step="0.01" value="0" />
                </div>
              </div>
              <button type="button" id="btn-create-cycle" class="btn btn-primary">🚀 ตัดรอบเก่า & เปิดรอบบัญชีใหม่</button>
            </div>
          </details>
        </div>

        <!-- Smart Budget Tracker -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🛡️ Smart Budget Tracker</h2>
              <p class="card-subtitle">เทียบยอดใช้จ่ายจริงในรอบบัญชีกับงบประมาณที่ตั้งไว้</p>
            </div>
            <label class="checkbox-row">
              <input type="checkbox" id="toggle-budget-view" ${local.budgetOpen ? 'checked' : ''} />
              <span>แสดง Budget Tracker</span>
            </label>
          </div>

          <div class="${local.budgetOpen ? 'stack-md' : 'hidden'}">
            ${
              budgetCards.length === 0
                ? `<div class="empty-state">ยังไม่ได้ตั้งงบประมาณสำหรับหมวดหมู่ใดๆ — เพิ่มได้ในกล่องตั้งค่าด้านล่าง</div>`
                : `
              <div class="grid-3">
                ${budgetCards
                  .map((b) => {
                    const fillClass = b.status === 'over' ? 'danger' : b.status === 'warn' ? 'warn' : '';
                    const badgeClass =
                      b.status === 'over'
                        ? 'badge-danger'
                        : b.status === 'warn'
                        ? 'badge-warning'
                        : 'badge-income';
                    const statusLabel =
                      b.status === 'over' ? '🚨 เกินงบ' : b.status === 'warn' ? '⚠️ ใกล้เต็มงบ' : '✅ ปกติ';
                    return `
                      <div class="goal-card">
                        <div class="row-between">
                          <strong style="font-size:14px;">${escapeHtml(b.targetCategory)}</strong>
                          <span class="badge ${badgeClass}">${statusLabel} (${b.pct.toFixed(0)}%)</span>
                        </div>
                        <div class="progress-track">
                          <div class="progress-fill ${fillClass}" style="width:${Math.min(100, b.pct)}%;"></div>
                        </div>
                        <div class="row-between" style="font-size:12.5px; color:var(--text-secondary);">
                          <span>ใช้ไป <strong class="mono">${formatCurrency(b.spent)}</strong></span>
                          <span>งบ <strong class="mono">${formatCurrency(b.budgetAmount)}</strong></span>
                        </div>
                        <div style="font-size:12px;" class="${b.remaining < 0 ? 'text-danger' : 'text-muted'}">
                          ${b.remaining >= 0 ? `คงเหลือ ${formatCurrency(b.remaining)}` : `เกินงบไป ${formatCurrency(Math.abs(b.remaining))}`}
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
            }

            <details class="expander">
              <summary>⚙️ ตั้งค่างบประมาณ (Edit Budgets)</summary>
              <div class="expander-body stack-sm">
                <div class="table-wrap">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>หมวดหมู่เป้าหมาย</th>
                        <th style="width:180px;">งบประมาณ (บาท)</th>
                        <th style="width:60px;"></th>
                      </tr>
                    </thead>
                    <tbody id="budget-editor-body">
                      ${local.budgetDraft
                        .map(
                          (b, idx) => `
                        <tr>
                          <td>
                            <select class="table-input b-cat" data-idx="${idx}">
                              ${budgetOptions
                                .map(
                                  (opt) =>
                                    `<option value="${escapeHtml(opt)}" ${opt === b.targetCategory ? 'selected' : ''}>${escapeHtml(opt)}</option>`
                                )
                                .join('')}
                            </select>
                          </td>
                          <td>
                            <input type="number" step="100" min="0" class="table-input mono b-amt" data-idx="${idx}" value="${b.budgetAmount}" />
                          </td>
                          <td>
                            <button type="button" class="btn btn-ghost btn-sm b-del" data-idx="${idx}">✕</button>
                          </td>
                        </tr>
                      `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>
                <div class="row-between">
                  <button type="button" class="btn btn-sm" id="btn-budget-add">➕ เพิ่มหมวดงบประมาณ</button>
                  <button type="button" class="btn btn-primary btn-sm" id="btn-budget-save">💾 บันทึกงบประมาณ</button>
                </div>
              </div>
            </details>
          </div>
        </section>

        <!-- Cycle-by-Cycle Savings & Investments Comparison -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">📈 เปรียบเทียบเงินออม & เงินลงทุนรายรอบบัญชี (Cycle Comparison)</h2>
              <p class="card-subtitle">ติดตามวินัยการออมและการลงทุนข้ามแต่ละรอบบัญชี</p>
            </div>
          </div>
          <div class="grid-2">
            <div id="chart-cycle-compare" class="chart-box chart-box-sm"></div>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>รอบบัญชี</th>
                    <th class="num-col">รายรับ</th>
                    <th class="num-col">รายจ่าย</th>
                    <th class="num-col">🐷 เงินออม</th>
                    <th class="num-col">📈 เงินลงทุน</th>
                  </tr>
                </thead>
                <tbody>
                  ${[...cycleComparison]
                    .reverse()
                    .map(
                      (c) => `
                    <tr>
                      <td><strong>${escapeHtml(c.name)}</strong> ${c.status === 'ACTIVE' ? '<span class="badge badge-income">ACTIVE</span>' : ''}</td>
                      <td class="num-col mono text-income">${formatCurrency(c.income, 0)}</td>
                      <td class="num-col mono text-expense">${formatCurrency(c.expenses, 0)}</td>
                      <td class="num-col mono text-savings">${formatCurrency(c.savings, 0)}</td>
                      <td class="num-col mono text-invest">${formatCurrency(c.investments, 0)}</td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <!-- Periodic Bar Analysis -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">📊 Periodic Bar Analysis (รายวัน / รายสัปดาห์ / รายเดือน / รายปี)</h2>
              <p class="card-subtitle">กรองตามประเภท หมวดหมู่หลัก หมวดหมู่ย่อย และเปลี่ยนมิติสีได้อย่างอิสระ</p>
            </div>
            <div class="segmented" id="bar-period-seg">
              <button type="button" class="seg-btn ${local.period === 'daily' ? 'active' : ''}" data-period="daily">รายวัน</button>
              <button type="button" class="seg-btn ${local.period === 'weekly' ? 'active' : ''}" data-period="weekly">รายสัปดาห์</button>
              <button type="button" class="seg-btn ${local.period === 'monthly' ? 'active' : ''}" data-period="monthly">รายเดือน</button>
              <button type="button" class="seg-btn ${local.period === 'yearly' ? 'active' : ''}" data-period="yearly">รายปี</button>
            </div>
          </div>

          <div class="grid-4" style="margin-bottom:14px;">
            <div class="form-group">
              <label class="form-label" for="bar-type-filter">กรองประเภท</label>
              <select id="bar-type-filter" class="select">
                <option value="ALL">ทั้งหมด</option>
                ${cleanTypes.map((t) => `<option value="${escapeHtml(t)}" ${local.barTypeFilter === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="bar-main-filter">กรองหมวดหมู่หลัก</label>
              <select id="bar-main-filter" class="select">
                <option value="ALL">ทั้งหมด</option>
                ${barMainOptions.map((m) => `<option value="${escapeHtml(m)}" ${local.barMainFilter === m ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="bar-sub-filter">กรองหมวดหมู่ย่อย</label>
              <select id="bar-sub-filter" class="select">
                <option value="ALL">ทั้งหมด</option>
                ${barSubOptions.map((s) => `<option value="${escapeHtml(s)}" ${local.barSubFilter === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="bar-color-dim">แยกสีแท่งตาม</label>
              <select id="bar-color-dim" class="select">
                <option value="type" ${local.barColorDim === 'type' ? 'selected' : ''}>ประเภทรายการ</option>
                <option value="mainCat" ${local.barColorDim === 'mainCat' ? 'selected' : ''}>หมวดหมู่หลัก</option>
                <option value="subCat" ${local.barColorDim === 'subCat' ? 'selected' : ''}>หมวดหมู่ย่อย</option>
              </select>
            </div>
          </div>

          <div id="chart-periodic-bar" class="chart-box"></div>
        </section>

        <!-- Expense Analysis (Donut + Horizontal Bar + Table + Treemap) -->
        <section class="card stack-md">
          <div class="card-header" style="margin-bottom:0;">
            <div>
              <h2 class="card-title">🍩 Expense Analysis (เจาะลึกสัดส่วนรายจ่าย)</h2>
              <p class="card-subtitle">วิเคราะห์ตั้งแต่ภาพรวมหมวดหมู่หลัก หมวดหมู่ย่อย ไปจนถึงรายละเอียดแต่ละบิล</p>
            </div>
            <div class="segmented" id="pie-level-seg">
              <button type="button" class="seg-btn ${local.pieLevel === 'mainCat' ? 'active' : ''}" data-level="mainCat">หมวดหมู่หลัก</button>
              <button type="button" class="seg-btn ${local.pieLevel === 'subCat' ? 'active' : ''}" data-level="subCat">หมวดหมู่ย่อย</button>
            </div>
          </div>

          ${
            metrics.expenseRows.length === 0
              ? `<div class="empty-state">ไม่มีข้อมูลรายจ่ายในรอบบัญชีที่เลือก</div>`
              : `
            <div class="grid-2">
              <div id="chart-expense-donut" class="chart-box"></div>
              <div id="chart-expense-hbar" class="chart-box"></div>
            </div>

            <div>
              <h3 class="section-heading">ตารางสรุปรายจ่ายแยกตามหมวดหมู่ย่อย (Sub-category Breakdown)</h3>
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>หมวดหมู่หลัก</th>
                      <th>หมวดหมู่ย่อย</th>
                      <th class="num-col">จำนวนครั้ง</th>
                      <th class="num-col">ยอดรวม</th>
                      <th class="num-col">เฉลี่ย/ครั้ง</th>
                      <th class="num-col">สัดส่วน %</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${subStats
                      .map(
                        (s) => `
                      <tr>
                        <td><strong>${escapeHtml(s.mainCat)}</strong></td>
                        <td>${escapeHtml(s.subCat)}</td>
                        <td class="num-col mono">${s.count}</td>
                        <td class="num-col mono text-expense"><strong>${formatCurrency(s.sum)}</strong></td>
                        <td class="num-col mono">${formatCurrency(s.avg)}</td>
                        <td class="num-col mono">${s.share.toFixed(1)}%</td>
                      </tr>
                    `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>

            <div class="stack-sm">
              <div class="row-between">
                <h3 class="section-heading" style="margin:0;">🗺️ Expense Treemap (หมวดหมู่หลัก › หมวดหมู่ย่อย › รายละเอียดบิล)</h3>
                <select id="treemap-main-filter" class="select" style="width:auto; min-width:190px;">
                  <option value="ALL">ทุกหมวดหมู่รายจ่าย</option>
                  ${expMainCats.map((m) => `<option value="${escapeHtml(m)}" ${local.treemapMainFilter === m ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('')}
                </select>
              </div>
              <div id="chart-expense-treemap" class="chart-box chart-box-lg"></div>
            </div>
          `
          }
        </section>
      </div>
    `;

    // Render ECharts visualizations
    renderCycleComparisonChart(container.querySelector('#chart-cycle-compare'), cycleComparison);
    renderPeriodicBarChart(container.querySelector('#chart-periodic-bar'), barFiltered, local.period, local.barColorDim);
    if (metrics.expenseRows.length > 0) {
      renderExpenseDonutAndHBar(
        container.querySelector('#chart-expense-donut'),
        container.querySelector('#chart-expense-hbar'),
        metrics.expenseRows,
        local.pieLevel
      );
      renderExpenseTreemap(
        container.querySelector('#chart-expense-treemap'),
        metrics.expenseRows,
        local.treemapMainFilter
      );
    }

    resizeHandler = () => {
      for (const inst of charts.values()) {
        inst.resize();
      }
    };
    window.addEventListener('resize', resizeHandler);

    // Event bindings
    container.querySelector('#dash-cycle-select')?.addEventListener('change', (e) => {
      store.setSelectedCycleId(e.target.value);
    });

    container.querySelector('#toggle-budget-view')?.addEventListener('change', (e) => {
      local.budgetOpen = e.target.checked;
      render(container, store.getState());
    });

    container.querySelector('#btn-calibrate-save')?.addEventListener('click', async () => {
      const targets = {};
      container.querySelectorAll('.cal-wallet-inp').forEach((inp) => {
        if (inp.value !== '') targets[inp.dataset.wallet] = Number(inp.value);
      });
      try {
        const count = await store.calibrateWallets(targets);
        if (count === 0) {
          showToast('กรุณากรอกยอดเงินจริงที่ต่างจากยอดในระบบอย่างน้อย 1 กระเป๋า', 'warning');
        } else {
          showToast(`ปรับยอดจริงเรียบร้อย ${count} กระเป๋า!`, 'success');
        }
      } catch (err) {
        showToast(`คาลิเบรทไม่สำเร็จ: ${err.message}`, 'error');
      }
    });

    container.querySelector('#btn-create-cycle')?.addEventListener('click', async () => {
      const name = container.querySelector('#new-cycle-name').value.trim();
      const carry = Number(container.querySelector('#new-cycle-carry').value) || 0;
      if (!name) {
        showToast('กรุณาระบุชื่อรอบบัญชีใหม่', 'warning');
        return;
      }
      try {
        await store.createNewCycle({ name, carryForward: carry });
        showToast(`เปิดรอบบัญชี "${name}" เรียบร้อยแล้ว!`, 'success');
      } catch (err) {
        showToast(`เปิดรอบบัญชีไม่สำเร็จ: ${err.message}`, 'error');
      }
    });

    // Budget editor bindings
    container.querySelectorAll('.b-cat').forEach((sel) => {
      sel.addEventListener('change', () => {
        local.budgetDraft[Number(sel.dataset.idx)].targetCategory = sel.value;
      });
    });
    container.querySelectorAll('.b-amt').forEach((inp) => {
      inp.addEventListener('input', () => {
        local.budgetDraft[Number(inp.dataset.idx)].budgetAmount = Number(inp.value) || 0;
      });
    });
    container.querySelectorAll('.b-del').forEach((btn) => {
      btn.addEventListener('click', () => {
        local.budgetDraft.splice(Number(btn.dataset.idx), 1);
        render(container, store.getState());
      });
    });
    container.querySelector('#btn-budget-add')?.addEventListener('click', () => {
      local.budgetDraft.push({ targetCategory: budgetOptions[0] || 'อาหาร/เครื่องดื่ม', budgetAmount: 3000 });
      render(container, store.getState());
    });
    container.querySelector('#btn-budget-save')?.addEventListener('click', async () => {
      try {
        await store.saveBudgetsTable(local.budgetDraft);
        local.budgetDraft = null;
        showToast('บันทึกงบประมาณเรียบร้อยแล้ว!', 'success');
      } catch (err) {
        showToast(`บันทึกงบประมาณไม่สำเร็จ: ${err.message}`, 'error');
      }
    });

    // Chart filter bindings
    container.querySelector('#bar-period-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      local.period = btn.dataset.period;
      render(container, store.getState());
    });
    container.querySelector('#bar-type-filter')?.addEventListener('change', (e) => {
      local.barTypeFilter = e.target.value;
      local.barMainFilter = 'ALL';
      local.barSubFilter = 'ALL';
      render(container, store.getState());
    });
    container.querySelector('#bar-main-filter')?.addEventListener('change', (e) => {
      local.barMainFilter = e.target.value;
      local.barSubFilter = 'ALL';
      render(container, store.getState());
    });
    container.querySelector('#bar-sub-filter')?.addEventListener('change', (e) => {
      local.barSubFilter = e.target.value;
      render(container, store.getState());
    });
    container.querySelector('#bar-color-dim')?.addEventListener('change', (e) => {
      local.barColorDim = e.target.value;
      render(container, store.getState());
    });
    container.querySelector('#pie-level-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      local.pieLevel = btn.dataset.level;
      render(container, store.getState());
    });
    container.querySelector('#treemap-main-filter')?.addEventListener('change', (e) => {
      local.treemapMainFilter = e.target.value;
      render(container, store.getState());
    });
  }

  function renderCycleComparisonChart(el, rows) {
    const tc = getThemeColors();
    mountChart(el, 'cycleCompare', {
      color: ['#0284c7', '#d97706'],
      tooltip: {
        trigger: 'axis',
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        valueFormatter: (v) => formatCurrency(v, 0),
      },
      legend: { bottom: 0, textStyle: { color: tc.muted } },
      grid: { top: 20, left: 56, right: 16, bottom: 44 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.name),
        axisLabel: { color: tc.muted },
        axisLine: { lineStyle: { color: tc.gridLine } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: tc.muted },
        splitLine: { lineStyle: { color: tc.gridLine } },
      },
      series: [
        {
          name: '🐷 เงินออม',
          type: 'bar',
          barMaxWidth: 28,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: rows.map((r) => r.savings),
        },
        {
          name: '📈 เงินลงทุน',
          type: 'bar',
          barMaxWidth: 28,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: rows.map((r) => r.investments),
        },
      ],
    });
  }

  function renderPeriodicBarChart(el, rows, period, colorDim) {
    const tc = getThemeColors();
    const bucketsSet = new Set();
    const groupsSet = new Set();
    const matrix = new Map();

    for (const tx of rows) {
      const bucket = getBucketKey(tx, period);
      const group =
        colorDim === 'type'
          ? cleanTypeName(tx.type)
          : colorDim === 'mainCat'
          ? tx.mainCat
          : tx.subCat;
      bucketsSet.add(bucket);
      groupsSet.add(group);
      const key = `${bucket}||${group}`;
      matrix.set(key, round2((matrix.get(key) || 0) + (Number(tx.amount) || 0)));
    }

    const buckets = [...bucketsSet].sort();
    const groups = [...groupsSet].sort();

    mountChart(el, 'periodicBar', {
      color: CHART_PALETTE,
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        valueFormatter: (v) => formatCurrency(v),
      },
      legend: { type: 'scroll', bottom: 0, textStyle: { color: tc.muted } },
      grid: { top: 20, left: 60, right: 16, bottom: 52 },
      xAxis: {
        type: 'category',
        data: buckets,
        axisLabel: { color: tc.muted },
        axisLine: { lineStyle: { color: tc.gridLine } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: tc.muted },
        splitLine: { lineStyle: { color: tc.gridLine } },
      },
      series: groups.map((g) => ({
        name: g,
        type: 'bar',
        stack: 'total',
        barMaxWidth: 34,
        emphasis: { focus: 'series' },
        data: buckets.map((b) => matrix.get(`${b}||${g}`) || 0),
      })),
    });
  }

  function renderExpenseDonutAndHBar(donutEl, hbarEl, expenseRows, level) {
    const tc = getThemeColors();
    const totals = new Map();
    for (const tx of expenseRows) {
      const key = level === 'subCat' ? `${tx.mainCat}: ${tx.subCat}` : tx.mainCat;
      totals.set(key, round2((totals.get(key) || 0) + tx.amount));
    }
    const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);

    mountChart(donutEl, 'expenseDonut', {
      color: CHART_PALETTE,
      tooltip: {
        trigger: 'item',
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        formatter: (p) => `${escapeHtml(p.name)}<br/><strong>${formatCurrency(p.value)}</strong> (${p.percent}%)`,
      },
      legend: { type: 'scroll', bottom: 0, textStyle: { color: tc.muted } },
      series: [
        {
          name: 'Expenses',
          type: 'pie',
          radius: ['46%', '74%'],
          center: ['50%', '44%'],
          itemStyle: { borderRadius: 6, borderWidth: 2, borderColor: tc.tooltipBg },
          label: { show: false },
          data: sorted.map(([name, value]) => ({ name, value })),
        },
      ],
    });

    const top10 = sorted.slice(0, 10).reverse();
    mountChart(hbarEl, 'expenseHBar', {
      color: ['#e0523c'],
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        valueFormatter: (v) => formatCurrency(v),
      },
      grid: { top: 14, left: 130, right: 24, bottom: 24 },
      xAxis: {
        type: 'value',
        axisLabel: { color: tc.muted },
        splitLine: { lineStyle: { color: tc.gridLine } },
      },
      yAxis: {
        type: 'category',
        data: top10.map(([k]) => (k.length > 20 ? k.slice(0, 19) + '…' : k)),
        axisLabel: { color: tc.text, fontSize: 12 },
        axisLine: { lineStyle: { color: tc.gridLine } },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { borderRadius: [0, 6, 6, 0] },
          data: top10.map(([, v]) => v),
        },
      ],
    });
  }

  function renderExpenseTreemap(el, expenseRows, mainFilter) {
    const tc = getThemeColors();
    const filtered =
      mainFilter === 'ALL' ? expenseRows : expenseRows.filter((r) => r.mainCat === mainFilter);

    // Build hierarchy: MainCat -> SubCat -> Note
    const mainMap = new Map();
    for (const tx of filtered) {
      if (!mainMap.has(tx.mainCat)) mainMap.set(tx.mainCat, new Map());
      const subMap = mainMap.get(tx.mainCat);
      if (!subMap.has(tx.subCat)) subMap.set(tx.subCat, new Map());
      const noteMap = subMap.get(tx.subCat);
      const noteLabel = tx.note || '(ไม่ระบุรายละเอียด)';
      noteMap.set(noteLabel, round2((noteMap.get(noteLabel) || 0) + tx.amount));
    }

    const treeData = [...mainMap.entries()].map(([mainName, subMap]) => ({
      name: mainName,
      children: [...subMap.entries()].map(([subName, noteMap]) => ({
        name: subName,
        children: [...noteMap.entries()].map(([noteName, val]) => ({
          name: noteName,
          value: val,
        })),
      })),
    }));

    mountChart(el, 'expenseTreemap', {
      color: CHART_PALETTE,
      tooltip: {
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        formatter: (info) => {
          const path = (info.treePathInfo || []).slice(1).map((p) => escapeHtml(p.name)).join(' › ');
          return `${path || escapeHtml(info.name)}<br/><strong>${formatCurrency(info.value)}</strong>`;
        },
      },
      series: [
        {
          type: 'treemap',
          roam: false,
          nodeClick: 'zoomToNode',
          breadcrumb: {
            show: true,
            itemStyle: { color: tc.isDark ? '#242e3d' : '#f1f4f8', textStyle: { color: tc.text } },
          },
          levels: [
            { itemStyle: { borderColor: tc.tooltipBg, borderWidth: 3, gapWidth: 3 } },
            { itemStyle: { borderColor: tc.tooltipBg, borderWidth: 2, gapWidth: 2 }, colorSaturation: [0.45, 0.72] },
            { itemStyle: { borderColor: tc.tooltipBg, borderWidth: 1, gapWidth: 1 }, colorSaturation: [0.35, 0.6] },
          ],
          data: treeData,
        },
      ],
    });
  }

  return {
    render,
    unmount: disposeCharts,
  };
}
