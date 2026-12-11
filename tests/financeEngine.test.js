import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WALLETS,
  calculateEmiSchedule,
  calculateSavingsMetrics,
  computeDashboardMetrics,
  computeGoalsSummary,
  computeWalletBalances,
  evaluateBudgets,
  filterTransactionsByCycle,
  findMatchingAdvanceRow,
  normalizeTransactions,
} from '../js/services/financeEngine.js';
import {
  buildBillMeta,
  buildGroupedHistory,
  parseBillMeta,
  prorateDiscount,
} from '../js/services/billCodec.js';
import { getSmartNoteSuggestions, getSortedCategories } from '../js/services/smartHelpers.js';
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
