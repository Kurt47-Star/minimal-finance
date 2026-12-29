import { describe, expect, it } from 'vitest';
import {
  DASHBOARD_CHART_CATALOG,
  DEFAULT_WALLETS,
  analyzeSpendingTrendsAndRecommendations,
  calculateEmiSchedule,
  calculateSavingsMetrics,
  classifySavingsTxKind,
  computeCategoryDeltaVsPrevCycle,
  computeCycleComparison,
  computeDailyCashflowSeries,
  computeDashboardMetrics,
  computeDayOfWeekPattern,
  computeGoalsSummary,
  computeSpendingInsights,
  computeWalletBalances,
  encodeReceivableDescWithGoal,
  evaluateBudgets,
  filterTransactionsByCycle,
  findMatchingAdvanceRow,
  formatBudgetTarget,
  isSavingsWallet,
  normalizeTransactions,
  parseBudgetTarget,
  parseReceivableGoal,
} from '../js/services/financeEngine.js';
import {
  buildBillMeta,
  buildGroupedHistory,
  parseBillMeta,
  prorateDiscount,
} from '../js/services/billCodec.js';
import {
  getQuickNoteSuggestionsWithStats,
  getSmartNoteSuggestions,
  getSortedCategories,
} from '../js/services/smartHelpers.js';
import { parseCleanDateTime, round2 } from '../js/services/formatters.js';

describe('Date & Buddhist Era normalization', () => {
  it('converts Buddhist Era years (>2400) to Common Era accurately', () => {
    const dt = parseCleanDateTime('2569-12-11 14:30:00');
    expect(dt).not.toBeNull();
    expect(dt.getFullYear()).toBe(2026);
    expect(dt.getMonth()).toBe(11);
    expect(dt.getDate()).toBe(11);
  });

  it('parses DD/MM/YYYY Thai format with BE year', () => {
    const dt = parseCleanDateTime('25/06/2569 09:15:00');
    expect(dt).not.toBeNull();
    expect(dt.getFullYear()).toBe(2026);
    expect(dt.getMonth()).toBe(5);
    expect(dt.getDate()).toBe(25);
  });
});

describe('Multi-Item Prorated Discount & Bill Metadata Codec', () => {
  it('distributes discount proportionally with exact satang sum matching netTotal', () => {
    const res = prorateDiscount([100, 100, 100], 10);
    expect(res.subtotal).toBe(300);
    expect(res.discount).toBe(10);
    expect(res.netTotal).toBe(290);
    expect(round2(res.netItems.reduce((a, b) => a + b, 0))).toBe(290);
    // 100 - 3.33 = 96.67, 96.67, last item absorbs rounding -> 96.66
    expect(res.netItems).toEqual([96.67, 96.67, 96.66]);
  });

  it('encodes and decodes bill metadata losslessly', () => {
    const raw = buildBillMeta('B20261211-01', 180, 300, 30, 270, '7-Eleven | Branch=1');
    const parsed = parseBillMeta(raw);
    expect(parsed.billId).toBe('B20261211-01');
    expect(parsed.orig).toBe(180);
    expect(parsed.sub).toBe(300);
    expect(parsed.disc).toBe(30);
    expect(parsed.net).toBe(270);
    expect(parsed.shop).toBe('7-Eleven   Branch 1');
  });

  it('groups multi-item bill rows into a single bill card with sub-items', () => {
    const meta1 = buildBillMeta('B1', 180, 300, 30, 270, '7-Eleven');
    const meta2 = buildBillMeta('B1', 120, 300, 30, 270, '7-Eleven');
    const txs = normalizeTransactions([
      ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
      ['2026-12-06 19:20:00', 'รายจ่าย', 'อาหาร: ซูเปอร์', 162, 'ไข่ไก่', '🏦 กรุงไทย', meta1],
      ['2026-12-06 19:20:00', 'รายจ่าย', 'ของใช้: สบู่', 108, 'โฟมล้างหน้า', '🏦 กรุงไทย', meta2],
      ['2026-12-07 08:00:00', 'รายจ่าย', 'อาหาร: กาแฟ', 65, 'ลาเต้', '🏦 กรุงไทย', ''],
    ]);
    const grouped = buildGroupedHistory(txs);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].isBill).toBe(false);
    expect(grouped[1].isBill).toBe(true);
    expect(grouped[1].netTotal).toBe(270);
    expect(grouped[1].discount).toBe(30);
    expect(grouped[1].items).toHaveLength(2);
  });
});

describe('Wallet Balances, Savings Pool, and Cross-Wallet Transfers', () => {
  it('syncs ออมสิน with net savings pool and handles transfers & calibrations accurately', () => {
    const txs = normalizeTransactions([
      ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
      ['2026-12-01 09:00:00', 'รายรับ', 'เงินเดือน', 20000, '', '🏦 กรุงไทย', ''],
      ['2026-12-02 10:00:00', 'โอนย้ายกระเป๋า', 'โอนย้ายระหว่างกระเป๋า: เข้า 📱 TrueMoney Wallet', 3000, '', '🏦 กรุงไทย', ''],
      ['2026-12-03 10:00:00', 'เงินออม', 'บริหารเงินออม: ฝากเงินเพิ่ม [Emergency Fund]', 5000, '', '🏦 กรุงไทย', ''],
      ['2026-12-04 12:00:00', 'รายจ่าย', 'อาหาร/เครื่องดื่ม: กาแฟ', 100, '', '📱 TrueMoney Wallet', ''],
      ['2026-12-05 15:00:00', 'กู้เงินออม', 'บริหารเงินออม: กู้เงินออม [Emergency Fund]', 2000, '', '🏦 กรุงไทย', ''],
      ['2026-12-06 15:00:00', 'คืนเงินกู้ออม', 'บริหารเงินออม: คืนเงินกู้ออม [Emergency Fund]', 500, '', '🏦 กรุงไทย', ''],
    ]);

    const sav = calculateSavingsMetrics(txs);
    expect(sav.deposits).toBe(5000);
    expect(sav.loans).toBe(2000);
    expect(sav.repayments).toBe(500);
    expect(sav.netFlow).toBe(3500);
    expect(sav.outstandingLoan).toBe(1500);

    const { balances, netWealth } = computeWalletBalances(txs, DEFAULT_WALLETS);
    // กรุงไทย: +20000 - 3000 (transfer) - 5000 (save) + 2000 (loan) - 500 (repay) = 13500
    expect(balances['🏦 กรุงไทย']).toBe(13500);
    // TrueMoney: +3000 (transfer) - 100 (expense) = 2900
    expect(balances['📱 TrueMoney Wallet']).toBe(2900);
    // ออมสิน: net savings flow = 3500
    expect(balances['🌸 ออมสิน']).toBe(3500);
    expect(netWealth).toBe(19900);
  });

  it('tracks receivables (เงินทดจ่าย / รับคืนเงินทดจ่าย) across ออมสิน, เงินสด, and cross-wallet repayments', () => {
    const wallets = [...DEFAULT_WALLETS, '💵 เงินสด'];
    const txs = normalizeTransactions([
      ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
      ['2026-12-01 09:00:00', 'รายรับ', 'เงินเดือน', 10000, '', '🏦 กรุงไทย', ''],
      ['2026-12-02 10:00:00', 'เงินออม', 'บริหารเงินออม: ฝากเงินเพิ่ม [เงินฉุกเฉิน]', 4000, '', '🏦 กรุงไทย', ''],
      // Lend 1000 from ออมสิน (borrowed from Goal)
      ['2026-12-03 11:00:00', '🤝 เงินทดจ่าย', 'ลูกหนี้: นนท์ [ยืม Goal: เงินฉุกเฉิน]', 1000, 'หารบิล: ตั๋วเครื่องบิน (ยืมจาก Goal: เงินฉุกเฉิน)', '🌸 ออมสิน', ''],
      // Lend 500 from กรุงไทย, repaid into เงินสด
      ['2026-12-04 12:00:00', '🤝 เงินทดจ่าย', 'ลูกหนี้: มิ้นท์', 500, 'หารบิล: ค่าข้าว', '🏦 กรุงไทย', ''],
      ['2026-12-05 13:00:00', '🤝 รับคืนเงินทดจ่าย', 'ลูกหนี้: มิ้นท์', 500, 'ได้รับคืนเงินทดจ่าย: ค่าข้าว', '💵 เงินสด', ''],
      // Repay 1000 back into ออมสิน
      ['2026-12-06 14:00:00', '🤝 รับคืนเงินทดจ่าย', 'ลูกหนี้: นนท์ [คืน Goal: เงินฉุกเฉิน]', 1000, 'ได้รับคืนเงินทดจ่าย: ตั๋วเครื่องบิน (คืนเข้า Goal: เงินฉุกเฉิน)', '🌸 ออมสิน', ''],
    ]);

    // Ensure เงินทดจ่าย with ออมสิน/Goal note never pollutes savings deposits
    const sav = calculateSavingsMetrics(txs);
    expect(sav.deposits).toBe(4000);
    expect(sav.netFlow).toBe(4000);

    const { balances, netWealth } = computeWalletBalances(txs, wallets);
    expect(balances['🏦 กรุงไทย']).toBe(5500); // 10000 - 4000 - 500
    expect(balances['💵 เงินสด']).toBe(500); // +500 repayment
    expect(balances['🌸 ออมสิน']).toBe(4000); // 4000 - 1000 + 1000
    expect(netWealth).toBe(10000);
  });

  it('encodes and parses Receivable Goal tags cleanly', () => {
    expect(isSavingsWallet('🌸 ออมสิน')).toBe(true);
    expect(isSavingsWallet('💵 เงินสด')).toBe(false);

    const encoded = encodeReceivableDescWithGoal('ค่าตั๋วเครื่องบิน', 'เงินฉุกเฉิน');
    expect(encoded).toBe('ค่าตั๋วเครื่องบิน [Goal: เงินฉุกเฉิน]');

    const parsed = parseReceivableGoal(encoded);
    expect(parsed).toEqual({ cleanDesc: 'ค่าตั๋วเครื่องบิน', goalName: 'เงินฉุกเฉิน' });

    // Re-encoding replaces existing tag instead of duplicating
    expect(encodeReceivableDescWithGoal(encoded, 'ท่องเที่ยว')).toBe('ค่าตั๋วเครื่องบิน [Goal: ท่องเที่ยว]');
    expect(parseReceivableGoal('ค่าหมูกระทะ')).toEqual({ cleanDesc: 'ค่าหมูกระทะ', goalName: '' });
  });

  it('breaks down savings withdrawals (ถอนใช้เลย) vs loans (กู้ต้องคืน) per cycle in computeCycleComparison', () => {
    const txs = normalizeTransactions([
      ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
      ['2026-10-02 10:00:00', 'เงินออม', 'บริหารเงินออม: ฝากเงินเพิ่ม [Emergency Fund]', 1000, 'ออมต้นเดือน', '🏦 กรุงไทย', ''],
      ['2026-10-10 12:00:00', 'ถอนเงินออม', 'บริหารเงินออม: เบิกออกมาใช้ [ท่องเที่ยว]', 2000, 'ถอนไปเที่ยว', '🏦 กรุงไทย', ''],
      ['2026-10-15 15:00:00', 'กู้เงินออม', 'บริหารเงินออม: กู้เงินออม [Emergency Fund]', 1500, 'ยืมจ่ายค่าซ่อมรถ', '🏦 กรุงไทย', ''],
      ['2026-10-25 18:00:00', 'คืนเงินกู้ออม', 'บริหารเงินออม: คืนเงินกู้ออม [Emergency Fund]', 500, 'คืนงวดแรก', '🏦 กรุงไทย', ''],
    ]);
    const cycles = [
      { id: 'c1', name: 'October 2026', start: '2026-10-01 00:00:00', end: '2026-10-31 23:59:59', status: 'CLOSED' },
    ];

    const comp = computeCycleComparison(txs, cycles);
    expect(comp).toHaveLength(1);
    expect(comp[0].savingsDeposits).toBe(1000);
    expect(comp[0].savingsWithdrawals).toBe(2000);
    expect(comp[0].savingsLoans).toBe(1500);
    expect(comp[0].savingsRepayments).toBe(500);
    expect(comp[0].savingsLoanNet).toBe(1000);
    expect(comp[0].savings).toBe(-2000); // 1000 + 500 - 2000 - 1500
    expect(comp[0].savingsTransactions).toHaveLength(4);
    expect(comp[0].savingsTransactions.map((t) => t.savingsKind)).toEqual([
      'deposit',
      'withdraw',
      'loan',
      'repay',
    ]);
    expect(classifySavingsTxKind({ type: 'รายจ่าย', category: 'อาหาร', note: '' })).toBeNull();
  });

  it('returns incomeRows with mainCat and subCat from computeDashboardMetrics', () => {
    const txs = normalizeTransactions([
      ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
      ['2026-12-01 09:00:00', 'รายรับ', 'เงินเดือน: เงินเดือนประจำ', 25000, 'เงินเดือน', '🏦 กรุงไทย', ''],
      ['2026-12-10 14:00:00', 'รายรับ', 'รายได้เสริม: ฟรีแลนซ์', 3500, 'ออกแบบเว็บ', '🏦 กรุงไทย', ''],
      ['2026-12-11 10:00:00', '🤝 รับคืนเงินทดจ่าย', 'ลูกหนี้: นนท์', 500, 'คืนค่าข้าว', '🏦 กรุงไทย', ''],
    ]);

    const m = computeDashboardMetrics(txs);
    expect(m.income).toBe(28500);
    expect(m.incomeRows).toHaveLength(2);
    expect(m.incomeRows[0].mainCat).toBe('เงินเดือน');
    expect(m.incomeRows[0].subCat).toBe('เงินเดือนประจำ');
    expect(m.incomeRows[1].mainCat).toBe('รายได้เสริม');
    expect(m.incomeRows[1].subCat).toBe('ฟรีแลนซ์');
  });

  it('evaluates Smart Budgets with multiple comma-separated sub-categories accurately', () => {
    const target = formatBudgetTarget('อาหาร/เครื่องดื่ม', ['ข้าวเช้า', 'ข้าวเที่ยง', 'ข้าวเย็น']);
    expect(target).toBe('อาหาร/เครื่องดื่ม: ข้าวเช้า, ข้าวเที่ยง, ข้าวเย็น');
    expect(parseBudgetTarget(target)).toEqual({
      main: 'อาหาร/เครื่องดื่ม',
      subs: ['ข้าวเช้า', 'ข้าวเที่ยง', 'ข้าวเย็น'],
    });
    expect(parseBudgetTarget('อาหาร/เครื่องดื่ม')).toEqual({
      main: 'อาหาร/เครื่องดื่ม',
      subs: [],
    });

    const expRows = normalizeTransactions([
      ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
      ['2026-12-01 08:00:00', 'รายจ่าย', 'อาหาร/เครื่องดื่ม: ข้าวเช้า', 50, '', '🏦 กรุงไทย', ''],
      ['2026-12-01 12:00:00', 'รายจ่าย', 'อาหาร/เครื่องดื่ม: ข้าวเที่ยง', 80, '', '🏦 กรุงไทย', ''],
      ['2026-12-01 15:00:00', 'รายจ่าย', 'อาหาร/เครื่องดื่ม: กาแฟ/ชา', 65, '', '🏦 กรุงไทย', ''],
      ['2026-12-01 19:00:00', 'รายจ่าย', 'อาหาร/เครื่องดื่ม: ข้าวเย็น', 120, '', '🏦 กรุงไทย', ''],
    ]);

    const evaluated = evaluateBudgets(expRows, [
      { targetCategory: target, budgetAmount: 300 },
      { targetCategory: 'อาหาร/เครื่องดื่ม', budgetAmount: 500 },
    ]);

    // Multi-sub budget counts only ข้าวเช้า + ข้าวเที่ยง + ข้าวเย็น = 250 (excludes กาแฟ/ชา 65)
    expect(evaluated[0].spent).toBe(250);
    expect(evaluated[0].remaining).toBe(50);
    expect(evaluated[0].status).toBe('warn'); // 83.33%
    // Whole main budget counts all 4 items = 315
    expect(evaluated[1].spent).toBe(315);
    expect(evaluated[1].status).toBe('ok');
  });
});

describe('EMI Schedule (0% and Positive Interest)', () => {
  it('calculates 0% interest loan with zero total interest', () => {
    const res = calculateEmiSchedule(6000, 0, 6);
    expect(res.emi).toBe(1000);
    expect(res.totalInterest).toBe(0);
    expect(res.schedule).toHaveLength(6);
    expect(res.schedule[5].remainingBalance).toBe(0);
  });

  it('calculates positive annual interest amortization reducing balance to 0', () => {
    const res = calculateEmiSchedule(12000, 12, 12);
    expect(res.emi).toBeCloseTo(1066.19, 1);
    expect(res.totalInterest).toBeGreaterThan(700);
    expect(res.schedule[11].remainingBalance).toBe(0);
  });
});

describe('Receivables Waive Matching, Budgets, Cycles, Goals & Smart Helpers', () => {
  it('finds matching advance row by timestamp+amount or debtor+amount', () => {
    const rows = [
      ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
      ['2026-12-07 20:10:00', '🤝 เงินทดจ่าย', 'ลูกหนี้: นนท์', 450, 'หารบิล: หมูกระทะ', '🏦 กรุงไทย', ''],
    ];
    expect(findMatchingAdvanceRow(rows, '2026-12-07 20:10:00', 'นนท์', 450)).toBe(2);
    expect(findMatchingAdvanceRow(rows, 'wrong-date', 'นนท์', 450)).toBe(2);
    expect(findMatchingAdvanceRow(rows, 'wrong-date', 'คนอื่น', 450)).toBeNull();
  });

  it('evaluates budgets and cycle filtering properly', () => {
    const txs = normalizeTransactions([
      ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
      ['2026-11-10 10:00:00', 'รายจ่าย', 'อาหาร: ข้าว', 500, 'ข้าว', '🏦 กรุงไทย', ''],
      ['2026-12-05 10:00:00', 'รายจ่าย', 'อาหาร: ข้าว', 4200, 'ข้าวธันวา', '🏦 กรุงไทย', ''],
    ]);
    const { cycleTransactions } = filterTransactionsByCycle(txs, {
      id: 'c2',
      start: '2026-12-01 00:00:00',
      end: '',
    });
    expect(cycleTransactions).toHaveLength(1);
    const metrics = computeDashboardMetrics(cycleTransactions);
    const evaluated = evaluateBudgets(metrics.expenseRows, [
      { targetCategory: 'อาหาร', budgetAmount: 4000 },
    ]);
    expect(evaluated[0].spent).toBe(4200);
    expect(evaluated[0].status).toBe('over');
  });

  it('ranks smart notes 3-tier and sorts categories by frequency & recency', () => {
    const txs = normalizeTransactions([
      ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
      ['2026-12-01 08:00:00', 'รายจ่าย', 'อาหาร: กาแฟ', 60, 'ลาเต้', '🏦 กรุงไทย', ''],
      ['2026-12-02 08:00:00', 'รายจ่าย', 'อาหาร: กาแฟ', 60, 'ลาเต้', '🏦 กรุงไทย', ''],
      ['2026-12-03 08:00:00', 'รายจ่าย', 'อาหาร: กาแฟ', 55, 'อเมริกาโน่', '🏦 กรุงไทย', ''],
      ['2026-12-09 08:00:00', 'รายจ่าย', 'เดินทาง: น้ำมัน', 500, 'ปตท.', '🏦 กรุงไทย', ''],
    ]);

    expect(getSortedCategories(txs, ['เดินทาง', 'อาหาร'], 'frequent')).toEqual(['อาหาร', 'เดินทาง']);
    expect(getSortedCategories(txs, ['เดินทาง', 'อาหาร'], 'recent')).toEqual(['เดินทาง', 'อาหาร']);
    const notes = getSmartNoteSuggestions(txs, 'อาหาร', 'กาแฟ', 5);
    expect(notes[0]).toBe('ลาเต้');
    expect(notes[1]).toBe('อเมริกาโน่');
  });

  it('computes goals unallocated pool and priority sorting', () => {
    const summary = computeGoalsSummary(
      [
        { icon: '🗾', name: 'Trip', target: 10000, saved: 3000, priority: '⭐ ปานกลาง (Medium)' },
        { icon: '🛡️', name: 'Emergency', target: 50000, saved: 10000, priority: '🚀 ด่วนที่สุด (Critical)' },
      ],
      18000
    );
    expect(summary.sortedGoals[0].name).toBe('Emergency');
    expect(summary.totalAllocated).toBe(13000);
    expect(summary.unallocated).toBe(5000);
  });
});

describe('Daily 4-Pillar Cashflow, Day-of-Week Pattern & Spending Insights', () => {
  it('builds chronological daily buckets across income, expense, savings, and investment', () => {
    const txs = normalizeTransactions([
      ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
      ['2026-12-01 09:00:00', 'รายรับ', 'เงินเดือน', 30000, 'เงินเดือน', '🏦 กรุงไทย', ''],
      ['2026-12-01 10:00:00', 'เงินออม', 'บริหารเงินออม: ฝากเงินเพิ่ม', 6000, 'ออม', '🏦 กรุงไทย', ''],
      ['2026-12-02 10:00:00', 'เงินลงทุน', 'การลงทุน: ETF', 3000, 'DCA', '🏦 กรุงไทย', ''],
      ['2026-12-02 12:00:00', 'รายจ่าย', 'อาหาร: กาแฟ', 65, 'ลาเต้', '📱 TrueMoney Wallet', ''],
      ['2026-12-05 18:00:00', 'รายจ่าย', 'อาหาร: กาแฟ', 65, 'ลาเต้', '📱 TrueMoney Wallet', ''],
      ['2026-12-05 19:00:00', 'รายจ่าย', 'อาหาร: มื้อหลัก', 400, 'ชาบู', '🏦 กรุงไทย', ''],
    ]);

    const daily = computeDailyCashflowSeries(txs);
    expect(daily).toHaveLength(3);
    expect(daily[0]).toMatchObject({ date: '2026-12-01', income: 30000, savings: 6000, expense: 0, cumulativeExpense: 0 });
    expect(daily[1]).toMatchObject({ date: '2026-12-02', investment: 3000, expense: 65, cumulativeExpense: 65 });
    expect(daily[2]).toMatchObject({ date: '2026-12-05', expense: 465, cumulativeExpense: 530 });

    const metrics = computeDashboardMetrics(txs);
    const dow = computeDayOfWeekPattern(metrics.expenseRows);
    // 2026-12-05 is Saturday -> index 5 ('ส.')
    expect(dow.peakDay.label).toBe('ส.');
    expect(dow.weekendTotal).toBe(465);
    expect(dow.weekdayTotal).toBe(65);

    const insights = computeSpendingInsights(txs, metrics);
    expect(insights.savingsRate).toBe(20);
    expect(insights.investmentRate).toBe(10);
    expect(insights.wealthRate).toBe(30);
    expect(insights.topExpenses[0].amount).toBe(400);
    expect(insights.topHabits[0]).toMatchObject({ label: 'ลาเต้', count: 2, total: 130 });
    expect(insights.noSpendDays).toBe(3); // 5-day span (Dec 1..5), spent on 2 days
  });
});

describe('Curated 10-Chart Catalog, Cycle-over-Cycle Delta & Smart Trend Advisor', () => {
  it('exposes exactly 10 curated chart modules with 5 essential defaults', () => {
    expect(DASHBOARD_CHART_CATALOG).toHaveLength(10);
    expect(DASHBOARD_CHART_CATALOG.filter((c) => c.essential)).toHaveLength(5);
    expect(DASHBOARD_CHART_CATALOG.map((c) => c.num)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('computes category delta against previous cycle and recommends matching charts with commentary', () => {
    const cycles = [
      { id: 'c-nov', name: 'November 2026', start: '2026-11-01 00:00:00', end: '2026-11-30 23:59:59', status: 'CLOSED' },
      { id: 'c-dec', name: 'December 2026', start: '2026-12-01 00:00:00', end: '', status: 'ACTIVE' },
    ];
    const txs = normalizeTransactions([
      ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
      ['2026-11-01 09:00:00', 'รายรับ', 'เงินเดือน', 30000, '', '🏦 กรุงไทย', ''],
      ['2026-11-10 12:00:00', 'รายจ่าย', 'อาหาร: มื้อหลัก', 400, 'ข้าว', '🏦 กรุงไทย', ''],
      ['2026-12-01 09:00:00', 'รายรับ', 'เงินเดือน', 30000, '', '🏦 กรุงไทย', ''],
      ['2026-12-02 08:30:00', 'รายจ่าย', 'อาหาร: กาแฟ', 65, 'ลาเต้เย็น', '📱 TrueMoney Wallet', ''],
      ['2026-12-03 08:30:00', 'รายจ่าย', 'อาหาร: กาแฟ', 65, 'ลาเต้เย็น', '📱 TrueMoney Wallet', ''],
      ['2026-12-04 08:30:00', 'รายจ่าย', 'อาหาร: กาแฟ', 65, 'ลาเต้เย็น', '📱 TrueMoney Wallet', ''],
      ['2026-12-05 19:00:00', 'รายจ่าย', 'อาหาร: มื้อหลัก', 900, 'ชาบูวันเสาร์', '🏦 กรุงไทย', ''],
    ]);

    const selectedCycle = cycles[1];
    const { cycleTransactions } = filterTransactionsByCycle(txs, selectedCycle);
    const metrics = computeDashboardMetrics(cycleTransactions);
    const insights = computeSpendingInsights(cycleTransactions, metrics);
    const dowPattern = computeDayOfWeekPattern(metrics.expenseRows);
    const dailyCashflow = computeDailyCashflowSeries(cycleTransactions);
    const budgetCards = evaluateBudgets(metrics.expenseRows, [
      { targetCategory: 'อาหาร', budgetAmount: 1000 },
    ]);
    const categoryDelta = computeCategoryDeltaVsPrevCycle(txs, cycles, selectedCycle);

    expect(categoryDelta.hasPrevCycle).toBe(true);
    expect(categoryDelta.prevCycleName).toBe('November 2026');
    const foodDelta = categoryDelta.categories.find((c) => c.mainCat === 'อาหาร');
    expect(foodDelta).toMatchObject({ previous: 400, current: 1095, delta: 695 });

    const advisor = analyzeSpendingTrendsAndRecommendations({
      selectedCycle,
      metrics,
      insights,
      dowPattern,
      budgetCards,
      categoryDelta,
      dailyCashflow,
    });

    expect(advisor.stageKey).toBe('early');
    expect(advisor.recommendedChartIds).toContain('budget_tracker');
    expect(advisor.recommendedChartIds).toContain('mom_category');
    expect(advisor.recommendedChartIds).toContain('dow_pattern');
    expect(advisor.recommendedChartIds).toContain('habits_and_spikes');
    expect(advisor.recommendedChartIds).toContain('daily_cashflow');
    expect(advisor.chartComments.budget_tracker.tone).toBe('danger');
  });

  it('ranks Quick Notes by frequency and merges newly learned custom notes immediately', () => {
    const txs = normalizeTransactions([
      ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
      ['2026-12-01 08:00:00', 'รายจ่าย', 'อาหาร: กาแฟ', 65, 'ลาเต้เย็น', '📱 TrueMoney Wallet', ''],
      ['2026-12-02 08:00:00', 'รายจ่าย', 'อาหาร: กาแฟ', 65, 'ลาเต้เย็น', '📱 TrueMoney Wallet', ''],
      ['2026-12-03 08:00:00', 'รายจ่าย', 'อาหาร: กาแฟ', 55, 'อเมริกาโน่', '📱 TrueMoney Wallet', ''],
    ]);
    const learnedNotes = [
      { mainCat: 'อาหาร', subCat: 'กาแฟ', note: 'มัทฉะลาเต้โอ๊ตมิลค์', count: 1, lastUsedMs: Date.now() },
    ];

    const ranked = getQuickNoteSuggestionsWithStats(txs, 'อาหาร', 'กาแฟ', {
      learnedNotes,
      limit: 5,
    });
    expect(ranked[0]).toMatchObject({ note: 'ลาเต้เย็น', count: 2, tier: 1 });
    expect(ranked.some((r) => r.note === 'มัทฉะลาเต้โอ๊ตมิลค์' && r.isCustomLearned)).toBe(true);
  });
});



