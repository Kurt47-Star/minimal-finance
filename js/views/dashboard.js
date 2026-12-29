/**
 * View 2: Dashboard & Curated 10-Chart Analytics (`js/views/dashboard.js`)
 * - Cycle selector + All Time view, Multi-Wallet Calibration, Cycle Control
 * - 5 KPI cards + Financial Health & Burn Velocity strip
 * - 🧠 Smart Spending Trend Advisor: live contextual commentary & recommended charts for the current moment
 * - 🎛️ Interactive 10-Chart Picker (Presets: Recommended Now / Essential 5 / All 10 / Custom per-chart toggles)
 * - 10 Curated Highest-Utility Chart Modules (#1..#10) with inline contextual commentary banners
 */

import * as echarts from 'echarts';
import { store } from '../state/store.js';
import {
  DASHBOARD_CHART_CATALOG,
  analyzeSpendingTrendsAndRecommendations,
  cleanTypeName,
  computeCategoryDeltaVsPrevCycle,
  computeCycleComparison,
  computeDailyCashflowSeries,
  computeDashboardMetrics,
  computeDayOfWeekPattern,
  computeSpendingInsights,
  computeWalletBalances,
  evaluateBudgets,
  filterTransactionsByCycle,
  formatBudgetTarget,
  parseBudgetTarget,
} from '../services/financeEngine.js';
import { escapeHtml, formatCurrency, formatNumber, round2 } from '../services/formatters.js';
import { exportCycleToExcel } from '../services/excelExport.js';
import {
  buildAnonymizedFinanceContext,
  renderAiAssistantPanel,
} from '../components/aiAssistant.js';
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

const ESSENTIAL_IDS = DASHBOARD_CHART_CATALOG.filter((c) => c.essential).map((c) => c.id);
const ALL_IDS = DASHBOARD_CHART_CATALOG.map((c) => c.id);

function getBucketKey(tx, period) {
  const dt = tx.dateObj;
  if (!dt) return String(tx.dateOnly || 'Unknown');
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');

  if (period === 'daily') return `${y}-${m}-${d}`;
  if (period === 'monthly') return `${y}-${m}`;
  if (period === 'yearly') return `${y}`;
  const copy = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  const day = copy.getDay();
  const diff = (day === 0 ? -6 : 1) - day;
  copy.setDate(copy.getDate() + diff);
  return `W ${copy.getFullYear()}-${String(copy.getMonth() + 1).padStart(2, '0')}-${String(copy.getDate()).padStart(2, '0')}`;
}

function renderInlineComment(commentObj) {
  if (!commentObj || !commentObj.text) return '';
  const toneClass =
    commentObj.tone === 'danger'
      ? 'tone-danger'
      : commentObj.tone === 'warning'
      ? 'tone-warning'
      : commentObj.tone === 'good'
      ? 'tone-good'
      : '';
  const badgeClass =
    commentObj.tone === 'danger'
      ? 'badge-danger'
      : commentObj.tone === 'warning'
      ? 'badge-warning'
      : commentObj.tone === 'good'
      ? 'badge-income'
      : 'badge-neutral';
  return `
    <div class="chart-inline-comment ${toneClass}">
      ${commentObj.badge ? `<span class="badge ${badgeClass}">${escapeHtml(commentObj.badge)}</span>` : ''}
      <span>💬 ${escapeHtml(commentObj.text)}</span>
    </div>
  `;
}

export function createDashboardView() {
  const charts = new Map();
  let resizeHandler = null;

  const local = {
    advisorOpen: false,
    aiOpen: false,
    aiState: { loading: false, error: null, draft: '', messages: [] },
    pickerOpen: false,
    toolsOpen: false,
    budgetEditorOpen: false,
    budgetDraft: null,
    dailyViewBy: 'mainCat', // 'mainCat' | 'subCat' | 'pillars'
    dailyFlowType: 'expense', // 'expense' | 'income'
    dailyExclusionsByFlow: {
      expense: { main: new Set(), sub: new Set() },
      income: { main: new Set(), sub: new Set() },
    },
    dailySubPanelOpen: false,
    dailyBarMode: 'grouped', // 'grouped' | 'stacked'
    dailySeriesOn: { income: true, expense: true, savings: true, investment: true },
    period: 'daily', // 'daily' | 'weekly' | 'monthly' | 'yearly'
    barTypeFilter: 'ALL',
    barMainFilter: 'ALL',
    barSubFilter: 'ALL',
    barColorDim: 'type', // 'type' | 'mainCat' | 'subCat'
    pieLevel: 'mainCat', // 'mainCat' | 'subCat'
    treemapMainFilter: 'ALL',
    drillTab: 'both', // 'treemap' | 'periodic' | 'both'
    savingsLedgerOpen: false,
    savingsLedgerFilter: 'outflows', // 'outflows' | 'withdraw' | 'loan' | 'repay' | 'deposit' | 'all'
    pendingScrollChartId: null,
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

  function resolveVisibleCharts(state, recommendedChartIds) {
    if (state.dashPreset === 'all') return [...ALL_IDS];
    if (state.dashPreset === 'essential') return [...ESSENTIAL_IDS];
    if (state.dashPreset === 'recommended') {
      return recommendedChartIds.length > 0 ? [...recommendedChartIds] : [...ESSENTIAL_IDS];
    }
    return state.dashCustomCharts?.length > 0 ? [...state.dashCustomCharts] : [...ESSENTIAL_IDS];
  }

  function render(container, state) {
    disposeCharts();

    const cyclesDesc = [...(state.cycles || [])].reverse();
    const selectedCycle =
      state.selectedCycleId === 'ALL_TIME'
        ? { id: 'ALL_TIME', name: '🌟 แสดงข้อมูลทั้งหมด (All Time)' }
        : cyclesDesc.find((c) => c.id === state.selectedCycleId) ||
          cyclesDesc[0] || { id: 'ALL_TIME', name: 'All Time' };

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

    // Deep analytics & Smart Trend Advisor
    const dailyCashflow = computeDailyCashflowSeries(cycleTransactions);
    const dowPattern = computeDayOfWeekPattern(metrics.expenseRows);
    const insights = computeSpendingInsights(cycleTransactions, metrics);
    const categoryDelta = computeCategoryDeltaVsPrevCycle(
      state.transactions,
      state.cycles,
      selectedCycle
    );
    const advisor = analyzeSpendingTrendsAndRecommendations({
      selectedCycle,
      metrics,
      insights,
      dowPattern,
      budgetCards,
      categoryDelta,
      dailyCashflow,
    });

    const activeChartIds = resolveVisibleCharts(state, advisor.recommendedChartIds);
    const isVisible = (id) => activeChartIds.includes(id);
    const isRecommended = (id) => advisor.recommendedChartIds.includes(id);
    const catalogById = new Map(DASHBOARD_CHART_CATALOG.map((c) => [c.id, c]));

    if (!local.budgetEditorOpen || !Array.isArray(local.budgetDraft)) {
      local.budgetDraft = (state.budgets || []).map((b) => ({ ...b }));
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

    // Daily spending heatmap HTML
    const heatmapHtml =
      insights.heatmapDays.length === 0
        ? `<div class="empty-state">ยังไม่มีรายจ่ายสำหรับแสดงแผนที่ความร้อน</div>`
        : `
      <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(76px, 1fr)); gap:8px;">
        ${insights.heatmapDays
          .map((d) => {
            const intensity = insights.maxDailySpend > 0 ? d.amount / insights.maxDailySpend : 0;
            const alpha = (0.12 + intensity * 0.72).toFixed(2);
            const textColor = intensity > 0.55 ? '#ffffff' : 'var(--text-primary)';
            return `
              <div
                title="${escapeHtml(d.date)}: ${formatCurrency(d.amount)}"
                style="padding:9px 8px; border-radius:10px; background:rgba(224, 82, 60, ${alpha}); color:${textColor}; border:1px solid var(--border-subtle); text-align:center;"
              >
                <div style="font-size:11px; opacity:0.85;">${escapeHtml(d.date.slice(5))}</div>
                <div class="mono" style="font-size:12.5px; font-weight:800; margin-top:2px;">${formatCurrency(d.amount, 0)}</div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    const hideBtnHtml = (id) =>
      activeChartIds.length > 1
        ? `<button type="button" class="btn btn-ghost btn-sm btn-hide-chart" data-hide-chart="${id}" title="ซ่อนกราฟนี้ชั่วคราว">ซ่อน ✕</button>`
        : '';

    const dailyPillarChips = [
      { key: 'income', label: '📥 รายรับ', color: '#16a34a' },
      { key: 'expense', label: '💸 รายจ่าย', color: '#e0523c' },
      { key: 'savings', label: '🐷 เงินออม', color: '#0284c7' },
      { key: 'investment', label: '📈 เงินลงทุน', color: '#d97706' },
    ];

    container.innerHTML = `
      <div class="stack-md">
        <!-- Layer 1: Calm Command Bar (Cycle Selector + On-Demand Drawer Pills) -->
        <div class="dash-command-bar">
          <div class="dash-command-left">
            <label for="dash-cycle-select" class="sr-only">เลือกรอบบัญชี</label>
            <select id="dash-cycle-select" class="select" style="width:auto; min-width:240px; background:var(--bg-surface); font-weight:600;">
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

          <div class="dash-command-actions">
            <button type="button" id="btn-toggle-ai" class="drawer-pill ${local.aiOpen ? 'active' : ''}">
              🤖 AI ผู้ช่วย
            </button>
            <button type="button" id="btn-export-excel" class="drawer-pill" title="ส่งออกรายการทั้งหมดในรอบบัญชีที่เลือกเป็นไฟล์ Excel (.xlsx)">
              📥 Export Excel
            </button>
            <button type="button" id="btn-toggle-advisor" class="drawer-pill ${local.advisorOpen ? 'active' : ''}">
              🧠 Insight (${advisor.recommendations.length})
            </button>
            <button type="button" id="btn-toggle-picker" class="drawer-pill ${local.pickerOpen ? 'active' : ''}">
              🎛️ กราฟ (${activeChartIds.length}/10)
            </button>
            <button type="button" id="btn-toggle-tools" class="drawer-pill ${local.toolsOpen ? 'active' : ''}">
              ⚙️ จัดการรอบ & ยอดเงิน
            </button>
          </div>
        </div>

        ${local.aiOpen ? `<div id="ai-assistant-root"></div>` : ''}

        <!-- Layer 2: Unified Financial Overview Hero (4 KPIs + Health Micro-strip in 1 calm surface) -->
        <section class="overview-hero" aria-label="Cycle Financial Overview">
          <div class="overview-kpi-row">
            <div class="overview-kpi-cell">
              <div class="metric-label"><span>รายรับ (Income)</span><span class="text-income">↗</span></div>
              <div class="metric-value text-income">${formatCurrency(metrics.income, 0)}</div>
              <div class="metric-foot">รอบที่เลือก</div>
            </div>
            <div class="overview-kpi-cell">
              <div class="metric-label"><span>รายจ่าย (Expenses)</span><span class="text-expense">↘</span></div>
              <div class="metric-value text-expense">${formatCurrency(metrics.expenses, 0)}</div>
              <div class="metric-foot">${metrics.expenseRows.length} รายการ • ${insights.expenseRate.toFixed(0)}% ของรายรับ</div>
            </div>
            <div class="overview-kpi-cell">
              <div class="metric-label"><span>เงินออม (Savings)</span><span class="text-savings">🐷</span></div>
              <div class="metric-value text-savings">${formatCurrency(metrics.savingsFlow, 0)}</div>
              <div class="metric-foot">คลังรวม ${formatCurrency(state.savingsMetrics.netFlow, 0)}${state.savingsMetrics.outstandingLoan > 0 ? ` • กู้ ${formatCurrency(state.savingsMetrics.outstandingLoan, 0)}` : ''}</div>
            </div>
            <div class="overview-kpi-cell">
              <div class="metric-label"><span>เงินลงทุน (Investments)</span><span class="text-invest">📈</span></div>
              <div class="metric-value text-invest">${formatCurrency(metrics.investments, 0)}</div>
              <div class="metric-foot">${insights.investmentRate.toFixed(1)}% ของรายรับ</div>
            </div>
          </div>

          <div class="overview-health-strip">
            <span class="health-stat">💪 ออม+ลงทุน <strong>${insights.wealthRate.toFixed(1)}%</strong></span>
            <span class="health-stat">🔥 เฉลี่ย <strong>${formatCurrency(insights.dailyBurnRate, 0)}/วัน</strong> (คาด 30 วัน ≈ ${formatCurrency(insights.projectedMonthlySpend, 0)})</span>
            <span class="health-stat">🛡️ ไม่ใช้เงิน <strong>${insights.noSpendDays}/${insights.spanDays} วัน</strong></span>
            <span class="health-stat">📅 จ่ายหนักสุด <strong>วัน${escapeHtml(dowPattern.peakDay?.label || '-')}</strong> (${formatCurrency(dowPattern.peakDay?.total || 0, 0)})</span>
          </div>
        </section>

        <!-- Quiet 1-Line Insight Whisper (visible when Advisor drawer is closed) -->
        ${
          !local.advisorOpen
            ? `
          <div class="insight-whisper">
            <span>🧠 <strong>${escapeHtml(advisor.timingBadge)}:</strong> ${escapeHtml(advisor.headline)}</span>
            <button type="button" class="btn btn-ghost btn-sm" id="btn-whisper-open" style="color:var(--accent-primary);">ดูรายละเอียด & กราฟแนะนำ →</button>
          </div>
        `
            : ''
        }

        <!-- On-Demand Drawer A: Smart Spending Trend Advisor -->
        ${
          local.advisorOpen
            ? `
          <section class="advisor-panel" aria-label="Smart Spending Trend Advisor">
            <div class="row-between" style="flex-wrap:wrap; gap:10px;">
              <div style="display:flex; flex-direction:column; gap:4px;">
                <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px;">
                  <h2 class="card-title" style="font-size:15.5px;">🧠 วิเคราะห์แนวโน้มตอนนี้ & กราฟที่แนะนำ</h2>
                  <span class="badge badge-savings">${escapeHtml(advisor.timingBadge)}</span>
                </div>
                <p style="font-size:13px; color:var(--text-muted); margin:0;">💡 ${escapeHtml(advisor.timingAdvice)}</p>
              </div>
              <div style="display:flex; gap:8px; align-items:center;">
                <button type="button" class="btn btn-primary btn-sm" id="btn-apply-recommended">
                  ✨ โฟกัสเฉพาะ ${advisor.recommendedChartIds.length} กราฟที่แนะนำ
                </button>
                <button type="button" class="btn btn-ghost btn-sm" id="btn-close-advisor">ปิด ✕</button>
              </div>
            </div>

            ${
              advisor.recommendations.length > 0
                ? `
              <div class="advisor-rec-grid">
                ${advisor.recommendations
                  .map((rec) => {
                    const toneClass =
                      rec.severity === 'danger'
                        ? 'tone-danger'
                        : rec.severity === 'warning'
                        ? 'tone-warning'
                        : rec.severity === 'good'
                        ? 'tone-good'
                        : '';
                    const targetSpec = catalogById.get(rec.primaryChartId);
                    return `
                      <div class="advisor-rec-card ${toneClass}">
                        <div style="display:flex; flex-direction:column; gap:4px;">
                          <div style="font-size:13.5px; font-weight:700; color:var(--text-primary);">
                            ${escapeHtml(rec.icon)} ${escapeHtml(rec.title)}
                          </div>
                          <div style="font-size:12.5px; color:var(--text-secondary); line-height:1.45;">
                            ${escapeHtml(rec.detail)}
                          </div>
                        </div>
                        <div class="row-between" style="padding-top:4px;">
                          <span class="badge badge-neutral">
                            ${rec.chartIds.map((cid) => `#${catalogById.get(cid)?.num || ''}`).join(', ')}
                          </span>
                          <button
                            type="button"
                            class="btn btn-sm btn-jump-chart"
                            data-jump-chart="${escapeHtml(rec.primaryChartId)}"
                          >
                            👁️ เปิดดูกราฟ #${targetSpec?.num || ''}
                          </button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
                : ''
            }
          </section>
        `
            : ''
        }

        <!-- On-Demand Drawer B: 10-Chart Selector -->
        ${
          local.pickerOpen
            ? `
          <section class="card card-compact stack-sm" aria-label="Dashboard Chart Selector">
            <div class="row-between" style="flex-wrap:wrap; gap:10px;">
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <h2 class="card-title" style="font-size:14.5px;">🎛️ เลือกรูปแบบกราฟที่แสดง (${activeChartIds.length}/10)</h2>
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
                <div class="segmented" id="dash-preset-seg">
                  <button type="button" class="seg-btn ${state.dashPreset === 'recommended' ? 'active' : ''}" data-preset="recommended">
                    ✨ แนะนำ (${advisor.recommendedChartIds.length})
                  </button>
                  <button type="button" class="seg-btn ${state.dashPreset === 'essential' ? 'active' : ''}" data-preset="essential">
                    ⚡ หลัก (5)
                  </button>
                  <button type="button" class="seg-btn ${state.dashPreset === 'all' ? 'active' : ''}" data-preset="all">
                    📊 ทั้งหมด (10)
                  </button>
                  ${
                    state.dashPreset === 'custom'
                      ? `<button type="button" class="seg-btn active" data-preset="custom">🎯 เลือกเอง</button>`
                      : ''
                  }
                </div>
                <button type="button" class="btn btn-ghost btn-sm" id="btn-close-picker">ปิด ✕</button>
              </div>
            </div>

            <div class="chart-picker-grid">
              ${DASHBOARD_CHART_CATALOG.map((c) => {
                const on = isVisible(c.id);
                const rec = isRecommended(c.id);
                return `
                  <button
                    type="button"
                    class="chart-toggle-chip ${on ? 'active' : ''}"
                    data-toggle-chart="${c.id}"
                    title="${escapeHtml(c.purpose)}"
                  >
                    <span class="chip-label">${on ? '✅' : '⬜'} ${escapeHtml(c.icon)} ${escapeHtml(c.shortLabel)}</span>
                    ${rec ? `<span class="chart-rec-dot">💡</span>` : ''}
                  </button>
                `;
              }).join('')}
            </div>
          </section>
        `
            : ''
        }

        <!-- On-Demand Drawer C: Multi-Wallet Calibration + Cycle Control -->
        ${
          local.toolsOpen
            ? `
          <div class="grid-2">
            <section class="card card-compact stack-sm">
              <div class="row-between">
                <h2 class="card-title" style="font-size:14.5px;">⚖️ คาลิเบรทเงินจริงทุกกระเป๋า</h2>
                <span class="form-hint">ณ รอบนี้: ${formatCurrency(cycleNetWealth, 0)}</span>
              </div>
              <p class="form-hint">กรอกยอดเงินจริงที่เหลืออยู่ในแต่ละแอป ระบบจะเพิ่มรายการปรับยอดโดยไม่กระทบสถิติรายจ่าย</p>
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
                      placeholder="ในระบบ: ${formatNumber(cycleWalletBalances[w] || 0)}"
                    />
                  </div>
                `
                  )
                  .join('')}
              </div>
              <button type="button" id="btn-calibrate-save" class="btn btn-warning btn-sm">⚡ ปรับยอดจริงทุกกระเป๋า</button>
            </section>

            <section class="card card-compact stack-sm">
              <div class="row-between">
                <h2 class="card-title" style="font-size:14.5px;">🔄 เปิดรอบบัญชีใหม่ & ตัดรอบ</h2>
                <span class="badge badge-income">${escapeHtml(activeCycle?.name || 'ไม่มีรอบ ACTIVE')}</span>
              </div>
              <p class="form-hint">การเปิดรอบบัญชีใหม่จะปิดรอบเดิมให้อัตโนมัติ</p>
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
              <button type="button" id="btn-create-cycle" class="btn btn-primary btn-sm">🚀 ตัดรอบเก่า & เปิดรอบใหม่</button>
            </section>
          </div>
        `
            : ''
        }

        <!-- =================================================================
             LAYER 3: CURATED 10 SELECTABLE DASHBOARD CHARTS (#1 .. #10)
             ================================================================= -->

        <!-- #1 Daily Cashflow Bar Chart (Multi-select Main & Sub Categories + 4-Pillar Cashflow) -->
        ${
          isVisible('daily_cashflow')
            ? (() => {
                const isIncomeFlow = local.dailyFlowType === 'income';
                const flowExcl = local.dailyExclusionsByFlow[local.dailyFlowType] || local.dailyExclusionsByFlow.expense;
                const dailySourceRowsAll = isIncomeFlow
                  ? metrics.incomeRows || []
                  : metrics.expenseRows || [];
                const mainTotalsMap = new Map();
                for (const r of dailySourceRowsAll) {
                  mainTotalsMap.set(r.mainCat, round2((mainTotalsMap.get(r.mainCat) || 0) + (Number(r.amount) || 0)));
                }
                const dailyMainRanked = [...mainTotalsMap.entries()].sort((a, b) => b[1] - a[1]);
                const validMainSet = new Set(dailyMainRanked.map(([m]) => m));
                for (const ex of [...flowExcl.main]) {
                  if (!validMainSet.has(ex)) flowExcl.main.delete(ex);
                }

                const dailyAfterMain = dailySourceRowsAll.filter(
                  (r) => !flowExcl.main.has(r.mainCat)
                );

                // Rank sub-categories (keyed by "mainCat: subCat")
                const subTotalsMap = new Map();
                for (const r of dailyAfterMain) {
                  const subKey = `${r.mainCat}: ${r.subCat}`;
                  subTotalsMap.set(subKey, round2((subTotalsMap.get(subKey) || 0) + (Number(r.amount) || 0)));
                }
                const dailySubRanked = [...subTotalsMap.entries()].sort((a, b) => b[1] - a[1]);
                const validSubSet = new Set(dailySubRanked.map(([k]) => k));
                for (const ex of [...flowExcl.sub]) {
                  if (!validSubSet.has(ex)) flowExcl.sub.delete(ex);
                }

                const dailyCatFiltered = dailyAfterMain.filter(
                  (r) => !flowExcl.sub.has(`${r.mainCat}: ${r.subCat}`)
                );

                const allCatTotal = round2(dailySourceRowsAll.reduce((s, r) => s + (Number(r.amount) || 0), 0));
                const catTotal = round2(dailyCatFiltered.reduce((s, r) => s + (Number(r.amount) || 0), 0));
                const excludedMainCount = flowExcl.main.size;
                const excludedSubCount = flowExcl.sub.size;
                const totalExcludedCount = excludedMainCount + excludedSubCount;
                const excludedAmount = round2(Math.max(0, allCatTotal - catTotal));
                const catDays = new Set(dailyCatFiltered.map((r) => String(r.dateOnly || r.date).slice(0, 10))).size;
                const catAvgPerDay = catDays > 0 ? round2(catTotal / catDays) : 0;

                const isCatView = local.dailyViewBy !== 'pillars';
                const showSubChips = local.dailyViewBy === 'subCat' || local.dailySubPanelOpen;
                const hasData = isCatView ? dailyCatFiltered.length > 0 : dailyCashflow.length > 0;
                const flowLabel = isIncomeFlow ? 'รายรับรวม' : 'รายจ่ายรวม';
                const flowAmtClass = isIncomeFlow ? 'text-income' : 'text-expense';

                return `
          <section id="dash-chart-daily_cashflow" class="card stack-sm">
            <div class="card-header" style="margin-bottom:0;">
              <div>
                <h2 class="card-title">📊 Daily Cashflow</h2>
                <p class="card-subtitle">
                  ${
                    isCatView
                      ? `${flowLabel} <strong class="mono ${flowAmtClass}">${formatCurrency(catTotal)}</strong> • เฉลี่ย <strong class="mono">${formatCurrency(catAvgPerDay)}/วัน</strong> (${catDays} วัน)${
                          totalExcludedCount > 0
                            ? ` • <span class="${isIncomeFlow ? 'text-warning' : 'text-income'}">ตัดออก ${totalExcludedCount} หมวด (-${formatCurrency(excludedAmount, 0)})</span>`
                            : ''
                        }`
                      : `กระแสเงินสดรายวัน 4 เสา (รายรับ • รายจ่าย • ออม • ลงทุน)`
                  }
                </p>
              </div>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                ${
                  isCatView
                    ? `
                  <div class="segmented" id="daily-flow-type-seg" title="เลือกดูรายจ่ายหรือรายรับ">
                    <button type="button" class="seg-btn ${!isIncomeFlow ? 'active' : ''}" data-flow="expense">💸 รายจ่าย</button>
                    <button type="button" class="seg-btn ${isIncomeFlow ? 'active' : ''}" data-flow="income">📥 รายรับ</button>
                  </div>
                `
                    : ''
                }
                <div class="segmented" id="daily-view-by-seg">
                  <button type="button" class="seg-btn ${local.dailyViewBy === 'mainCat' ? 'active' : ''}" data-viewby="mainCat">🎨 หมวดหลัก</button>
                  <button type="button" class="seg-btn ${local.dailyViewBy === 'subCat' ? 'active' : ''}" data-viewby="subCat">🔖 หมวดย่อย</button>
                  <button type="button" class="seg-btn ${local.dailyViewBy === 'pillars' ? 'active' : ''}" data-viewby="pillars">📊 4 เสา</button>
                </div>
                ${hideBtnHtml('daily_cashflow')}
              </div>
            </div>

            ${
              isCatView
                ? `
              <div class="stack-sm" style="gap:8px;">
                <div class="row-between" style="gap:8px; flex-wrap:wrap;">
                  <div class="chip-list" id="daily-cat-toggles">
                    ${dailyMainRanked
                      .map(([m, amt], idx) => {
                        const excluded = flowExcl.main.has(m);
                        const color = CHART_PALETTE[idx % CHART_PALETTE.length];
                        return `
                          <button
                            type="button"
                            class="chip"
                            data-toggle-daily-cat="${escapeHtml(m)}"
                            title="คลิกเพื่อ${excluded ? 'เลือกหมวดหลักนี้กลับเข้ามา' : 'ตัดหมวดหลักนี้ออก'}"
                            style="${
                              excluded
                                ? 'opacity:0.42; border-style:dashed; text-decoration:line-through;'
                                : `border-color:${color}; color:var(--text-primary);`
                            }"
                          >
                            <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:${color}; margin-right:5px;"></span>
                            ${escapeHtml(m)} <span class="mono" style="opacity:0.7; font-size:11px; margin-left:3px;">${formatCurrency(amt, 0)}</span>
                          </button>
                        `;
                      })
                      .join('')}
                  </div>
                  <div class="row-wrap" style="gap:6px;">
                    ${
                      local.dailyViewBy === 'mainCat' && dailySubRanked.length > 0
                        ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-toggle-daily-subpanel" style="padding:4px 9px; font-size:12px;">
                            🔖 เลือกหมวดย่อย${isIncomeFlow ? 'รายรับ' : ''} (${dailySubRanked.length - excludedSubCount}/${dailySubRanked.length}) ${showSubChips ? '▴' : '▾'}
                          </button>`
                        : ''
                    }
                    ${
                      totalExcludedCount > 0
                        ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-daily-cat-reset" style="padding:4px 9px; font-size:12px; color:var(--accent-primary);">↺ แสดงครบทุกหมวด</button>`
                        : ''
                    }
                  </div>
                </div>

                ${
                  showSubChips && dailySubRanked.length > 0
                    ? `
                  <div style="padding:8px 10px; border-radius:10px; background:var(--bg-surface-subtle); border:1px solid var(--border-subtle);">
                    <div style="font-size:11.5px; font-weight:600; color:var(--text-muted); margin-bottom:6px;">
                      🔖 เลือก/ตัดออกหมวดหมู่ย่อย${isIncomeFlow ? 'ของรายรับ' : ''} (กดเลือกได้หลายหมวดพร้อมกัน):
                    </div>
                    <div class="chip-list" id="daily-sub-toggles">
                      ${dailySubRanked
                        .map(([subKey, amt]) => {
                          const excluded = flowExcl.sub.has(subKey);
                          return `
                            <button
                              type="button"
                              class="chip"
                              data-toggle-daily-sub="${escapeHtml(subKey)}"
                              style="font-size:11.5px; padding:3px 9px; ${
                                excluded
                                  ? 'opacity:0.42; border-style:dashed; text-decoration:line-through;'
                                  : 'border-color:var(--accent-primary); color:var(--text-primary); background:var(--bg-surface);'
                              }"
                            >
                              ${escapeHtml(subKey)} <span class="mono" style="opacity:0.7; margin-left:3px;">${formatCurrency(amt, 0)}</span>
                            </button>
                          `;
                        })
                        .join('')}
                    </div>
                  </div>
                `
                    : ''
                }
              </div>
            `
                : `
              <div class="row-between" style="flex-wrap:wrap; gap:8px;">
                <div class="chip-list" id="daily-pillar-toggles">
                  ${dailyPillarChips
                    .map((p) => {
                      const on = local.dailySeriesOn[p.key];
                      return `
                        <button
                          type="button"
                          class="chip"
                          data-pillar="${p.key}"
                          style="${on ? `border-color:${p.color}; color:var(--text-primary);` : 'opacity:0.45; border-style:dashed;'}"
                        >
                          <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:${p.color}; margin-right:5px;"></span>
                          ${p.label}
                        </button>
                      `;
                    })
                    .join('')}
                </div>
                <div class="segmented" id="daily-bar-mode-seg">
                  <button type="button" class="seg-btn ${local.dailyBarMode === 'grouped' ? 'active' : ''}" data-mode="grouped">เทียบเคียง</button>
                  <button type="button" class="seg-btn ${local.dailyBarMode === 'stacked' ? 'active' : ''}" data-mode="stacked">ซ้อนรวม</button>
                </div>
              </div>
            `
            }

            ${
              !hasData
                ? `<div class="empty-state">ไม่มีรายการที่ตรงกับตัวกรองในรอบบัญชีที่เลือก</div>`
                : `<div id="chart-daily-cashflow" class="chart-box"></div>`
            }
          </section>
        `;
              })()
            : ''
        }

        <!-- #2 Cumulative Expense Burn Curve -->
        ${
          isVisible('cumulative_burn')
            ? `
          <section id="dash-chart-cumulative_burn" class="card stack-sm">
            <div class="card-header" style="margin-bottom:0;">
              <div>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span class="badge badge-savings">กราฟ #2</span>
                  <h2 class="card-title">📉 เส้นความเร็วรายจ่ายสะสม & เงินสดสุทธิ (Cumulative Burn Curve)</h2>
                </div>
                <p class="card-subtitle">ความชันของเส้นสีแดง = ความเร็วในการเผาเงิน เทียบกับกระแสเงินสดสุทธิที่เหลือในรอบ</p>
              </div>
              ${hideBtnHtml('cumulative_burn')}
            </div>
            ${renderInlineComment(advisor.chartComments.cumulative_burn)}
            ${
              dailyCashflow.length === 0
                ? `<div class="empty-state">ยังไม่มีข้อมูลเพียงพอ</div>`
                : `<div id="chart-cum-burn" class="chart-box chart-box-sm"></div>`
            }
          </section>
        `
            : ''
        }

        <!-- #3 Smart Budget Tracker -->
        ${
          isVisible('budget_tracker')
            ? (() => {
                const expCatDict = state.categoryDict?.['💸 รายจ่าย'] || {};
                const budgetMainSet = new Set(Object.keys(expCatDict));
                for (const b of local.budgetDraft || []) {
                  const { main } = parseBudgetTarget(b.targetCategory);
                  if (main) budgetMainSet.add(main);
                }
                const budgetMainList = [...budgetMainSet].sort((a, b) => a.localeCompare(b, 'th'));

                return `
          <section id="dash-chart-budget_tracker" class="card stack-md">
            <div class="card-header" style="margin-bottom:0;">
              <div>
                <h2 class="card-title">🛡️ Smart Budget Tracker</h2>
                <p class="card-subtitle">เทียบยอดใช้จ่ายจริงกับเพดานงบประมาณที่ตั้งไว้ (เลือกหมวดย่อยได้หลายหมวดในงบเดียว)</p>
              </div>
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <button type="button" id="btn-toggle-budget-editor" class="btn btn-sm ${local.budgetEditorOpen ? 'btn-primary' : ''}">
                  ✏️ ${local.budgetEditorOpen ? 'ปิดหน้าต่างแก้ไข' : 'แก้ไขงบประมาณ'}
                </button>
                ${hideBtnHtml('budget_tracker')}
              </div>
            </div>
            ${renderInlineComment(advisor.chartComments.budget_tracker)}
            ${
              budgetCards.length === 0
                ? `<div class="empty-state">ยังไม่ได้ตั้งงบประมาณสำหรับหมวดหมู่ใดๆ — กดปุ่ม "✏️ แก้ไขงบประมาณ" ด้านบนเพื่อเพิ่มได้เลย</div>`
                : `
              <div class="grid-3">
                ${budgetCards
                  .map((b, idx) => {
                    const fillClass = b.status === 'over' ? 'danger' : b.status === 'warn' ? 'warn' : '';
                    const badgeClass =
                      b.status === 'over'
                        ? 'badge-danger'
                        : b.status === 'warn'
                        ? 'badge-warning'
                        : 'badge-income';
                    const statusLabel =
                      b.status === 'over' ? '🚨 เกินงบ' : b.status === 'warn' ? '⚠️ ใกล้เต็มงบ' : '✅ ปกติ';
                    const parsed = parseBudgetTarget(b.targetCategory);
                    const subBadgesHtml =
                      parsed.subs.length > 0
                        ? `<div class="row-wrap" style="gap:4px; margin-top:4px;">${parsed.subs
                            .map(
                              (s) =>
                                `<span class="badge badge-neutral" style="font-size:10.5px; padding:1px 6px;">${escapeHtml(s)}</span>`
                            )
                            .join('')}</div>`
                        : '';
                    return `
                      <div class="goal-card">
                        <div class="row-between" style="align-items:flex-start;">
                          <div style="min-width:0;">
                            <strong style="font-size:14px;">${escapeHtml(parsed.main || b.targetCategory)}</strong>
                            ${subBadgesHtml}
                          </div>
                          <div style="display:flex; align-items:center; gap:4px; flex-shrink:0;">
                            <span class="badge ${badgeClass}">${statusLabel} (${b.pct.toFixed(0)}%)</span>
                            <button type="button" class="btn btn-ghost btn-sm btn-edit-budget-card" data-bidx="${idx}" title="แก้ไขงบหมวดนี้" style="padding:2px 6px; font-size:12px;">✏️</button>
                          </div>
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

            ${
              local.budgetEditorOpen
                ? `
              <div id="budget-editor-panel" style="padding:14px; border-radius:12px; background:var(--bg-surface-subtle); border:1px solid var(--border-subtle);" class="stack-sm">
                <div class="row-between">
                  <strong style="font-size:13.5px;">⚙️ แก้ไขงบประมาณ (เลือกหมวดหลัก, เลือกได้หลายหมวดย่อย และจำนวนเงิน)</strong>
                  <span class="form-hint">ซิงค์ตรงกับชีต Budgets ใน Google Sheets</span>
                </div>
                <div class="table-wrap" style="background:var(--bg-surface);">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th style="width:210px;">หมวดหมู่หลัก</th>
                        <th>หมวดหมู่ย่อย (กดเลือกได้มากกว่า 1 หมวด)</th>
                        <th style="width:150px;">งบประมาณ (บาท)</th>
                        <th style="width:48px;"></th>
                      </tr>
                    </thead>
                    <tbody id="budget-editor-body">
                      ${local.budgetDraft
                        .map((b, idx) => {
                          const parsed = parseBudgetTarget(b.targetCategory);
                          const main = parsed.main || budgetMainList[0] || 'อาหาร/เครื่องดื่ม';
                          const selectedSubs = parsed.subs;
                          const selectedSubSet = new Set(selectedSubs);
                          const isAllSubs = selectedSubs.length === 0;
                          const subChoices = [...new Set([...(expCatDict[main] || []), ...selectedSubs])]
                            .filter((s) => s && s !== 'ทั่วไป')
                            .sort((a, b) => a.localeCompare(b, 'th'));

                          return `
                            <tr>
                              <td style="vertical-align:top;">
                                <select class="table-input b-main" data-idx="${idx}">
                                  ${budgetMainList
                                    .map(
                                      (m) =>
                                        `<option value="${escapeHtml(m)}" ${m === main ? 'selected' : ''}>${escapeHtml(m)}</option>`
                                    )
                                    .join('')}
                                </select>
                              </td>
                              <td style="vertical-align:top;">
                                <div class="chip-list b-sub-chips" data-idx="${idx}" style="gap:5px;">
                                  <button
                                    type="button"
                                    class="chip b-sub-chip"
                                    data-idx="${idx}"
                                    data-sub="ALL"
                                    style="font-size:11.5px; padding:3px 9px; ${
                                      isAllSubs
                                        ? 'border-color:var(--accent-primary); background:var(--accent-primary-soft); color:var(--accent-primary); font-weight:700;'
                                        : 'opacity:0.75;'
                                    }"
                                  >
                                    ${isAllSubs ? '✓ ' : ''}ทุกหมวดย่อย
                                  </button>
                                  ${subChoices
                                    .map((s) => {
                                      const on = selectedSubSet.has(s);
                                      return `
                                        <button
                                          type="button"
                                          class="chip b-sub-chip"
                                          data-idx="${idx}"
                                          data-sub="${escapeHtml(s)}"
                                          style="font-size:11.5px; padding:3px 9px; ${
                                            on
                                              ? 'border-color:var(--accent-primary); background:var(--accent-primary-soft); color:var(--accent-primary); font-weight:700;'
                                              : ''
                                          }"
                                        >
                                          ${on ? '✓ ' : ''}${escapeHtml(s)}
                                        </button>
                                      `;
                                    })
                                    .join('')}
                                </div>
                              </td>
                              <td style="vertical-align:top;">
                                <input type="number" step="100" min="0" class="table-input mono b-amt" data-idx="${idx}" value="${b.budgetAmount}" />
                              </td>
                              <td style="vertical-align:top;">
                                <button type="button" class="btn btn-ghost btn-sm b-del" data-idx="${idx}" title="ลบงบหมวดนี้">✕</button>
                              </td>
                            </tr>
                          `;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>
                <div class="row-between" style="gap:8px; flex-wrap:wrap;">
                  <div class="row-wrap" style="gap:6px;">
                    <button type="button" class="btn btn-sm" id="btn-budget-add">➕ เพิ่ม 1 แถว</button>
                    <button type="button" class="btn btn-sm" id="btn-budget-add-3">➕ เพิ่ม 3 แถว</button>
                    <button type="button" class="btn btn-ghost btn-sm" id="btn-budget-add-missing" title="เพิ่มทุกหมวดหลักที่ยังไม่ได้ตั้งงบ">✨ เพิ่มทุกหมวดที่ยังไม่มีงบ</button>
                  </div>
                  <div class="row-wrap" style="gap:6px;">
                    <button type="button" class="btn btn-ghost btn-sm" id="btn-budget-cancel">ยกเลิก</button>
                    <button type="button" class="btn btn-primary btn-sm" id="btn-budget-save">
                      💾 บันทึกทั้งหมดลง Sheets ทีเดียว (${local.budgetDraft.length} หมวด)
                    </button>
                  </div>
                </div>
              </div>
            `
                : ''
            }
          </section>
        `;
              })()
            : ''
        }

        <!-- #4 Category Share Donut + Ranking Bar + Breakdown Table -->
        ${
          isVisible('category_donut')
            ? `
          <section id="dash-chart-category_donut" class="card stack-md">
            <div class="card-header" style="margin-bottom:0;">
              <div>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span class="badge badge-savings">กราฟ #4</span>
                  <h2 class="card-title">🍩 สัดส่วน & จัดอันดับหมวดหมู่รายจ่าย (Category Share & Ranking)</h2>
                </div>
                <p class="card-subtitle">ดูว่าเงินส่วนใหญ่ไหลไปที่หมวดหลักหรือหมวดย่อยใด พร้อมตารางสรุปจำนวนครั้งและค่าเฉลี่ย</p>
              </div>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <div class="segmented" id="pie-level-seg">
                  <button type="button" class="seg-btn ${local.pieLevel === 'mainCat' ? 'active' : ''}" data-level="mainCat">หมวดหมู่หลัก</button>
                  <button type="button" class="seg-btn ${local.pieLevel === 'subCat' ? 'active' : ''}" data-level="subCat">หมวดหมู่ย่อย</button>
                </div>
                ${hideBtnHtml('category_donut')}
              </div>
            </div>
            ${renderInlineComment(advisor.chartComments.category_donut)}
            ${
              metrics.expenseRows.length === 0
                ? `<div class="empty-state">ไม่มีข้อมูลรายจ่ายในรอบบัญชีที่เลือก</div>`
                : `
              <div class="grid-2">
                <div id="chart-expense-donut" class="chart-box"></div>
                <div id="chart-expense-hbar" class="chart-box"></div>
              </div>
              <details class="expander">
                <summary>📋 ดูตารางสรุปรายจ่ายแยกตามหมวดหมู่ย่อย (${subStats.length} หมวดย่อย)</summary>
                <div class="expander-body">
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
              </details>
            `
            }
          </section>
        `
            : ''
        }

        <!-- #5 Cycle-over-Cycle Category Delta (This Cycle vs Previous Cycle) -->
        ${
          isVisible('mom_category')
            ? `
          <section id="dash-chart-mom_category" class="card stack-sm">
            <div class="card-header" style="margin-bottom:0;">
              <div>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span class="badge badge-savings">กราฟ #5</span>
                  <h2 class="card-title">⚖️ เทียบรายจ่ายรายหมวด รอบนี้ vs รอบก่อนหน้า (Cycle-over-Cycle Delta)</h2>
                </div>
                <p class="card-subtitle">เห็นทันทีว่าหมวดไหนบานขึ้นหรือประหยัดลงเมื่อเทียบกับรอบบัญชีก่อนหน้า</p>
              </div>
              ${hideBtnHtml('mom_category')}
            </div>
            ${renderInlineComment(advisor.chartComments.mom_category)}
            ${
              !categoryDelta.hasPrevCycle || categoryDelta.categories.length === 0
                ? `<div class="empty-state">ต้องเลือกรอบบัญชีที่มีรอบก่อนหน้าเปรียบเทียบ (ไม่ใช่รอบแรกสุดหรือ All Time)</div>`
                : `
              <div class="grid-2">
                <div id="chart-mom-category" class="chart-box chart-box-sm"></div>
                <div class="table-wrap">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>หมวดหมู่หลัก</th>
                        <th class="num-col">${escapeHtml(categoryDelta.prevCycleName)}</th>
                        <th class="num-col">รอบนี้</th>
                        <th class="num-col">เปลี่ยนแปลง</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${categoryDelta.categories
                        .map((c) => {
                          const sign = c.delta > 0 ? '+' : '';
                          const cls = c.delta > 0 ? 'text-expense' : c.delta < 0 ? 'text-income' : 'text-muted';
                          return `
                            <tr>
                              <td><strong>${escapeHtml(c.mainCat)}</strong></td>
                              <td class="num-col mono text-muted">${formatCurrency(c.previous, 0)}</td>
                              <td class="num-col mono"><strong>${formatCurrency(c.current, 0)}</strong></td>
                              <td class="num-col mono ${cls}">
                                <strong>${sign}${formatCurrency(c.delta, 0)}</strong>
                                ${c.previous > 0 ? `<span style="font-size:11.5px;"> (${sign}${c.deltaPct.toFixed(0)}%)</span>` : ''}
                              </td>
                            </tr>
                          `;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            `
            }
          </section>
        `
            : ''
        }

        <!-- #6 Day-of-Week Pattern + #7 Daily Spending Heatmap (paired cleanly when both visible) -->
        ${
          isVisible('dow_pattern') || isVisible('spending_heatmap')
            ? `
          <div class="${isVisible('dow_pattern') && isVisible('spending_heatmap') ? 'grid-2' : 'stack-lg'}">
            ${
              isVisible('dow_pattern')
                ? `
              <section id="dash-chart-dow_pattern" class="card stack-sm">
                <div class="card-header" style="margin-bottom:0;">
                  <div>
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                      <span class="badge badge-savings">กราฟ #6</span>
                      <h2 class="card-title">🗓️ พฤติกรรมการจ่ายตามวัน จ.–อา.</h2>
                    </div>
                    <p class="card-subtitle">เปรียบเทียบวันทำงาน (ฟ้า) กับวันหยุด (แดง) เพื่อจับจังหวะไลฟ์สไตล์</p>
                  </div>
                  ${hideBtnHtml('dow_pattern')}
                </div>
                ${renderInlineComment(advisor.chartComments.dow_pattern)}
                ${
                  metrics.expenseRows.length === 0
                    ? `<div class="empty-state">ไม่มีรายจ่ายในรอบนี้</div>`
                    : `<div id="chart-dow-pattern" class="chart-box chart-box-sm"></div>`
                }
              </section>
            `
                : ''
            }

            ${
              isVisible('spending_heatmap')
                ? `
              <section id="dash-chart-spending_heatmap" class="card stack-sm">
                <div class="card-header" style="margin-bottom:0;">
                  <div>
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                      <span class="badge badge-savings">กราฟ #7</span>
                      <h2 class="card-title">🔥 Spending Intensity Heatmap</h2>
                    </div>
                    <p class="card-subtitle">สีเข้ม = วันที่จ่ายเงินสูง มองเห็นช่วงเวลาที่เงินรั่วไหลในภาพเดียว</p>
                  </div>
                  ${hideBtnHtml('spending_heatmap')}
                </div>
                ${renderInlineComment(advisor.chartComments.spending_heatmap)}
                ${heatmapHtml}
              </section>
            `
                : ''
            }
          </div>
        `
            : ''
        }

        <!-- #8 Frequent Habits (Latte Factor) vs Top 5 Big-Ticket Spikes -->
        ${
          isVisible('habits_and_spikes')
            ? `
          <section id="dash-chart-habits_and_spikes" class="card stack-md">
            <div class="card-header" style="margin-bottom:0;">
              <div>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span class="badge badge-savings">กราฟ #8</span>
                  <h2 class="card-title">🔁 เทียบรายจ่ายจุกจิกซ้ำบ่อย (Latte Factor) vs 5 รายจ่ายก้อนใหญ่สุด</h2>
                </div>
                <p class="card-subtitle">ดูคู่กันเพื่อฟันธงว่าควรตัด "ของชิ้นใหญ่ที่เกิดไม่บ่อย" หรือ "รูรั่วชิ้นเล็กที่จ่ายซ้ำทุกวัน"</p>
              </div>
              ${hideBtnHtml('habits_and_spikes')}
            </div>
            ${renderInlineComment(advisor.chartComments.habits_and_spikes)}
            <div class="grid-2">
              <div class="stack-sm">
                <h3 class="section-heading" style="margin:0;">☕ พฤติกรรมที่จ่ายซ้ำบ่อย (Frequent Habits)</h3>
                ${
                  insights.topHabits.length === 0
                    ? `<div class="empty-state">ยังไม่มีรายจ่ายในรอบนี้</div>`
                    : `
                  <div class="table-wrap">
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th>รายการ / พฤติกรรม</th>
                          <th class="num-col">จำนวนครั้ง</th>
                          <th class="num-col">เฉลี่ย/ครั้ง</th>
                          <th class="num-col">รวมทั้งหมด</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${insights.topHabits
                          .map(
                            (h) => `
                          <tr>
                            <td>
                              <strong>${escapeHtml(h.label)}</strong>
                              <div style="font-size:11.5px; color:var(--text-muted);">${escapeHtml(h.category)}</div>
                            </td>
                            <td class="num-col mono"><span class="badge badge-neutral">${h.count} ครั้ง</span></td>
                            <td class="num-col mono">${formatCurrency(h.avg, 0)}</td>
                            <td class="num-col mono text-expense"><strong>${formatCurrency(h.total, 0)}</strong></td>
                          </tr>
                        `
                          )
                          .join('')}
                      </tbody>
                    </table>
                  </div>
                `
                }
              </div>

              <div class="stack-sm">
                <h3 class="section-heading" style="margin:0;">💎 Top 5 รายจ่ายก้อนใหญ่สุด (Big-Ticket Spikes)</h3>
                ${
                  insights.topExpenses.length === 0
                    ? `<div class="empty-state">ยังไม่มีรายจ่ายในรอบนี้</div>`
                    : `
                  <div class="tx-list">
                    ${insights.topExpenses
                      .map(
                        (it, idx) => `
                      <div class="tx-item" style="padding:10px 12px;">
                        <div class="tx-item-top">
                          <div>
                            <div class="tx-item-title">#${idx + 1} ${escapeHtml(it.note)}</div>
                            <div class="tx-item-meta">
                              <span>${escapeHtml(it.category)}</span>
                              <span>• ${escapeHtml(it.date)}</span>
                              <span>• ${escapeHtml(it.wallet)}</span>
                            </div>
                          </div>
                          <div class="tx-item-amount text-expense">${formatCurrency(it.amount)}</div>
                        </div>
                      </div>
                    `
                      )
                      .join('')}
                  </div>
                `
                }
              </div>
            </div>
          </section>
        `
            : ''
        }

        <!-- #9 Cycle-by-Cycle Savings & Investments Comparison -->
        ${
          isVisible('cycle_wealth')
            ? (() => {
                const allSavingsTxs = cycleComparison
                  .flatMap((c) => c.savingsTransactions || [])
                  .sort((a, b) => String(b.dateStr || '').localeCompare(String(a.dateStr || '')));
                const totalWithdrawn = cycleComparison.reduce((s, c) => s + (c.savingsWithdrawals || 0), 0);
                const totalLoaned = cycleComparison.reduce((s, c) => s + (c.savingsLoans || 0), 0);
                const totalRepaid = cycleComparison.reduce((s, c) => s + (c.savingsRepayments || 0), 0);
                const outstandingLoan = Math.max(0, totalLoaned - totalRepaid);

                const filteredSavTxs = allSavingsTxs.filter((tx) => {
                  if (local.savingsLedgerFilter === 'all') return true;
                  if (local.savingsLedgerFilter === 'outflows') {
                    return tx.savingsKind === 'withdraw' || tx.savingsKind === 'loan';
                  }
                  return tx.savingsKind === local.savingsLedgerFilter;
                });

                const kindMeta = {
                  withdraw: {
                    label: '🔓 ถอนใช้เลย (ไม่ต้องคืน)',
                    badge: 'badge-expense',
                    amtClass: 'text-expense',
                    sign: '-',
                  },
                  loan: {
                    label: '🏦 กู้เงินออม (ต้องคืน)',
                    badge: 'badge-warning',
                    amtClass: 'text-warning',
                    sign: '-',
                  },
                  repay: {
                    label: '♻️ คืนเงินกู้ออม',
                    badge: 'badge-income',
                    amtClass: 'text-income',
                    sign: '+',
                  },
                  deposit: {
                    label: '📥 ฝากเงินออม',
                    badge: 'badge-savings',
                    amtClass: 'text-savings',
                    sign: '+',
                  },
                };

                return `
          <section id="dash-chart-cycle_wealth" class="card stack-sm">
            <div class="card-header" style="margin-bottom:0;">
              <div>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span class="badge badge-savings">กราฟ #9</span>
                  <h2 class="card-title">📈 แนวโน้มเงินออม & เงินลงทุนข้ามรอบบัญชี (Cycle Wealth Trend)</h2>
                </div>
                <p class="card-subtitle">แยกยอดออมสุทธิ, 🔓 ถอนมาใช้เลย (ไม่ต้องคืน) และ 🏦 กู้เงินออม (ต้องคืน) ชัดเจนทุกรอบบัญชี</p>
              </div>
              ${hideBtnHtml('cycle_wealth')}
            </div>
            ${renderInlineComment(advisor.chartComments.cycle_wealth)}
            <div class="grid-2">
              <div id="chart-cycle-compare" class="chart-box chart-box-sm"></div>
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>รอบบัญชี</th>
                      <th class="num-col">รายรับ</th>
                      <th class="num-col">รายจ่าย</th>
                      <th class="num-col">🐷 ออมสุทธิ</th>
                      <th class="num-col" title="ถอนเงินออมมาใช้เลย ไม่ต้องคืน">🔓 ถอนใช้เลย</th>
                      <th class="num-col" title="กู้เงินออมมาใช้ (ต้องคืน)">🏦 กู้ (ต้องคืน)</th>
                      <th class="num-col">📈 ลงทุน</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${[...cycleComparison]
                      .reverse()
                      .map((c) => {
                        const wCell =
                          c.savingsWithdrawals > 0
                            ? `<span class="text-expense">-${formatCurrency(c.savingsWithdrawals, 0)}</span>`
                            : `<span class="text-muted">—</span>`;
                        const lCell =
                          c.savingsLoans > 0
                            ? `<span class="text-warning">-${formatCurrency(c.savingsLoans, 0)}</span>${
                                c.savingsRepayments > 0
                                  ? `<div style="font-size:10.5px;" class="text-income">คืน +${formatCurrency(c.savingsRepayments, 0)}</div>`
                                  : ''
                              }`
                            : c.savingsRepayments > 0
                            ? `<span class="text-income">คืน +${formatCurrency(c.savingsRepayments, 0)}</span>`
                            : `<span class="text-muted">—</span>`;
                        return `
                      <tr>
                        <td><strong>${escapeHtml(c.name)}</strong> ${c.status === 'ACTIVE' ? '<span class="badge badge-income">ACTIVE</span>' : ''}</td>
                        <td class="num-col mono text-income">${formatCurrency(c.income, 0)}</td>
                        <td class="num-col mono text-expense">${formatCurrency(c.expenses, 0)}</td>
                        <td class="num-col mono ${c.savings < 0 ? 'text-expense' : 'text-savings'}">${formatCurrency(c.savings, 0)}</td>
                        <td class="num-col mono">${wCell}</td>
                        <td class="num-col mono">${lCell}</td>
                        <td class="num-col mono text-invest">${formatCurrency(c.investments, 0)}</td>
                      </tr>
                    `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>

            <!-- Savings Transactions Breakdown: ถอนใช้เลย vs กู้ (ต้องคืน) -->
            <div style="border-top:1px solid var(--border-subtle); padding-top:12px; margin-top:4px;">
              <div class="row-between" style="gap:8px; flex-wrap:wrap;">
                <div class="row-wrap" style="gap:6px;">
                  <strong style="font-size:13.5px;">🐷 รายการเคลื่อนไหวเงินออม (${allSavingsTxs.length})</strong>
                  <span class="badge badge-expense mono" title="ถอนเงินออมมาใช้เลย ไม่ต้องคืน">🔓 ถอนใช้เลย: ${formatCurrency(totalWithdrawn, 0)}</span>
                  <span class="badge badge-warning mono" title="กู้เงินออมที่ต้องคืน">🏦 กู้ (ต้องคืน): ${formatCurrency(totalLoaned, 0)}</span>
                  ${
                    totalRepaid > 0
                      ? `<span class="badge badge-income mono">♻️ คืนแล้ว: ${formatCurrency(totalRepaid, 0)}</span>`
                      : ''
                  }
                  ${
                    outstandingLoan > 0
                      ? `<span class="badge badge-danger mono">⏳ ค้างคืน: ${formatCurrency(outstandingLoan, 0)}</span>`
                      : ''
                  }
                </div>
                <button type="button" class="btn btn-ghost btn-sm" id="btn-toggle-sav-ledger">
                  ${local.savingsLedgerOpen ? 'ซ่อนรายการ ▲' : 'ดูรายละเอียดรายการ ▼'}
                </button>
              </div>

              ${
                local.savingsLedgerOpen
                  ? `
                <div class="stack-sm" style="margin-top:10px;">
                  <div class="segmented" id="sav-ledger-filter-seg" style="width:fit-content; max-width:100%; overflow-x:auto;">
                    <button type="button" class="seg-btn ${local.savingsLedgerFilter === 'outflows' ? 'active' : ''}" data-sf="outflows">🔥 ถอน & กู้</button>
                    <button type="button" class="seg-btn ${local.savingsLedgerFilter === 'withdraw' ? 'active' : ''}" data-sf="withdraw">🔓 ถอนใช้เลย</button>
                    <button type="button" class="seg-btn ${local.savingsLedgerFilter === 'loan' ? 'active' : ''}" data-sf="loan">🏦 กู้ (ต้องคืน)</button>
                    <button type="button" class="seg-btn ${local.savingsLedgerFilter === 'repay' ? 'active' : ''}" data-sf="repay">♻️ คืนเงินกู้</button>
                    <button type="button" class="seg-btn ${local.savingsLedgerFilter === 'deposit' ? 'active' : ''}" data-sf="deposit">📥 ฝากออม</button>
                    <button type="button" class="seg-btn ${local.savingsLedgerFilter === 'all' ? 'active' : ''}" data-sf="all">ทั้งหมด</button>
                  </div>
                  ${
                    filteredSavTxs.length === 0
                      ? `<div class="empty-state" style="padding:18px;">ไม่มีรายการเงินออมในตัวกรองที่เลือก</div>`
                      : `
                    <div class="table-wrap" style="max-height:300px; overflow-y:auto;">
                      <table class="data-table">
                        <thead>
                          <tr>
                            <th>วันที่</th>
                            <th>รอบบัญชี</th>
                            <th>ประเภท</th>
                            <th>เป้าหมาย / รายละเอียด</th>
                            <th>กระเป๋า</th>
                            <th class="num-col">จำนวนเงิน</th>
                          </tr>
                        </thead>
                        <tbody>
                          ${filteredSavTxs
                            .map((tx) => {
                              const km = kindMeta[tx.savingsKind] || kindMeta.deposit;
                              const descText = tx.note
                                ? `${tx.category} — ${tx.note}`
                                : tx.category;
                              return `
                            <tr>
                              <td class="mono" style="font-size:12px; white-space:nowrap;">${escapeHtml(String(tx.dateStr || '').slice(0, 16))}</td>
                              <td style="font-size:12px; white-space:nowrap;">${escapeHtml(tx.cycleName || '')}</td>
                              <td style="white-space:nowrap;"><span class="badge ${km.badge}">${km.label}</span></td>
                              <td>${escapeHtml(descText)}</td>
                              <td style="white-space:nowrap;">${escapeHtml(tx.wallet)}</td>
                              <td class="num-col mono ${km.amtClass}"><strong>${km.sign}${formatCurrency(tx.amount, 0)}</strong></td>
                            </tr>
                          `;
                            })
                            .join('')}
                        </tbody>
                      </table>
                    </div>
                  `
                  }
                </div>
              `
                  : ''
              }
            </div>
          </section>
        `;
              })()
            : ''
        }

        <!-- #10 Deep Drill-Down Explorer (Treemap + Periodic Bar Explorer) -->
        ${
          isVisible('deep_drilldown')
            ? `
          <section id="dash-chart-deep_drilldown" class="card stack-md">
            <div class="card-header" style="margin-bottom:0;">
              <div>
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                  <span class="badge badge-savings">กราฟ #10</span>
                  <h2 class="card-title">🗺️ Deep Explorer (แผนผัง Treemap เจาะลึกถึงบิล & กราฟแท่งกรองตามช่วงเวลา)</h2>
                </div>
                <p class="card-subtitle">ซูมดูตั้งแต่หมวดหลักลงไปถึงโน้ตบิล หรือกรองแนวโน้มรายวัน/สัปดาห์/เดือน/ปี แบบละเอียด</p>
              </div>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <div class="segmented" id="drill-tab-seg">
                  <button type="button" class="seg-btn ${local.drillTab === 'both' ? 'active' : ''}" data-dtab="both">แสดงคู่กัน</button>
                  <button type="button" class="seg-btn ${local.drillTab === 'treemap' ? 'active' : ''}" data-dtab="treemap">🗺️ Treemap บิล</button>
                  <button type="button" class="seg-btn ${local.drillTab === 'periodic' ? 'active' : ''}" data-dtab="periodic">🔎 กรองตามช่วงเวลา</button>
                </div>
                ${hideBtnHtml('deep_drilldown')}
              </div>
            </div>
            ${renderInlineComment(advisor.chartComments.deep_drilldown)}

            ${
              local.drillTab === 'both' || local.drillTab === 'treemap'
                ? `
              <div class="stack-sm">
                <div class="row-between">
                  <h3 class="section-heading" style="margin:0;">🗺️ Expense Treemap (หมวดหมู่หลัก › หมวดหมู่ย่อย › รายละเอียดบิล)</h3>
                  <select id="treemap-main-filter" class="select" style="width:auto; min-width:190px;">
                    <option value="ALL">ทุกหมวดหมู่รายจ่าย</option>
                    ${expMainCats.map((m) => `<option value="${escapeHtml(m)}" ${local.treemapMainFilter === m ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('')}
                  </select>
                </div>
                ${
                  metrics.expenseRows.length === 0
                    ? `<div class="empty-state">ไม่มีข้อมูลรายจ่ายสำหรับแสดง Treemap</div>`
                    : `<div id="chart-expense-treemap" class="chart-box chart-box-lg"></div>`
                }
              </div>
            `
                : ''
            }

            ${
              local.drillTab === 'both' || local.drillTab === 'periodic'
                ? `
              <div class="stack-sm" style="${local.drillTab === 'both' ? 'padding-top:8px; border-top:1px solid var(--border-subtle);' : ''}">
                <div class="row-between" style="flex-wrap:wrap; gap:10px;">
                  <h3 class="section-heading" style="margin:0;">🔎 Periodic Bar Explorer (กรองรายวัน / สัปดาห์ / เดือน / ปี)</h3>
                  <div class="segmented" id="bar-period-seg">
                    <button type="button" class="seg-btn ${local.period === 'daily' ? 'active' : ''}" data-period="daily">รายวัน</button>
                    <button type="button" class="seg-btn ${local.period === 'weekly' ? 'active' : ''}" data-period="weekly">รายสัปดาห์</button>
                    <button type="button" class="seg-btn ${local.period === 'monthly' ? 'active' : ''}" data-period="monthly">รายเดือน</button>
                    <button type="button" class="seg-btn ${local.period === 'yearly' ? 'active' : ''}" data-period="yearly">รายปี</button>
                  </div>
                </div>
                <div class="grid-4">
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
              </div>
            `
                : ''
            }
          </section>
        `
            : ''
        }
      </div>
    `;

    // Mount visible ECharts instances
    if (isVisible('daily_cashflow')) {
      const dailyChartEl = container.querySelector('#chart-daily-cashflow');
      if (dailyChartEl) {
        if (local.dailyViewBy === 'pillars') {
          if (dailyCashflow.length > 0) {
            renderDailyCashflowChart(
              dailyChartEl,
              dailyCashflow,
              local.dailyBarMode,
              local.dailySeriesOn,
              metrics.expenseRows,
              metrics.incomeRows
            );
          }
        } else {
          const flowExcl =
            local.dailyExclusionsByFlow[local.dailyFlowType] || local.dailyExclusionsByFlow.expense;
          const srcRows =
            local.dailyFlowType === 'income'
              ? metrics.incomeRows || []
              : metrics.expenseRows || [];
          const catFiltered = srcRows.filter(
            (r) =>
              !flowExcl.main.has(r.mainCat) &&
              !flowExcl.sub.has(`${r.mainCat}: ${r.subCat}`)
          );
          if (catFiltered.length > 0) {
            renderDailyCategoryBarChart(dailyChartEl, catFiltered, local.dailyViewBy);
          }
        }
      }
    }
    if (isVisible('cumulative_burn') && dailyCashflow.length > 0) {
      renderCumulativeBurnChart(container.querySelector('#chart-cum-burn'), dailyCashflow);
    }
    if (isVisible('category_donut') && metrics.expenseRows.length > 0) {
      renderExpenseDonutAndHBar(
        container.querySelector('#chart-expense-donut'),
        container.querySelector('#chart-expense-hbar'),
        metrics.expenseRows,
        local.pieLevel
      );
    }
    if (isVisible('mom_category') && categoryDelta.hasPrevCycle && categoryDelta.categories.length > 0) {
      renderMomCategoryChart(container.querySelector('#chart-mom-category'), categoryDelta);
    }
    if (isVisible('dow_pattern') && metrics.expenseRows.length > 0) {
      renderDayOfWeekChart(container.querySelector('#chart-dow-pattern'), dowPattern);
    }
    if (isVisible('cycle_wealth')) {
      renderCycleComparisonChart(container.querySelector('#chart-cycle-compare'), cycleComparison);
    }
    if (isVisible('deep_drilldown')) {
      if ((local.drillTab === 'both' || local.drillTab === 'treemap') && metrics.expenseRows.length > 0) {
        renderExpenseTreemap(
          container.querySelector('#chart-expense-treemap'),
          metrics.expenseRows,
          local.treemapMainFilter
        );
      }
      if (local.drillTab === 'both' || local.drillTab === 'periodic') {
        renderPeriodicBarChart(
          container.querySelector('#chart-periodic-bar'),
          barFiltered,
          local.period,
          local.barColorDim
        );
      }
    }

    resizeHandler = () => {
      for (const inst of charts.values()) {
        inst.resize();
      }
    };
    window.addEventListener('resize', resizeHandler);

    // Handle pending smooth scroll & highlight when user clicks "เปิดดูกราฟ #N"
    if (local.pendingScrollChartId) {
      const targetId = local.pendingScrollChartId;
      local.pendingScrollChartId = null;
      requestAnimationFrame(() => {
        const el = container.querySelector(`#dash-chart-${targetId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.classList.add('chart-card-flash');
          setTimeout(() => el.classList.remove('chart-card-flash'), 2400);
        }
      });
    }

    // --- Event Bindings ---
    container.querySelector('#dash-cycle-select')?.addEventListener('change', (e) => {
      store.setSelectedCycleId(e.target.value);
    });

    if (local.aiOpen) {
      const summaryContext = buildAnonymizedFinanceContext({
        selectedCycle,
        metrics,
        insights,
        dowPattern,
        budgetCards,
        categoryDelta,
      });
      const mountAiPanel = () => {
        const aiRoot = container.querySelector('#ai-assistant-root');
        if (!aiRoot) return;
        renderAiAssistantPanel(aiRoot, {
          aiState: local.aiState,
          summaryContext,
          onStateChange: mountAiPanel,
          onClose: () => {
            local.aiOpen = false;
            render(container, store.getState());
          },
        });
      };
      mountAiPanel();
    }

    container.querySelector('#btn-toggle-ai')?.addEventListener('click', () => {
      local.aiOpen = !local.aiOpen;
      render(container, store.getState());
    });

    container.querySelector('#btn-export-excel')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      const origText = btn.textContent;
      btn.textContent = '⏳ กำลังสร้างไฟล์...';
      try {
        const res = await exportCycleToExcel({ selectedCycle, cycleTransactions, metrics });
        showToast(`ส่งออกไฟล์ ${res.filename} (${res.count} รายการ) เรียบร้อย!`, 'success');
      } catch (err) {
        showToast(`ส่งออก Excel ไม่สำเร็จ: ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = origText;
      }
    });

    container.querySelector('#btn-toggle-advisor')?.addEventListener('click', () => {
      local.advisorOpen = !local.advisorOpen;
      render(container, store.getState());
    });

    container.querySelector('#btn-whisper-open')?.addEventListener('click', () => {
      local.advisorOpen = true;
      render(container, store.getState());
    });

    container.querySelector('#btn-close-advisor')?.addEventListener('click', () => {
      local.advisorOpen = false;
      render(container, store.getState());
    });

    container.querySelector('#btn-toggle-picker')?.addEventListener('click', () => {
      local.pickerOpen = !local.pickerOpen;
      render(container, store.getState());
    });

    container.querySelector('#btn-close-picker')?.addEventListener('click', () => {
      local.pickerOpen = false;
      render(container, store.getState());
    });

    container.querySelector('#btn-toggle-tools')?.addEventListener('click', () => {
      local.toolsOpen = !local.toolsOpen;
      render(container, store.getState());
    });

    container.querySelector('#btn-apply-recommended')?.addEventListener('click', () => {
      store.setDashboardPreset('recommended', advisor.recommendedChartIds);
      showToast(`เลือกแสดง ${advisor.recommendedChartIds.length} กราฟที่เหมาะกับแนวโน้มตอนนี้แล้ว`, 'success');
    });

    container.querySelector('#dash-preset-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn || btn.dataset.preset === 'custom') return;
      store.setDashboardPreset(btn.dataset.preset, advisor.recommendedChartIds);
    });

    container.querySelectorAll('[data-toggle-chart]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.toggleChart;
        if (activeChartIds.length <= 1 && activeChartIds.includes(cid)) {
          showToast('ต้องเปิดแสดงอย่างน้อย 1 กราฟบนหน้า Dashboard', 'warning');
          return;
        }
        store.toggleDashboardChart(cid, activeChartIds);
      });
    });

    container.querySelectorAll('[data-hide-chart]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.toggleDashboardChart(btn.dataset.hideChart, activeChartIds);
      });
    });

    container.querySelectorAll('[data-jump-chart]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.jumpChart;
        local.pendingScrollChartId = cid;
        if (!activeChartIds.includes(cid)) {
          store.ensureDashboardChartVisible(cid, activeChartIds);
        } else {
          render(container, store.getState());
        }
      });
    });

    container.querySelector('#daily-flow-type-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-flow]');
      if (!btn) return;
      local.dailyFlowType = btn.dataset.flow === 'income' ? 'income' : 'expense';
      render(container, store.getState());
    });

    container.querySelector('#daily-view-by-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      local.dailyViewBy = btn.dataset.viewby;
      render(container, store.getState());
    });

    container.querySelector('#daily-cat-toggles')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-toggle-daily-cat]');
      if (!btn) return;
      const cat = btn.dataset.toggleDailyCat;
      const flowExcl = local.dailyExclusionsByFlow[local.dailyFlowType] || local.dailyExclusionsByFlow.expense;
      if (flowExcl.main.has(cat)) {
        flowExcl.main.delete(cat);
      } else {
        flowExcl.main.add(cat);
      }
      render(container, store.getState());
    });

    container.querySelector('#daily-sub-toggles')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-toggle-daily-sub]');
      if (!btn) return;
      const subKey = btn.dataset.toggleDailySub;
      const flowExcl = local.dailyExclusionsByFlow[local.dailyFlowType] || local.dailyExclusionsByFlow.expense;
      if (flowExcl.sub.has(subKey)) {
        flowExcl.sub.delete(subKey);
      } else {
        flowExcl.sub.add(subKey);
      }
      render(container, store.getState());
    });

    container.querySelector('#btn-toggle-daily-subpanel')?.addEventListener('click', () => {
      local.dailySubPanelOpen = !local.dailySubPanelOpen;
      render(container, store.getState());
    });

    container.querySelector('#btn-daily-cat-reset')?.addEventListener('click', () => {
      const flowExcl = local.dailyExclusionsByFlow[local.dailyFlowType] || local.dailyExclusionsByFlow.expense;
      flowExcl.main.clear();
      flowExcl.sub.clear();
      render(container, store.getState());
    });

    container.querySelector('#daily-bar-mode-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      local.dailyBarMode = btn.dataset.mode;
      render(container, store.getState());
    });

    container.querySelector('#daily-pillar-toggles')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pillar]');
      if (!btn) return;
      const key = btn.dataset.pillar;
      local.dailySeriesOn[key] = !local.dailySeriesOn[key];
      if (!Object.values(local.dailySeriesOn).some(Boolean)) {
        local.dailySeriesOn[key] = true;
      }
      render(container, store.getState());
    });

    container.querySelector('#drill-tab-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      local.drillTab = btn.dataset.dtab;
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

    // Budget editor bindings (Main Category + Sub-category + Amount)
    container.querySelector('#btn-toggle-sav-ledger')?.addEventListener('click', () => {
      local.savingsLedgerOpen = !local.savingsLedgerOpen;
      render(container, store.getState());
    });

    container.querySelector('#sav-ledger-filter-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sf]');
      if (!btn) return;
      local.savingsLedgerFilter = btn.dataset.sf;
      render(container, store.getState());
    });

    container.querySelector('#btn-toggle-budget-editor')?.addEventListener('click', () => {
      local.budgetEditorOpen = !local.budgetEditorOpen;
      render(container, store.getState());
    });

    container.querySelectorAll('.btn-edit-budget-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        local.budgetEditorOpen = true;
        render(container, store.getState());
        requestAnimationFrame(() => {
          const idx = btn.dataset.bidx;
          const inp = container.querySelector(`.b-amt[data-idx="${idx}"]`);
          if (inp) {
            inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
            inp.focus();
            inp.select();
          }
        });
      });
    });

    container.querySelectorAll('.b-main').forEach((sel) => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.dataset.idx);
        local.budgetDraft[idx].targetCategory = sel.value;
        render(container, store.getState());
      });
    });

    container.querySelectorAll('.b-sub-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        const sub = btn.dataset.sub;
        const parsed = parseBudgetTarget(local.budgetDraft[idx].targetCategory);
        const main = parsed.main || Object.keys(state.categoryDict?.['💸 รายจ่าย'] || {})[0] || 'อาหาร/เครื่องดื่ม';

        if (sub === 'ALL') {
          local.budgetDraft[idx].targetCategory = formatBudgetTarget(main, []);
        } else {
          const nextSet = new Set(parsed.subs);
          if (nextSet.has(sub)) {
            nextSet.delete(sub);
          } else {
            nextSet.add(sub);
          }
          local.budgetDraft[idx].targetCategory = formatBudgetTarget(main, [...nextSet]);
        }
        render(container, store.getState());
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
    const getBudgetMainCandidates = () => {
      const mains = Object.keys(state.categoryDict?.['💸 รายจ่าย'] || {});
      return mains.length > 0 ? mains : ['อาหาร/เครื่องดื่ม'];
    };

    const appendBudgetRows = (count = 1) => {
      if (!Array.isArray(local.budgetDraft)) {
        local.budgetDraft = (store.getState().budgets || []).map((b) => ({ ...b }));
      }
      const mains = getBudgetMainCandidates();
      const usedMains = new Set(local.budgetDraft.map((b) => parseBudgetTarget(b.targetCategory).main));
      const unused = mains.filter((m) => !usedMains.has(m));

      for (let i = 0; i < count; i += 1) {
        const nextMain = unused[i] || mains[(local.budgetDraft.length + i) % mains.length] || 'อาหาร/เครื่องดื่ม';
        local.budgetDraft.push({
          targetCategory: nextMain,
          budgetAmount: 3000,
        });
      }
      render(container, store.getState());
    };

    container.querySelector('#btn-budget-add')?.addEventListener('click', () => {
      appendBudgetRows(1);
    });

    container.querySelector('#btn-budget-add-3')?.addEventListener('click', () => {
      appendBudgetRows(3);
    });

    container.querySelector('#btn-budget-add-missing')?.addEventListener('click', () => {
      if (!Array.isArray(local.budgetDraft)) {
        local.budgetDraft = (store.getState().budgets || []).map((b) => ({ ...b }));
      }
      const mains = getBudgetMainCandidates();
      const usedMains = new Set(local.budgetDraft.map((b) => parseBudgetTarget(b.targetCategory).main));
      const missing = mains.filter((m) => !usedMains.has(m));
      if (missing.length === 0) {
        showToast('มีครบทุกหมวดหมู่หลักในตารางแล้ว (กด "➕ เพิ่ม 1 แถว" เพื่อเพิ่มงบย่อยเพิ่มได้)', 'info', 2500);
        return;
      }
      for (const m of missing) {
        local.budgetDraft.push({ targetCategory: m, budgetAmount: 3000 });
      }
      render(container, store.getState());
      showToast(`เพิ่ม ${missing.length} หมวดที่ยังไม่มีงบลงตารางแล้ว — ปรับยอดแล้วกดบันทึกทีเดียวได้เลย`, 'success', 2600);
    });

    container.querySelector('#btn-budget-cancel')?.addEventListener('click', () => {
      local.budgetEditorOpen = false;
      local.budgetDraft = null;
      render(container, store.getState());
    });

    container.querySelector('#btn-budget-save')?.addEventListener('click', async () => {
      const saveBtn = container.querySelector('#btn-budget-save');
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = '⏳ กำลังบันทึกลง Sheets...';
      }
      try {
        const draft = Array.isArray(local.budgetDraft)
          ? local.budgetDraft
          : (store.getState().budgets || []).map((b) => ({ ...b }));
        const validCount = draft.filter((b) => String(b.targetCategory || '').trim() !== '').length;
        await store.saveBudgetsTable(draft);
        local.budgetDraft = null;
        local.budgetEditorOpen = false;
        render(container, store.getState());
        showToast(`บันทึกงบประมาณทั้งหมด ${validCount} หมวดลง Google Sheets ทีเดียวเรียบร้อย!`, 'success');
      } catch (err) {
        showToast(`บันทึกงบประมาณไม่สำเร็จ: ${err.message}`, 'error');
        render(container, store.getState());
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

  function renderDailyCategoryBarChart(el, expenseRows, level) {
    const tc = getThemeColors();
    const datesSet = new Set();
    const catTotals = new Map();
    const matrix = new Map();
    const dayTotals = new Map();

    for (const tx of expenseRows) {
      const d = String(tx.dateOnly || tx.date || '').slice(0, 10);
      if (!d) continue;
      const grp = level === 'subCat' ? `${tx.mainCat}: ${tx.subCat}` : tx.mainCat;
      const amt = Number(tx.amount) || 0;
      datesSet.add(d);
      catTotals.set(grp, round2((catTotals.get(grp) || 0) + amt));
      dayTotals.set(d, round2((dayTotals.get(d) || 0) + amt));
      const key = `${d}||${grp}`;
      matrix.set(key, round2((matrix.get(key) || 0) + amt));
    }

    const dates = [...datesSet].sort();
    const groups = [...catTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name);
    const maxDayTotal = Math.max(1, ...dates.map((d) => dayTotals.get(d) || 0));

    const barSeries = groups.map((g) => ({
      name: g,
      type: 'bar',
      stack: 'dailyCat',
      barMaxWidth: 44,
      emphasis: { focus: 'series' },
      label: {
        show: true,
        position: 'inside',
        color: '#ffffff',
        fontSize: 11,
        fontWeight: 700,
        formatter: (p) => {
          const v = Number(p.value) || 0;
          // Show inside label only when segment is tall enough to avoid overlap
          if (v <= 0 || v / maxDayTotal < 0.085) return '';
          return `฿${Math.round(v).toLocaleString('en-US')}`;
        },
      },
      data: dates.map((d) => matrix.get(`${d}||${g}`) || 0),
    }));

    // Transparent cap series to render bold daily total on top of each stacked bar
    barSeries.push({
      name: '__total__',
      type: 'bar',
      stack: 'dailyCat',
      barMaxWidth: 44,
      silent: true,
      tooltip: { show: false },
      itemStyle: { color: 'transparent' },
      label: {
        show: true,
        position: 'top',
        distance: 6,
        color: tc.text,
        fontSize: 11.5,
        fontWeight: 800,
        formatter: (p) => {
          const total = dayTotals.get(dates[p.dataIndex]) || 0;
          return total > 0 ? `฿${Math.round(total).toLocaleString('en-US')}` : '';
        },
      },
      data: dates.map(() => 0),
    });

    mountChart(el, 'dailyCashflow', {
      color: CHART_PALETTE,
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        formatter: (params) => {
          const idx = params[0]?.dataIndex ?? 0;
          const dateStr = dates[idx] || '';
          const total = dayTotals.get(dateStr) || 0;
          const rows = params
            .filter((p) => p.seriesName !== '__total__' && Number(p.value) > 0)
            .sort((a, b) => Number(b.value) - Number(a.value))
            .map(
              (p) =>
                `<div style="display:flex; justify-content:space-between; gap:14px;"><span>${p.marker}${escapeHtml(p.seriesName)}</span><strong>${formatCurrency(p.value)}</strong></div>`
            )
            .join('');
          return `<div style="font-weight:700; margin-bottom:4px;">📅 ${escapeHtml(dateStr)} — รวม ${formatCurrency(total)}</div>${rows}`;
        },
      },
      legend: {
        type: 'scroll',
        top: 0,
        data: groups,
        textStyle: { color: tc.muted },
      },
      grid: { top: 44, left: 60, right: 16, bottom: 32 },
      xAxis: {
        type: 'category',
        data: dates.map((d) => d.slice(5)),
        axisLabel: { color: tc.muted },
        axisLine: { lineStyle: { color: tc.gridLine } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: tc.muted },
        splitLine: { lineStyle: { color: tc.gridLine } },
      },
      series: barSeries,
    });
  }

  function renderDailyCashflowChart(el, dailySeries, mode, seriesOn, expenseRows = [], incomeRows = []) {
    const tc = getThemeColors();
    const stackKey = mode === 'stacked' ? 'cashflow' : undefined;
    const radius = mode === 'stacked' ? [0, 0, 0, 0] : [5, 5, 0, 0];

    // Pre-index daily expense & income category breakdowns for rich hover tooltips
    const dayCatMap = new Map();
    for (const tx of expenseRows || []) {
      const d = String(tx.dateOnly || tx.date || '').slice(0, 10);
      if (!d) continue;
      if (!dayCatMap.has(d)) dayCatMap.set(d, new Map());
      const m = dayCatMap.get(d);
      m.set(tx.mainCat, round2((m.get(tx.mainCat) || 0) + (Number(tx.amount) || 0)));
    }

    const dayIncCatMap = new Map();
    for (const tx of incomeRows || []) {
      const d = String(tx.dateOnly || tx.date || '').slice(0, 10);
      if (!d) continue;
      if (!dayIncCatMap.has(d)) dayIncCatMap.set(d, new Map());
      const m = dayIncCatMap.get(d);
      const label = tx.subCat && tx.subCat !== 'ทั่วไป' ? `${tx.mainCat}: ${tx.subCat}` : tx.mainCat;
      m.set(label, round2((m.get(label) || 0) + (Number(tx.amount) || 0)));
    }

    const rawDefs = [
      { key: 'income', name: '📥 รายรับ', color: '#16a34a' },
      { key: 'expense', name: '💸 รายจ่าย', color: '#e0523c' },
      { key: 'savings', name: '🐷 เงินออม', color: '#0284c7' },
      { key: 'investment', name: '📈 เงินลงทุน', color: '#d97706' },
    ].filter((d) => seriesOn[d.key]);

    mountChart(el, 'dailyCashflow', {
      color: rawDefs.map((d) => d.color),
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        formatter: (params) => {
          const idx = params[0]?.dataIndex ?? 0;
          const dateStr = dailySeries[idx]?.date || '';
          const pillarLines = params
            .filter((p) => Number(p.value) > 0)
            .map(
              (p) =>
                `<div style="display:flex; justify-content:space-between; gap:14px;"><span>${p.marker}${escapeHtml(p.seriesName)}</span><strong>${formatCurrency(p.value)}</strong></div>`
            )
            .join('');
          const incCats = dayIncCatMap.get(dateStr);
          let incHtml = '';
          if (incCats && incCats.size > 0) {
            const topInc = [...incCats.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(
                ([c, v]) =>
                  `<div style="display:flex; justify-content:space-between; gap:14px; font-size:12px; opacity:0.9;"><span>• ${escapeHtml(c)}</span><span style="color:#16a34a;">+${formatCurrency(v)}</span></div>`
              )
              .join('');
            incHtml = `<div style="margin-top:6px; padding-top:5px; border-top:1px dashed ${tc.tooltipBorder};"><div style="font-size:11.5px; opacity:0.75; margin-bottom:2px;">รายละเอียดหมวดรายรับวันนี้:</div>${topInc}</div>`;
          }
          const cats = dayCatMap.get(dateStr);
          let catHtml = '';
          if (cats && cats.size > 0) {
            const topCats = [...cats.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(
                ([c, v]) =>
                  `<div style="display:flex; justify-content:space-between; gap:14px; font-size:12px; opacity:0.88;"><span>• ${escapeHtml(c)}</span><span>${formatCurrency(v)}</span></div>`
              )
              .join('');
            catHtml = `<div style="margin-top:6px; padding-top:5px; border-top:1px dashed ${tc.tooltipBorder};"><div style="font-size:11.5px; opacity:0.75; margin-bottom:2px;">รายละเอียดหมวดรายจ่ายวันนี้:</div>${topCats}</div>`;
          }
          return `<div style="font-weight:700; margin-bottom:4px;">📅 ${escapeHtml(dateStr)}</div>${pillarLines}${incHtml}${catHtml}`;
        },
      },
      legend: { bottom: 0, textStyle: { color: tc.muted } },
      grid: { top: 20, left: 60, right: 16, bottom: 48 },
      xAxis: {
        type: 'category',
        data: dailySeries.map((d) => d.date.slice(5)),
        axisLabel: { color: tc.muted },
        axisLine: { lineStyle: { color: tc.gridLine } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: tc.muted },
        splitLine: { lineStyle: { color: tc.gridLine } },
      },
      series: rawDefs.map((def) => ({
        name: def.name,
        type: 'bar',
        stack: stackKey,
        barMaxWidth: 22,
        itemStyle: { borderRadius: radius },
        data: dailySeries.map((d) => d[def.key]),
      })),
    });
  }

  function renderCumulativeBurnChart(el, dailySeries) {
    const tc = getThemeColors();
    mountChart(el, 'cumBurn', {
      color: ['#e0523c', '#0d9488'],
      tooltip: {
        trigger: 'axis',
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        valueFormatter: (v) => formatCurrency(v),
      },
      legend: { bottom: 0, textStyle: { color: tc.muted } },
      grid: { top: 18, left: 60, right: 16, bottom: 44 },
      xAxis: {
        type: 'category',
        data: dailySeries.map((d) => d.date.slice(5)),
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
          name: '🔥 รายจ่ายสะสม',
          type: 'line',
          smooth: true,
          areaStyle: { opacity: 0.16 },
          data: dailySeries.map((d) => d.cumulativeExpense),
        },
        {
          name: '💰 กระแสเงินสดสุทธิสะสม',
          type: 'line',
          smooth: true,
          areaStyle: { opacity: 0.1 },
          data: dailySeries.map((d) => d.cumulativeNet),
        },
      ],
    });
  }

  function renderMomCategoryChart(el, categoryDelta) {
    const tc = getThemeColors();
    const cats = categoryDelta.categories.slice(0, 8);
    mountChart(el, 'momCategory', {
      color: ['#94a3b8', '#e0523c'],
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        valueFormatter: (v) => formatCurrency(v, 0),
      },
      legend: { bottom: 0, textStyle: { color: tc.muted } },
      grid: { top: 18, left: 60, right: 16, bottom: 48 },
      xAxis: {
        type: 'category',
        data: cats.map((c) => (c.mainCat.length > 14 ? c.mainCat.slice(0, 13) + '…' : c.mainCat)),
        axisLabel: { color: tc.muted, interval: 0, rotate: cats.length > 4 ? 15 : 0 },
        axisLine: { lineStyle: { color: tc.gridLine } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: tc.muted },
        splitLine: { lineStyle: { color: tc.gridLine } },
      },
      series: [
        {
          name: `รอบก่อน (${categoryDelta.prevCycleName})`,
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { borderRadius: [5, 5, 0, 0] },
          data: cats.map((c) => c.previous),
        },
        {
          name: 'รอบนี้',
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { borderRadius: [5, 5, 0, 0] },
          data: cats.map((c) => ({
            value: c.current,
            itemStyle: {
              color: c.delta > 0 ? '#e0523c' : '#16a34a',
              borderRadius: [5, 5, 0, 0],
            },
          })),
        },
      ],
    });
  }

  function renderDayOfWeekChart(el, dowPattern) {
    const tc = getThemeColors();
    mountChart(el, 'dowPattern', {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        formatter: (params) => {
          const idx = params[0]?.dataIndex ?? 0;
          const d = dowPattern.days[idx];
          return `วัน${d.label}<br/>รวม: <strong>${formatCurrency(d.total)}</strong><br/>เฉลี่ย/วันที่มีจ่าย: ${formatCurrency(d.avgPerActiveDay)} (${d.count} รายการ)`;
        },
      },
      grid: { top: 18, left: 56, right: 16, bottom: 32 },
      xAxis: {
        type: 'category',
        data: dowPattern.days.map((d) => `วัน${d.label}`),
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
          type: 'bar',
          barMaxWidth: 32,
          data: dowPattern.days.map((d) => ({
            value: d.total,
            itemStyle: {
              color: d.isWeekend ? '#e0523c' : '#0284c7',
              borderRadius: [6, 6, 0, 0],
            },
          })),
        },
      ],
    });
  }

  function renderCycleComparisonChart(el, rows) {
    const tc = getThemeColors();
    mountChart(el, 'cycleCompare', {
      color: ['#0284c7', '#d97706', '#fb7185', '#a855f7'],
      tooltip: {
        trigger: 'axis',
        backgroundColor: tc.tooltipBg,
        borderColor: tc.tooltipBorder,
        textStyle: { color: tc.text },
        formatter: (params) => {
          const idx = params?.[0]?.dataIndex ?? 0;
          const row = rows[idx];
          if (!row) return '';
          const lines = [`<strong>${escapeHtml(row.name)}</strong>`];
          lines.push(`🐷 เงินออมสุทธิ: <b>${formatCurrency(row.savings, 0)}</b>`);
          if (row.savingsDeposits > 0) lines.push(`&nbsp;&nbsp;📥 ฝากออม: +${formatCurrency(row.savingsDeposits, 0)}`);
          if (row.savingsWithdrawals > 0)
            lines.push(`&nbsp;&nbsp;🔓 ถอนใช้เลย (ไม่ต้องคืน): -${formatCurrency(row.savingsWithdrawals, 0)}`);
          if (row.savingsLoans > 0)
            lines.push(`&nbsp;&nbsp;🏦 กู้เงินออม (ต้องคืน): -${formatCurrency(row.savingsLoans, 0)}`);
          if (row.savingsRepayments > 0)
            lines.push(`&nbsp;&nbsp;♻️ คืนเงินกู้ออม: +${formatCurrency(row.savingsRepayments, 0)}`);
          lines.push(`📈 เงินลงทุน: <b>${formatCurrency(row.investments, 0)}</b>`);
          return lines.join('<br/>');
        },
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
          name: '🐷 ออมสุทธิ',
          type: 'bar',
          barMaxWidth: 24,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: rows.map((r) => r.savings),
        },
        {
          name: '📈 ลงทุน',
          type: 'bar',
          barMaxWidth: 24,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: rows.map((r) => r.investments),
        },
        {
          name: '🔓 ถอนใช้เลย',
          type: 'bar',
          barMaxWidth: 18,
          itemStyle: { borderRadius: [0, 0, 5, 5] },
          data: rows.map((r) => (r.savingsWithdrawals > 0 ? -r.savingsWithdrawals : 0)),
        },
        {
          name: '🏦 กู้ (ต้องคืน)',
          type: 'bar',
          barMaxWidth: 18,
          itemStyle: { borderRadius: [0, 0, 5, 5] },
          data: rows.map((r) => (r.savingsLoans > 0 ? -r.savingsLoans : 0)),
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
        formatter: (p) =>
          `${escapeHtml(p.name)}<br/><strong>${formatCurrency(p.value)}</strong> (${p.percent}%)`,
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
          const path = (info.treePathInfo || [])
            .slice(1)
            .map((p) => escapeHtml(p.name))
            .join(' › ');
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
            {
              itemStyle: { borderColor: tc.tooltipBg, borderWidth: 2, gapWidth: 2 },
              colorSaturation: [0.45, 0.72],
            },
            {
              itemStyle: { borderColor: tc.tooltipBg, borderWidth: 1, gapWidth: 1 },
              colorSaturation: [0.35, 0.6],
            },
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
