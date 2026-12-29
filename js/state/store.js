/**
 * Centralized Reactive Store (`store.js`)
 * Manages normalized Google Sheets data, UI preferences (persisted in localStorage & URL params),
 * layout mode switching (Desktop / Mobile), theme switching (Light / Dark), and domain mutations.
 */

import { sheetsClient, SHEET_HEADERS } from '../api/sheetsClient.js';
import {
  DASHBOARD_CHART_CATALOG,
  DEFAULT_WALLETS,
  GENERAL_SAVINGS_SLOT,
  PRIORITY_LEVELS,
  buildCategoryDict,
  calculateEmiSchedule,
  calculateSavingsMetrics,
  computeWalletBalances,
  encodeReceivableDescWithGoal,
  findMatchingAdvanceRow,
  isSavingsWallet,
  normalizeLoans,
  normalizeTransactions,
  parseReceivableGoal,
} from '../services/financeEngine.js';
import { buildBillMeta, prorateDiscount } from '../services/billCodec.js';
import {
  compileQueueToBatch,
  createQueueId,
  previewQueueBalanceImpact,
} from '../services/oneWriteQueue.js';
import { generateBillId, getNowBangkok, round2 } from '../services/formatters.js';

const PREF_KEYS = {
  theme: 'mfp_theme',
  layout: 'mfp_layout_mode',
  sort: 'mfp_cat_sort',
  tab: 'mfp_active_tab',
  dashPreset: 'mfp_dash_preset',
  dashCharts: 'mfp_dash_charts',
  quickNotes: 'mfp_learned_quick_notes',
  writeMode: 'mfp_write_mode',
  oneWriteQueue: 'mfp_one_write_queue_v1',
};

const VALID_TABS = ['transaction', 'dashboard', 'receivables', 'goals', 'loans', 'settings'];
const VALID_SORTS = ['alpha', 'recent', 'frequent'];
const VALID_WRITE_MODES = ['one_write', 'instant'];
const VALID_DASH_PRESETS = ['recommended', 'essential', 'all', 'custom'];
const ALL_CHART_IDS = DASHBOARD_CHART_CATALOG.map((c) => c.id);
const ESSENTIAL_CHART_IDS = DASHBOARD_CHART_CATALOG.filter((c) => c.essential).map((c) => c.id);

function readUrlParam(name) {
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

function writeUrlParams(updates) {
  try {
    const url = new URL(window.location.href);
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === undefined || v === '') url.searchParams.delete(k);
      else url.searchParams.set(k, String(v));
    }
    window.history.replaceState({}, '', url.toString());
  } catch {
    // Ignore in non-browser or restricted history contexts
  }
}

function readStorage(key, fallback) {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

function normalizeCycles(records) {
  return (records || []).map((r, idx) => ({
    id: `cycle-${idx + 2}`,
    sheetRow: idx + 2,
    name: String(r['ชื่อรอบบัญชี'] ?? '').trim() || `Cycle #${idx + 1}`,
    start: String(r['เริ่มต้น'] ?? '').trim(),
    end: String(r['สิ้นสุด'] ?? '').trim(),
    status: String(r['สถานะ'] ?? '').trim() || 'CLOSED',
    carryForward: Number(r['ยอดยกมา']) || 0,
    krungthaiReal: Number(r['เงินจริงกรุงไทย']) || 0,
  }));
}

function normalizeReceivables(records) {
  return (records || []).map((r, idx) => ({
    sheetRow: idx + 2,
    id: String(r['ID'] ?? '').trim() || `R-${idx + 1}`,
    debtor: String(r['ชื่อคนติดเงิน'] ?? '').trim(),
    desc: String(r['รายการ/รายละเอียด'] ?? '').trim(),
    amount: Number(r['จำนวนเงิน']) || 0,
    wallet: String(r['กระเป๋าที่จ่าย'] ?? '').trim(),
    createdAt: String(r['วันที่สร้าง'] ?? '').trim(),
    status: String(r['สถานะ'] ?? '').trim() || '⏳ รอคืน',
    paidAt: String(r['วันที่คืน'] ?? '').trim(),
  }));
}

function normalizeGoals(records) {
  return (records || []).map((r, idx) => ({
    sheetRow: idx + 2,
    icon: String(r['ไอคอน'] ?? '').trim() || '🎯',
    name: String(r['ชื่อเป้าหมาย'] ?? '').trim(),
    target: Number(r['เป้าหมาย (บาท)']) || 0,
    saved: Number(r['สะสมแล้ว (บาท)']) || 0,
    priority: String(r['ความสำคัญ'] ?? '').trim() || PRIORITY_LEVELS[2],
  }));
}

function normalizeBudgets(records) {
  return (records || []).map((r, idx) => ({
    sheetRow: idx + 2,
    targetCategory: String(r['หมวดหมู่เป้าหมาย'] ?? '').trim(),
    budgetAmount: Number(r['งบประมาณ (บาท)']) || 0,
  }));
}

function normalizeQuickAdds(records) {
  return (records || []).map((r, idx) => ({
    sheetRow: idx + 2,
    label: String(r['ชื่อปุ่ม'] ?? '').trim(),
    type: String(r['ประเภท'] ?? '').trim(),
    category: String(r['หมวดหมู่'] ?? '').trim(),
    amount: Number(r['จำนวนเงิน']) || 0,
  }));
}

function resolveInitialTab() {
  const fromUrl = readUrlParam('tab');
  if (fromUrl && VALID_TABS.includes(fromUrl)) return fromUrl;
  const fromStorage = readStorage(PREF_KEYS.tab, 'transaction');
  return VALID_TABS.includes(fromStorage) ? fromStorage : 'transaction';
}

function resolveInitialSort() {
  const fromUrl = readUrlParam('sort');
  if (fromUrl && VALID_SORTS.includes(fromUrl)) return fromUrl;
  const fromStorage = readStorage(PREF_KEYS.sort, 'recent');
  return VALID_SORTS.includes(fromStorage) ? fromStorage : 'recent';
}

function resolveInitialLayout() {
  const fromUrl = readUrlParam('layout');
  if (fromUrl === 'mobile' || fromUrl === 'desktop') return fromUrl;
  return readStorage(PREF_KEYS.layout, 'desktop');
}

function resolveInitialDashPreset() {
  const raw = readStorage(PREF_KEYS.dashPreset, 'recommended');
  return VALID_DASH_PRESETS.includes(raw) ? raw : 'recommended';
}

function resolveInitialDashCharts() {
  try {
    const raw = localStorage.getItem(PREF_KEYS.dashCharts);
    if (!raw) return [...ESSENTIAL_CHART_IDS];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...ESSENTIAL_CHART_IDS];
    const valid = parsed.filter((id) => ALL_CHART_IDS.includes(id));
    return valid.length > 0 ? valid : [...ESSENTIAL_CHART_IDS];
  } catch {
    return [...ESSENTIAL_CHART_IDS];
  }
}

function resolveInitialQuickNotes() {
  try {
    const raw = localStorage.getItem(PREF_KEYS.quickNotes);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function resolveInitialWriteMode() {
  const raw = readStorage(PREF_KEYS.writeMode, 'one_write');
  return VALID_WRITE_MODES.includes(raw) ? raw : 'one_write';
}

function resolveInitialOneWriteQueue() {
  try {
    const raw = localStorage.getItem(PREF_KEYS.oneWriteQueue);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

class AppStore {
  constructor() {
    this.listeners = new Set();
    this.state = {
      loading: false,
      syncing: false,
      committingQueue: false,
      error: null,
      lastSyncedAt: null,
      isDemo: sheetsClient.isDemoMode(),

      // UI state (persisted)
      activeTab: resolveInitialTab(),
      categorySort: resolveInitialSort(),
      layoutMode: resolveInitialLayout(),
      themePref: readStorage(PREF_KEYS.theme, 'system'),
      selectedCycleId: null, // defaults to active/latest cycle after load
      dashPreset: resolveInitialDashPreset(), // 'recommended' | 'essential' | 'all' | 'custom'
      dashCustomCharts: resolveInitialDashCharts(),
      learnedQuickNotes: resolveInitialQuickNotes(),
      writeMode: resolveInitialWriteMode(), // 'one_write' | 'instant'
      oneWriteQueue: resolveInitialOneWriteQueue(),

      // Raw + normalized sheets
      rawMainRows: [],
      rawLoansRows: [],
      rawCategories: [],
      transactions: [],
      quickAdds: [],
      categoryDict: buildCategoryDict([]),
      loans: [],
      cycles: [],
      receivables: [],
      goals: [],
      wallets: [...DEFAULT_WALLETS],
      budgets: [],

      // Derived global metrics
      walletBalances: {},
      netWealth: 0,
      savingsMetrics: {
        deposits: 0,
        withdrawals: 0,
        loans: 0,
        repayments: 0,
        netFlow: 0,
        outstandingLoan: 0,
      },
    };
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) {
      fn(this.state);
    }
  }

  getState() {
    return this.state;
  }

  setState(patch) {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  // --- Persisted UI Preferences ---
  setActiveTab(tab) {
    if (!VALID_TABS.includes(tab)) return;
    writeStorage(PREF_KEYS.tab, tab);
    writeUrlParams({ tab });
    this.setState({ activeTab: tab });
  }

  setCategorySort(sort) {
    if (!VALID_SORTS.includes(sort)) return;
    writeStorage(PREF_KEYS.sort, sort);
    writeUrlParams({ sort });
    this.setState({ categorySort: sort });
  }

  setLayoutMode(mode) {
    const next = mode === 'mobile' ? 'mobile' : 'desktop';
    writeStorage(PREF_KEYS.layout, next);
    writeUrlParams({ layout: next });
    document.body.classList.toggle('layout-mobile', next === 'mobile');
    this.setState({ layoutMode: next });
  }

  toggleLayoutMode() {
    this.setLayoutMode(this.state.layoutMode === 'mobile' ? 'desktop' : 'mobile');
  }

  getResolvedTheme() {
    if (this.state.themePref === 'dark' || this.state.themePref === 'light') {
      return this.state.themePref;
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  setTheme(pref) {
    const next = pref === 'dark' || pref === 'light' ? pref : 'system';
    writeStorage(PREF_KEYS.theme, next);
    const resolved =
      next === 'system'
        ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : next;
    document.documentElement.setAttribute('data-theme', resolved);
    this.setState({ themePref: next });
  }

  toggleTheme() {
    const current = this.getResolvedTheme();
    this.setTheme(current === 'dark' ? 'light' : 'dark');
  }

  setSelectedCycleId(cycleId) {
    this.setState({ selectedCycleId: cycleId });
  }

  setDashboardPreset(preset, recommendedIds = []) {
    if (!VALID_DASH_PRESETS.includes(preset)) return;
    let nextCustom = this.state.dashCustomCharts;
    if (preset === 'all') nextCustom = [...ALL_CHART_IDS];
    else if (preset === 'essential') nextCustom = [...ESSENTIAL_CHART_IDS];
    else if (preset === 'recommended' && recommendedIds.length > 0) {
      nextCustom = [...recommendedIds];
    }
    writeStorage(PREF_KEYS.dashPreset, preset);
    writeStorage(PREF_KEYS.dashCharts, JSON.stringify(nextCustom));
    this.setState({ dashPreset: preset, dashCustomCharts: nextCustom });
  }

  toggleDashboardChart(chartId, currentActiveIds) {
    if (!ALL_CHART_IDS.includes(chartId)) return;
    const base = Array.isArray(currentActiveIds) ? [...currentActiveIds] : [...this.state.dashCustomCharts];
    const exists = base.includes(chartId);
    let next;
    if (exists) {
      if (base.length <= 1) return; // keep at least 1 chart visible
      next = base.filter((id) => id !== chartId);
    } else {
      next = ALL_CHART_IDS.filter((id) => base.includes(id) || id === chartId);
    }
    writeStorage(PREF_KEYS.dashPreset, 'custom');
    writeStorage(PREF_KEYS.dashCharts, JSON.stringify(next));
    this.setState({ dashPreset: 'custom', dashCustomCharts: next });
  }

  ensureDashboardChartVisible(chartId, currentActiveIds) {
    if (!ALL_CHART_IDS.includes(chartId)) return;
    const base = Array.isArray(currentActiveIds) ? [...currentActiveIds] : [...this.state.dashCustomCharts];
    if (base.includes(chartId)) return;
    const next = ALL_CHART_IDS.filter((id) => base.includes(id) || id === chartId);
    writeStorage(PREF_KEYS.dashPreset, 'custom');
    writeStorage(PREF_KEYS.dashCharts, JSON.stringify(next));
    this.setState({ dashPreset: 'custom', dashCustomCharts: next });
  }

  // --- Data Hydration ---
  async syncAll({ forceRefresh = false } = {}) {
    this.setState({ syncing: true, loading: !this.state.lastSyncedAt, error: null });
    try {
      const data = await sheetsClient.fetchAll({ forceRefresh });

      const walletNames = (data.wallets || [])
        .map((r) => String(r['ชื่อกระเป๋า'] ?? '').trim())
        .filter(Boolean);
      const wallets = walletNames.length > 0 ? walletNames : [...DEFAULT_WALLETS];

      const rawMainRows = Array.isArray(data.main) ? data.main : [];
      const transactions = normalizeTransactions(rawMainRows, wallets[0]);
      const quickAdds = normalizeQuickAdds(data.quickAdds);
      const rawCategories = Array.isArray(data.categories) ? data.categories : [];
      const categoryDict = buildCategoryDict(rawCategories);
      const rawLoansRows = Array.isArray(data.loans) ? data.loans : [];
      const loans = normalizeLoans(rawLoansRows, wallets[0]);
      const cycles = normalizeCycles(data.cycles);
      const receivables = normalizeReceivables(data.receivables);
      const goals = normalizeGoals(data.goals);
      const budgets = normalizeBudgets(data.budgets);

      const { balances: walletBalances, netWealth } = computeWalletBalances(transactions, wallets);
      const savingsMetrics = calculateSavingsMetrics(transactions);

      // Default selected cycle to the active cycle (or latest cycle)
      let selectedCycleId = this.state.selectedCycleId;
      if (
        !selectedCycleId ||
        (selectedCycleId !== 'ALL_TIME' && !cycles.some((c) => c.id === selectedCycleId))
      ) {
        const active = [...cycles].reverse().find((c) => c.status === 'ACTIVE');
        selectedCycleId = active ? active.id : cycles.length > 0 ? cycles[cycles.length - 1].id : 'ALL_TIME';
      }

      this.setState({
        loading: false,
        syncing: false,
        error: null,
        lastSyncedAt: getNowBangkok().timestamp,
        isDemo: sheetsClient.isDemoMode(),
        rawMainRows,
        rawLoansRows,
        rawCategories,
        transactions,
        quickAdds,
        categoryDict,
        loans,
        cycles,
        receivables,
        goals,
        wallets,
        budgets,
        walletBalances,
        netWealth,
        savingsMetrics,
        selectedCycleId,
      });
    } catch (err) {
      this.setState({
        loading: false,
        syncing: false,
        error: err.message || 'ไม่สามารถเชื่อมต่อข้อมูลได้',
        isDemo: sheetsClient.isDemoMode(),
      });
      throw err;
    }
  }

  // --- Helper: Adjust Goal Saved Amount in Google Sheets ---
  async updateGoalSavedDelta(goalName, deltaAmount) {
    if (!goalName || goalName === GENERAL_SAVINGS_SLOT || Math.abs(deltaAmount) < 0.005) return;
    const goal = this.state.goals.find((g) => g.name === goalName);
    if (!goal) return;
    const nextSaved = Math.max(0, round2((Number(goal.saved) || 0) + Number(deltaAmount)));
    await sheetsClient.updateCell('goals', goal.sheetRow, 4, nextSaved);
  }

  // --- Helper: Auto-learn Quick Notes into localStorage ---
  recordQuickNote(categoryOrMain, subCatOrNull, rawNote) {
    const note = String(rawNote || '').trim();
    if (!note || note === 'บันทึกด่วน' || note === 'บันทึกด่วน (Quick Action)') return;

    let mainCat = String(categoryOrMain || 'ทั่วไป').trim();
    let subCat = subCatOrNull ? String(subCatOrNull).trim() : 'ทั่วไป';
    if (!subCatOrNull && mainCat.includes(':')) {
      const idx = mainCat.indexOf(':');
      subCat = mainCat.slice(idx + 1).trim() || 'ทั่วไป';
      mainCat = mainCat.slice(0, idx).trim() || 'ทั่วไป';
    }

    const list = [...(this.state.learnedQuickNotes || [])];
    const nowMs = Date.now();
    const existingIdx = list.findIndex(
      (item) => item.mainCat === mainCat && item.subCat === subCat && item.note === note
    );
    if (existingIdx >= 0) {
      list[existingIdx] = {
        ...list[existingIdx],
        count: (Number(list[existingIdx].count) || 1) + 1,
        lastUsedMs: nowMs,
      };
    } else {
      list.unshift({ mainCat, subCat, note, count: 1, lastUsedMs: nowMs });
    }
    const trimmed = list.slice(0, 200);
    writeStorage(PREF_KEYS.quickNotes, JSON.stringify(trimmed));
    this.state = { ...this.state, learnedQuickNotes: trimmed };
  }

  // --- One Write Mode & Draft Queue (localStorage persisted) ---

  setWriteMode(mode) {
    const next = VALID_WRITE_MODES.includes(mode) ? mode : 'one_write';
    writeStorage(PREF_KEYS.writeMode, next);
    this.setState({ writeMode: next });
  }

  _persistOneWriteQueue(nextQueue) {
    writeStorage(PREF_KEYS.oneWriteQueue, JSON.stringify(nextQueue));
    this.setState({ oneWriteQueue: nextQueue });
  }

  enqueueOneWrite(entry) {
    const item = { ...entry, id: entry?.id || createQueueId('ow') };
    const next = [...(this.state.oneWriteQueue || []), item];
    this._persistOneWriteQueue(next);
    return item;
  }

  enqueueManyOneWrite(entries = []) {
    const valid = (entries || []).filter(Boolean).map((e) => ({
      ...e,
      id: e.id || createQueueId('ow'),
    }));
    if (valid.length === 0) return [];
    const next = [...(this.state.oneWriteQueue || []), ...valid];
    this._persistOneWriteQueue(next);
    return valid;
  }

  updateOneWriteItem(id, nextEntry) {
    const list = [...(this.state.oneWriteQueue || [])];
    const idx = list.findIndex((it) => it.id === id);
    if (idx < 0) return null;
    const updated = { ...nextEntry, id };
    list[idx] = updated;
    this._persistOneWriteQueue(list);
    return updated;
  }

  duplicateOneWriteItem(id) {
    const list = [...(this.state.oneWriteQueue || [])];
    const idx = list.findIndex((it) => it.id === id);
    if (idx < 0) return null;
    const copy = structuredClone(list[idx]);
    copy.id = createQueueId('ow');
    if (copy.kind === 'multi' && Array.isArray(copy.items)) {
      copy.items = copy.items.map((it) => ({ ...it, id: createQueueId('mi') }));
      delete copy.billId;
    }
    list.splice(idx + 1, 0, copy);
    this._persistOneWriteQueue(list);
    return copy;
  }

  removeOneWriteItem(id) {
    const next = (this.state.oneWriteQueue || []).filter((it) => it.id !== id);
    this._persistOneWriteQueue(next);
  }

  clearOneWriteQueue() {
    this._persistOneWriteQueue([]);
  }

  /**
   * Apply newly committed rows & goal updates directly to in-memory state so UI updates
   * immediately in 0ms without needing a redundant 9-sheet fetchAll round-trip.
   */
  applyOptimisticMainAppend(newRows = [], goalUpdates = []) {
    const baseMain =
      this.state.rawMainRows.length > 0
        ? this.state.rawMainRows
        : [SHEET_HEADERS.main];
    const rawMainRows = [...baseMain, ...newRows];
    const wallets = this.state.wallets?.length ? this.state.wallets : [...DEFAULT_WALLETS];
    const transactions = normalizeTransactions(rawMainRows, wallets[0]);
    const { balances: walletBalances, netWealth } = computeWalletBalances(transactions, wallets);
    const savingsMetrics = calculateSavingsMetrics(transactions);

    let goals = this.state.goals;
    if (goalUpdates.length > 0) {
      const updByRow = new Map(goalUpdates.map((u) => [u.sheetRow, u.nextSaved]));
      goals = this.state.goals.map((g) =>
        updByRow.has(g.sheetRow) ? { ...g, saved: updByRow.get(g.sheetRow) } : g
      );
    }

    this.setState({
      rawMainRows,
      transactions,
      walletBalances,
      netWealth,
      savingsMetrics,
      goals,
      lastSyncedAt: getNowBangkok().timestamp,
      error: null,
    });
  }

  async commitOneWriteQueue() {
    const queue = [...(this.state.oneWriteQueue || [])];
    if (queue.length === 0) {
      throw new Error('ไม่มีรายการในคิว One Write');
    }

    const preview = previewQueueBalanceImpact(
      queue,
      this.state.wallets,
      this.state.walletBalances,
      this.state.netWealth
    );
    const compiled = compileQueueToBatch(queue, { goals: this.state.goals });
    if (compiled.mainRows.length === 0) {
      throw new Error('ไม่พบรายการที่มียอดเงินถูกต้องในคิว');
    }

    this.setState({ committingQueue: true, error: null });
    try {
      const cellUpdates = compiled.goalUpdates.map((g) => ({
        sheetKey: 'goals',
        row: g.sheetRow,
        col: g.col,
        value: g.nextSaved,
      }));

      const res = await sheetsClient.batchCommit({
        appends: [{ sheetKey: 'main', rows: compiled.mainRows }],
        cellUpdates,
      });

      for (const qn of compiled.quickNotesToLearn) {
        this.recordQuickNote(qn.mainCat, qn.subCat, qn.note);
      }

      // Clear persisted queue & update state immediately without second network call
      writeStorage(PREF_KEYS.oneWriteQueue, '[]');
      this.state = { ...this.state, oneWriteQueue: [], committingQueue: false };
      this.applyOptimisticMainAppend(compiled.mainRows, compiled.goalUpdates);

      return {
        ...compiled.stats,
        goalUpdates: compiled.goalUpdates,
        walletDiffs: preview.changedWallets,
        netBefore: preview.netBefore,
        netAfter: preview.netAfter,
        netDelta: preview.netDelta,
        usedFallback: Boolean(res?.usedFallback),
      };
    } catch (err) {
      this.setState({ committingQueue: false });
      throw err;
    }
  }

  // --- Domain Actions ---

  async addSingleTransaction({ timestamp, type, category, amount, note, wallet }) {
    this.recordQuickNote(category, null, note);
    const rows = [[timestamp, type, category, Number(amount), note || '', wallet, '']];
    await sheetsClient.batchCommit({ appends: [{ sheetKey: 'main', rows }] });
    this.applyOptimisticMainAppend(rows);
  }

  async addMultiItemBill({ timestamp, type, wallet, shop, discount, items }) {
    const billId = generateBillId();
    const { netItems, subtotal, discount: disc, netTotal } = prorateDiscount(
      items.map((it) => it.price),
      discount
    );

    const rows = items.map((it, idx) => {
      const fullCat =
        it.subCat && it.subCat !== 'ทั่วไป' ? `${it.mainCat}: ${it.subCat}` : it.mainCat;
      this.recordQuickNote(it.mainCat, it.subCat || 'ทั่วไป', it.note);
      const meta = buildBillMeta(billId, it.price, subtotal, disc, netTotal, shop);
      return [timestamp, type, fullCat, netItems[idx], it.note || '', wallet, meta];
    });

    await sheetsClient.batchCommit({ appends: [{ sheetKey: 'main', rows }] });
    this.applyOptimisticMainAppend(rows);
    return { billId, subtotal, discount: disc, netTotal, count: rows.length };
  }

  async addSavingsTransaction({ timestamp, actionType, wallet, amount, note, allocations }) {
    // actionType: 'เงินออม' | 'ถอนเงินออม' | 'กู้เงินออม' | 'คืนเงินกู้ออม'
    const compiled = compileQueueToBatch(
      [
        {
          kind: 'savings',
          timestamp,
          actionType,
          wallet,
          amount,
          note,
          allocations,
        },
      ],
      { goals: this.state.goals }
    );
    this.recordQuickNote('บริหารเงินออม', actionType, note);

    const cellUpdates = compiled.goalUpdates.map((g) => ({
      sheetKey: 'goals',
      row: g.sheetRow,
      col: g.col,
      value: g.nextSaved,
    }));

    if (compiled.mainRows.length > 0 || cellUpdates.length > 0) {
      await sheetsClient.batchCommit({
        appends: compiled.mainRows.length > 0 ? [{ sheetKey: 'main', rows: compiled.mainRows }] : [],
        cellUpdates,
      });
      this.applyOptimisticMainAppend(compiled.mainRows, compiled.goalUpdates);
    }
  }

  async calibrateWallets(targetBalancesMap) {
    const nowStr = getNowBangkok().timestamp;
    const rows = [];
    for (const [wallet, targetVal] of Object.entries(targetBalancesMap)) {
      if (targetVal === null || targetVal === undefined || targetVal === '') continue;
      const numericTarget = Number(targetVal);
      if (!Number.isFinite(numericTarget)) continue;
      const current = Number(this.state.walletBalances[wallet]) || 0;
      const diff = round2(numericTarget - current);
      if (Math.abs(diff) < 0.01) continue;

      rows.push([
        nowStr,
        diff > 0 ? '⚖️ ปรับยอดเพิ่ม' : '⚖️ ปรับยอดลด',
        'ปรับยอดบัญชีจริง',
        Math.abs(diff),
        'คาลิเบรทยอดเงินจริง',
        wallet,
        '',
      ]);
    }

    if (rows.length === 0) return 0;
    await sheetsClient.appendRows('main', rows);
    await this.syncAll({ forceRefresh: false });
    return rows.length;
  }

  async createNewCycle({ name, carryForward = 0 }) {
    const nowStr = getNowBangkok().timestamp;
    const activeCycle = this.state.cycles.find((c) => c.status === 'ACTIVE');

    if (activeCycle) {
      const primaryWallet = this.state.wallets[0];
      const primaryBal = this.state.walletBalances[primaryWallet] || 0;
      await sheetsClient.updateCell('cycles', activeCycle.sheetRow, 3, nowStr);
      await sheetsClient.updateCell('cycles', activeCycle.sheetRow, 4, 'CLOSED');
      await sheetsClient.updateCell('cycles', activeCycle.sheetRow, 6, round2(primaryBal));
    }

    await sheetsClient.appendRows('cycles', [
      [name.trim(), nowStr, '', 'ACTIVE', Number(carryForward) || 0, 0],
    ]);
    await this.syncAll({ forceRefresh: true });
  }

  async addReceivable({ debtor, desc, amount, wallet, sourceGoal = '' }) {
    const now = getNowBangkok();
    const id = `R-${now.dateStr.replace(/-/g, '')}-${Math.random().toString(16).slice(2, 5).toUpperCase()}`;
    const cleanDebtor = debtor.trim();
    const cleanDesc = desc.trim();
    const numAmt = round2(Number(amount));
    const isSav = isSavingsWallet(wallet);
    const cleanGoal = isSav ? String(sourceGoal || '').trim() : '';

    const storedDesc = cleanGoal ? encodeReceivableDescWithGoal(cleanDesc, cleanGoal) : cleanDesc;
    const mainCat =
      cleanGoal && cleanGoal !== GENERAL_SAVINGS_SLOT
        ? `ลูกหนี้: ${cleanDebtor} [ยืม Goal: ${cleanGoal}]`
        : `ลูกหนี้: ${cleanDebtor}`;
    const mainNote = cleanGoal
      ? `หารบิล: ${cleanDesc} (ยืมจาก Goal: ${cleanGoal})`
      : `หารบิล: ${cleanDesc}`;

    const cellUpdates = [];
    if (cleanGoal && cleanGoal !== GENERAL_SAVINGS_SLOT) {
      const goalObj = this.state.goals.find((g) => g.name === cleanGoal);
      if (goalObj) {
        const nextSaved = Math.max(0, round2((Number(goalObj.saved) || 0) - numAmt));
        cellUpdates.push({ sheetKey: 'goals', row: goalObj.sheetRow, col: 4, value: nextSaved });
      }
    }

    await sheetsClient.batchCommit({
      appends: [
        {
          sheetKey: 'receivables',
          rows: [[id, cleanDebtor, storedDesc, numAmt, wallet, now.timestamp, '⏳ รอคืน', '']],
        },
        {
          sheetKey: 'main',
          rows: [[now.timestamp, '🤝 เงินทดจ่าย', mainCat, numAmt, mainNote, wallet, '']],
        },
      ],
      cellUpdates,
    });
    await this.syncAll({ forceRefresh: false });
  }

  async markReceivablePaid(receivable, receiveWallet, { targetGoal = '' } = {}) {
    const nowStr = getNowBangkok().timestamp;
    const numAmt = round2(Number(receivable.amount));
    const { cleanDesc } = parseReceivableGoal(receivable.desc);
    const isSav = isSavingsWallet(receiveWallet);
    const cleanGoal = isSav ? String(targetGoal || '').trim() : '';

    const mainCat =
      cleanGoal && cleanGoal !== GENERAL_SAVINGS_SLOT
        ? `ลูกหนี้: ${receivable.debtor} [คืน Goal: ${cleanGoal}]`
        : `ลูกหนี้: ${receivable.debtor}`;
    const mainNote = cleanGoal
      ? `ได้รับคืนเงินทดจ่าย: ${cleanDesc} (คืนเข้า Goal: ${cleanGoal})`
      : `ได้รับคืนเงินทดจ่าย: ${cleanDesc}`;

    const paidAtInfo = cleanGoal
      ? `${nowStr} (คืนเข้า ${receiveWallet} • Goal: ${cleanGoal})`
      : receiveWallet && receiveWallet !== receivable.wallet
      ? `${nowStr} (คืนเข้า ${receiveWallet})`
      : nowStr;

    const cellUpdates = [
      { sheetKey: 'receivables', row: receivable.sheetRow, col: 7, value: '✅ คืนแล้ว' },
      { sheetKey: 'receivables', row: receivable.sheetRow, col: 8, value: paidAtInfo },
    ];

    if (cleanGoal && cleanGoal !== GENERAL_SAVINGS_SLOT) {
      const goalObj = this.state.goals.find((g) => g.name === cleanGoal);
      if (goalObj) {
        const nextSaved = Math.max(0, round2((Number(goalObj.saved) || 0) + numAmt));
        cellUpdates.push({ sheetKey: 'goals', row: goalObj.sheetRow, col: 4, value: nextSaved });
      }
    }

    await sheetsClient.batchCommit({
      appends: [
        {
          sheetKey: 'main',
          rows: [[nowStr, '🤝 รับคืนเงินทดจ่าย', mainCat, numAmt, mainNote, receiveWallet, '']],
        },
      ],
      cellUpdates,
    });
    await this.syncAll({ forceRefresh: false });
  }

  async waiveReceivable(receivable, { convertToExpense = false, expenseCategory = '' } = {}) {
    const nowStr = getNowBangkok().timestamp;
    await sheetsClient.updateCell('receivables', receivable.sheetRow, 7, '🚫 ยกเลิกไม่ต้องจ่าย');
    await sheetsClient.updateCell('receivables', receivable.sheetRow, 8, `ยกเลิกเมื่อ ${nowStr}`);

    let converted = false;
    if (convertToExpense && expenseCategory) {
      const matchRow = findMatchingAdvanceRow(
        this.state.rawMainRows,
        receivable.createdAt,
        receivable.debtor,
        receivable.amount
      );
      if (matchRow) {
        await sheetsClient.updateCell('main', matchRow, 2, 'รายจ่าย');
        await sheetsClient.updateCell('main', matchRow, 3, expenseCategory);
        await sheetsClient.updateCell(
          'main',
          matchRow,
          5,
          `${receivable.desc} (ตัดจบไม่รับคืน: ${receivable.debtor})`
        );
        converted = true;
      }
    }

    await this.syncAll({ forceRefresh: true });
    return { converted };
  }

  async saveReceivablesTable(records) {
    const rows = sheetsClient.toSheetRows('receivables', records);
    await sheetsClient.replaceSheet('receivables', rows);
    await this.syncAll({ forceRefresh: true });
  }

  async addGoal({ icon, name, target, saved = 0, priority = PRIORITY_LEVELS[2] }) {
    await sheetsClient.appendRows('goals', [
      [icon || '🎯', name.trim(), Number(target) || 0, Number(saved) || 0, priority],
    ]);
    await this.syncAll({ forceRefresh: false });
  }

  async saveGoalsTable(goalsList) {
    const records = goalsList.map((g) => ({
      ไอคอน: g.icon || '🎯',
      ชื่อเป้าหมาย: g.name,
      'เป้าหมาย (บาท)': Number(g.target) || 0,
      'สะสมแล้ว (บาท)': Number(g.saved) || 0,
      ความสำคัญ: g.priority || PRIORITY_LEVELS[2],
    }));
    const rows = sheetsClient.toSheetRows('goals', records);
    await sheetsClient.replaceSheet('goals', rows);
    await this.syncAll({ forceRefresh: true });
  }

  async createLoan({ title, principal, annualRate, months, sourceGoal, recvWallet }) {
    const nowStr = getNowBangkok().timestamp;
    const cleanTitle = title.trim() || `สัญญาเงินกู้ #${this.state.loans.length + 1}`;
    const pVal = Number(principal);

    await sheetsClient.appendRows('loans', [
      [pVal, Number(annualRate) || 0, Number(months) || 12, 0, '', cleanTitle, sourceGoal, recvWallet, '🟢 กำลังผ่อน'],
    ]);

    await this.updateGoalSavedDelta(sourceGoal, -pVal);

    const loanCat =
      sourceGoal !== GENERAL_SAVINGS_SLOT
        ? `บริหารเงินออม: กู้เงินออม [${sourceGoal}]`
        : 'บริหารเงินออม: กู้เงินออม';

    await sheetsClient.appendRows('main', [
      [nowStr, 'กู้เงินออม', loanCat, pVal, `เปิดสัญญาเงินกู้: ${cleanTitle}`, recvWallet, ''],
    ]);

    await this.syncAll({ forceRefresh: true });
  }

  async payLoanInstallment(loan, { payWallet, addInterestToGoal = false }) {
    const now = getNowBangkok();
    const { emi, schedule } = calculateEmiSchedule(loan.principal, loan.annualRate, loan.months);
    const nextIdx = loan.paidMonths;
    if (nextIdx >= loan.months) return null;

    const installment = schedule[nextIdx];
    const nextPaidCount = loan.paidMonths + 1;

    await sheetsClient.updateCell('loans', loan.sheetRow, 4, nextPaidCount);
    await sheetsClient.updateCell('loans', loan.sheetRow, 5, now.yearMonth);
    if (nextPaidCount >= loan.months) {
      await sheetsClient.updateCell('loans', loan.sheetRow, 9, '✅ ปิดสัญญาแล้ว');
    }

    const goalReturnAmt = addInterestToGoal ? emi : installment.principalPayment;
    await this.updateGoalSavedDelta(loan.sourceGoal, goalReturnAmt);

    const repayCat =
      loan.sourceGoal !== GENERAL_SAVINGS_SLOT
        ? `บริหารเงินออม: คืนเงินกู้ออม [${loan.sourceGoal}]`
        : 'บริหารเงินออม: คืนเงินกู้ออม';

    const note =
      `ค่างวด ${loan.title} (${nextPaidCount}/${loan.months})` +
      ` (เงินต้น ฿${installment.principalPayment.toFixed(2)} + ดอก ฿${installment.interestPayment.toFixed(2)})`;

    await sheetsClient.appendRows('main', [
      [now.timestamp, 'คืนเงินกู้ออม', repayCat, emi, note, payWallet, ''],
    ]);

    await this.syncAll({ forceRefresh: true });
    return {
      emi,
      principalPayment: installment.principalPayment,
      interestPayment: installment.interestPayment,
      goalReturnAmt,
      nextPaidCount,
      closed: nextPaidCount >= loan.months,
    };
  }

  async saveLoansTable(loansList) {
    const rows = [
      [...SHEET_HEADERS.loans],
      ...loansList.map((l) => [
        Number(l.principal) || 0,
        Number(l.annualRate) || 0,
        Math.max(1, Math.floor(Number(l.months) || 1)),
        Math.max(0, Math.floor(Number(l.paidMonths) || 0)),
        l.lastPaid || '',
        l.title || '',
        l.sourceGoal || GENERAL_SAVINGS_SLOT,
        l.recvWallet || this.state.wallets[0],
        l.status || '🟢 กำลังผ่อน',
      ]),
    ];
    await sheetsClient.replaceSheet('loans', rows);
    await this.syncAll({ forceRefresh: true });
  }

  async saveBudgetsTable(budgetsList) {
    const records = budgetsList
      .filter((b) => String(b.targetCategory || '').trim() !== '')
      .map((b) => ({
        หมวดหมู่เป้าหมาย: String(b.targetCategory).trim(),
        'งบประมาณ (บาท)': Number(b.budgetAmount) || 0,
      }));
    const rows = sheetsClient.toSheetRows('budgets', records);
    await sheetsClient.replaceSheet('budgets', rows);
    await this.syncAll({ forceRefresh: false });
  }

  async saveWalletsTable(walletNames) {
    const cleaned = walletNames.map((w) => String(w || '').trim()).filter(Boolean);
    const records = cleaned.map((w) => ({ ชื่อกระเป๋า: w }));
    await sheetsClient.replaceSheet('wallets', sheetsClient.toSheetRows('wallets', records));
    await this.syncAll({ forceRefresh: true });
  }

  async saveCategoriesTable(catRecords) {
    const cleaned = catRecords
      .filter((c) => String(c['ประเภท'] || '').trim() && String(c['หมวดหมู่หลัก'] || '').trim())
      .map((c) => ({
        ประเภท: String(c['ประเภท']).trim(),
        หมวดหมู่หลัก: String(c['หมวดหมู่หลัก']).trim(),
        หมวดหมู่ย่อย: String(c['หมวดหมู่ย่อย'] || '').trim(),
      }));
    await sheetsClient.replaceSheet('categories', sheetsClient.toSheetRows('categories', cleaned));
    await this.syncAll({ forceRefresh: true });
  }

  async saveQuickAddsTable(qaList) {
    const cleaned = qaList
      .filter((q) => String(q.label || '').trim())
      .map((q) => ({
        ชื่อปุ่ม: String(q.label).trim(),
        ประเภท: String(q.type || 'รายจ่าย').trim(),
        หมวดหมู่: String(q.category || '').trim(),
        จำนวนเงิน: Number(q.amount) || 0,
      }));
    await sheetsClient.replaceSheet('quickAdds', sheetsClient.toSheetRows('quickAdds', cleaned));
    await this.syncAll({ forceRefresh: true });
  }

  async saveRawMainData(txRows) {
    const rows = [
      [...SHEET_HEADERS.main],
      ...txRows
        .filter((r) => String(r.date || '').trim() !== '')
        .map((r) => [
          String(r.date).trim(),
          String(r.type || '').trim(),
          String(r.category || '').trim(),
          Number(r.amount) || 0,
          String(r.note || '').trim(),
          String(r.wallet || this.state.wallets[0]).trim(),
          String(r.billRaw || '').trim(),
        ]),
    ];
    await sheetsClient.replaceSheet('main', rows);
    await this.syncAll({ forceRefresh: true });
  }
}

export const store = new AppStore();
