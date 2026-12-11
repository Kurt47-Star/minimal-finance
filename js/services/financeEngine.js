/**
 * Finance Engine — Pure Accounting, Wallet Balance, Savings Pool,
 * Cycle Filtering, Budgets, Receivables Matching, and Multi-Loan EMI Math.
 *
 * Strictly preserves exact compatibility with app.py business rules and Thai sheet schemas.
 */

import { formatTimestamp, parseCleanDateTime, round2 } from './formatters.js';
import { parseBillMeta } from './billCodec.js';

export const DEFAULT_WALLETS = ['🏦 กรุงไทย', '📱 TrueMoney Wallet', '🌸 ออมสิน'];

export const PRIORITY_LEVELS = [
  '🚀 ด่วนที่สุด (Critical)',
  '🔥 สูง (High)',
  '⭐ ปานกลาง (Medium)',
  '🟢 ต่ำ (Low)',
  '🧊 เผื่อไว้ (Optional)',
];

export const LOAN_HEADERS = [
  'เงินต้น',
  'อัตราดอกเบี้ยปี',
  'ระยะเวลาเดือน',
  'งวดที่จ่ายแล้ว',
  'เดือนปีที่จ่ายล่าสุด',
  'ชื่อสัญญา',
  'แหล่งเงิน (Goal)',
  'กระเป๋าที่รับเงิน',
  'สถานะ',
];

export const GENERAL_SAVINGS_SLOT = '📦 คลังออมทั่วไป';

/**
 * Normalize raw 2D sheet rows from Sheet 1 into structured transaction objects.
 * Row 1 is the header row; sheetRowIndex is 1-based for direct Google Sheets cell updates.
 */
export function normalizeTransactions(rawRows, defaultWallet = DEFAULT_WALLETS[0]) {
  if (!Array.isArray(rawRows) || rawRows.length === 0) return [];

  const result = [];
  for (let i = 0; i < rawRows.length; i += 1) {
    const row = rawRows[i];
    if (!Array.isArray(row)) continue;
    const rawDate = String(row[0] ?? '').trim();
    if (!rawDate || rawDate === 'วันที่') continue;

    const dt = parseCleanDateTime(rawDate);
    const formattedDate = dt ? formatTimestamp(dt) : rawDate;
    const dateOnly = formattedDate.slice(0, 10);
    const type = String(row[1] ?? '').trim();
    const category = String(row[2] ?? '').trim();
    const amount = Number.isFinite(Number(row[3])) ? Number(row[3]) : 0;
    const note = String(row[4] ?? '').trim();
    const wallet = String(row[5] ?? '').trim() || defaultWallet;
    const billRaw = String(row[6] ?? '').trim();

    const colonIdx = category.indexOf(':');
    const mainCat = colonIdx >= 0 ? category.slice(0, colonIdx).trim() || 'ทั่วไป' : category || 'ทั่วไป';
    const subCat = colonIdx >= 0 ? category.slice(colonIdx + 1).trim() || 'ทั่วไป' : 'ทั่วไป';

    const meta = parseBillMeta(billRaw);

    result.push({
      rowIndex: i + 1, // 1-based sheet row index
      date: formattedDate,
      dateOnly,
      dateObj: dt,
      timestampMs: dt ? dt.getTime() : 0,
      type,
      category,
      mainCat,
      subCat,
      amount,
      note,
      wallet,
      billRaw,
      billId: meta.billId,
      origPrice: meta.orig,
      billSubtotal: meta.sub,
      billDiscount: meta.disc,
      billShop: meta.shop,
    });
  }

  return result;
}

/**
 * Normalize Categories records into a nested dictionary keyed by transaction type.
 */
export function buildCategoryDict(catRecords) {
  const dict = {
    '📥 รายรับ': {},
    '💸 รายจ่าย': {},
    '🐷 เงินออม': {},
    '📈 เงินลงทุน': {},
  };

  for (const row of catRecords || []) {
    const p = String(row['ประเภท'] ?? '').trim();
    const m = String(row['หมวดหมู่หลัก'] ?? '').trim();
    const y = String(row['หมวดหมู่ย่อย'] ?? '').trim();
    if (!p || !m) continue;
    if (!dict[p]) dict[p] = {};
    if (!dict[p][m]) dict[p][m] = [];
    if (y && !dict[p][m].includes(y)) {
      dict[p][m].push(y);
    }
  }
  return dict;
}

/**
 * Normalize Loans raw 2D values into structured loan contract objects.
 */
export function normalizeLoans(rawRows, defaultWallet = DEFAULT_WALLETS[0]) {
  if (!Array.isArray(rawRows) || rawRows.length <= 1) return [];

  const parsed = [];
  for (let i = 1; i < rawRows.length; i += 1) {
    const row = rawRows[i];
    if (!Array.isArray(row) || !row.some((cell) => String(cell ?? '').trim() !== '')) {
      continue;
    }
    const principal = Number(row[0]);
    if (!Number.isFinite(principal) || principal <= 0) continue;

    const annualRate = Number.isFinite(Number(row[1])) ? Number(row[1]) : 0;
    const months = Math.max(1, Math.floor(Number(row[2]) || 12));
    const paidMonths = Math.max(0, Math.floor(Number(row[3]) || 0));
    const lastPaid = String(row[4] ?? '').trim();
    const title = String(row[5] ?? '').trim() || `สัญญา #${parsed.length + 1}`;
    const sourceGoal = String(row[6] ?? '').trim() || GENERAL_SAVINGS_SLOT;
    const recvWallet = String(row[7] ?? '').trim() || defaultWallet;
    let status = String(row[8] ?? '').trim();
    if (!status) {
      status = paidMonths >= months ? '✅ ปิดสัญญาแล้ว' : '🟢 กำลังผ่อน';
    }

    parsed.push({
      sheetRow: i + 1,
      principal,
      annualRate,
      months,
      paidMonths,
      lastPaid,
      title,
      sourceGoal,
      recvWallet,
      status,
    });
  }
  return parsed;
}

/**
 * Calculate savings pool metrics (matches app.py `calculate_savings_metrics` exactly).
 */
export function calculateSavingsMetrics(transactions) {
  if (!Array.isArray(transactions) || transactions.length === 0) {
    return {
      deposits: 0,
      withdrawals: 0,
      loans: 0,
      repayments: 0,
      netFlow: 0,
      outstandingLoan: 0,
    };
  }

  let deposits = 0;
  let withdrawals = 0;
  let loans = 0;
  let repayments = 0;

  const depTypeRe = /ออม|save|saving/i;
  const depCatRe = /ฝากออม|ออมเงิน|เงินออม|เก็บออม|aomsin|ออมสิน/i;
  const depNoteRe = /ออมสิน|aomsin|เงินออม/i;
  const depExcludeRe = /ถอน|กู้|คืน|รายจ่าย|โอนย้าย|transfer|ปรับยอด/i;

  const withdrawRe = /ถอน.*ออม|ออม.*ถอน/i;
  const loanRe = /กู้.*ออม|ออม.*กู้/i;
  const repayRe = /คืน.*กู้|กู้.*คืน/i;

  for (const tx of transactions) {
    const t = String(tx.type || '');
    const c = String(tx.category || '');
    const n = String(tx.note || '');
    const amt = Number(tx.amount) || 0;

    if ((depTypeRe.test(t) || depCatRe.test(c) || depNoteRe.test(n)) && !depExcludeRe.test(t)) {
      deposits += amt;
    }
    if (withdrawRe.test(t)) {
      withdrawals += amt;
    }
    if (loanRe.test(t) && !/คืน/i.test(t)) {
      loans += amt;
    }
    if (repayRe.test(t)) {
      repayments += amt;
    }
  }

  const netFlow = round2(deposits + repayments - withdrawals - loans);
  const outstandingLoan = round2(loans - repayments);

  return {
    deposits: round2(deposits),
    withdrawals: round2(withdrawals),
    loans: round2(loans),
    repayments: round2(repayments),
    netFlow,
    outstandingLoan,
  };
}

export function isTransferType(rowType) {
  const t = String(rowType || '').trim().toLowerCase();
  return t.includes('โอนย้าย') || t.includes('transfer');
}

export function isWalletInflowType(rowType) {
  const v = String(rowType || '').trim();
  return (
    v.includes('รายรับ') ||
    v.includes('ถอนเงินออม') ||
    v.includes('กู้เงินออม') ||
    v.includes('รับคืนเงินทดจ่าย') ||
    v.includes('ปรับยอดเพิ่ม')
  );
}

export function isWalletOutflowType(rowType) {
  const v = String(rowType || '').trim();
  return (
    v.includes('รายจ่าย') ||
    v.includes('เงินลงทุน') ||
    (v.includes('เงินออม') && !v.includes('ถอน') && !v.includes('กู้')) ||
    v.includes('คืนเงินกู้ออม') ||
    (v.includes('เงินทดจ่าย') && !v.includes('รับคืน')) ||
    v.includes('ปรับยอดลด')
  );
}

/**
 * Compute live balances across all configured wallets and total Net Wealth.
 * Matches app.py `compute_wallet_balances` including `ออมสิน` sync and transfer matching.
 */
export function computeWalletBalances(transactions, walletList) {
  const wallets = Array.isArray(walletList) && walletList.length > 0 ? walletList : DEFAULT_WALLETS;
  const { netFlow: savTarget } = calculateSavingsMetrics(transactions);
  const balances = {};

  for (const w of wallets) {
    balances[w] = 0;
  }

  for (const w of wallets) {
    const wRows = (transactions || []).filter((tx) => tx.wallet === w);
    if (w.includes('ออมสิน')) {
      let adjIn = 0;
      let adjOut = 0;
      for (const tx of wRows) {
        if (String(tx.type).includes('ปรับยอดเพิ่ม')) adjIn += Number(tx.amount) || 0;
        if (String(tx.type).includes('ปรับยอดลด')) adjOut += Number(tx.amount) || 0;
      }
      balances[w] = round2(savTarget + adjIn - adjOut);
    } else {
      let wIn = 0;
      let wOut = 0;
      for (const tx of wRows) {
        const amt = Number(tx.amount) || 0;
        if (isWalletInflowType(tx.type)) wIn += amt;
        if (isWalletOutflowType(tx.type)) wOut += amt;
      }
      balances[w] = round2(wIn - wOut);
    }
  }

  // Apply cross-wallet transfers
  for (const tx of transactions || []) {
    if (!isTransferType(tx.type)) continue;
    const amt = Number(tx.amount) || 0;
    const catLower = String(tx.category || '').trim().toLowerCase();
    const recWallet = String(tx.wallet || '').trim();

    let toWallet = null;
    for (const w of wallets) {
      const wLower = w.toLowerCase();
      if (wLower.includes('truemoney') || wLower.includes('ทรู') || wLower.includes('true money')) {
        if (catLower.includes('truemoney') || catLower.includes('ทรู') || catLower.includes('true money')) {
          toWallet = w;
          break;
        }
      } else if (wLower.includes('กรุงไทย') || wLower.includes('krungthai')) {
        if (catLower.includes('กรุงไทย') || catLower.includes('krungthai')) {
          toWallet = w;
          break;
        }
      } else if (wLower.includes('ออมสิน') || wLower.includes('aomsin')) {
        if (catLower.includes('ออมสิน') || catLower.includes('aomsin')) {
          toWallet = w;
          break;
        }
      } else if (catLower.includes(wLower)) {
        toWallet = w;
        break;
      }
    }

    if (toWallet && Object.prototype.hasOwnProperty.call(balances, toWallet)) {
      balances[toWallet] = round2(balances[toWallet] + amt);
      let fromWallet = recWallet;
      if (fromWallet === toWallet) {
        const kt = wallets.find(
          (w) => w.includes('กรุงไทย') || w.toLowerCase().includes('krungthai')
        );
        if (kt) fromWallet = kt;
      }
      if (Object.prototype.hasOwnProperty.call(balances, fromWallet) && fromWallet !== toWallet) {
        balances[fromWallet] = round2(balances[fromWallet] - amt);
      }
    }
  }

  const netWealth = round2(Object.values(balances).reduce((sum, val) => sum + val, 0));
  return { balances, netWealth };
}

/**
 * Filter transactions by an accounting cycle (or All Time).
 */
export function filterTransactionsByCycle(transactions, cycle) {
  if (!cycle || cycle.id === 'ALL_TIME') {
    return {
      cycleTransactions: [...(transactions || [])],
      cumulativeTransactions: [...(transactions || [])],
    };
  }

  const startDt = parseCleanDateTime(cycle.start);
  const endDt = cycle.end ? parseCleanDateTime(cycle.end) : null;
  const startMs = startDt ? startDt.getTime() : -Infinity;
  const endMs = endDt ? endDt.getTime() : Infinity;

  const cycleTransactions = (transactions || []).filter((tx) => {
    const ms = tx.timestampMs || 0;
    return ms >= startMs && ms <= endMs;
  });

  const cumulativeTransactions = (transactions || []).filter((tx) => {
    const ms = tx.timestampMs || 0;
    return ms <= endMs;
  });

  return { cycleTransactions, cumulativeTransactions };
}

/**
 * Compute Dashboard cycle KPIs (Income, Expenses, Investments, Savings flow, Expense rows).
 */
export function computeDashboardMetrics(cycleTransactions) {
  const invTypeRe = /ลงทุน|invest/i;
  const invTextRe = /ลงทุน|invest|หุ้น|กองทุน|crypto|คริปโต|gold|ทอง/i;
  const invExclRe = /ถอน|คืน|ปรับยอด/i;

  const incRe = /รายรับ|income/i;
  const incExclRe = /รับคืน|คืน|ปรับยอด/i;

  const expRe = /รายจ่าย|expense/i;
  const expSavCatRe = /ฝากออม|ออมเงิน|เงินออม|เก็บออม|aomsin|ออมสิน/i;

  let income = 0;
  let expenses = 0;
  let investments = 0;
  const expenseRows = [];

  for (const tx of cycleTransactions || []) {
    const t = String(tx.type || '');
    const c = String(tx.category || '');
    const n = String(tx.note || '');
    const amt = Number(tx.amount) || 0;

    const isInv = (invTypeRe.test(t) || invTextRe.test(c) || invTextRe.test(n)) && !invExclRe.test(t);
    if (isInv) {
      investments += amt;
    }

    if (incRe.test(t) && !incExclRe.test(t)) {
      income += amt;
    }

    const isExp =
      expRe.test(t) && !isInv && !expSavCatRe.test(c) && !/ปรับยอด/i.test(t);
    if (isExp) {
      expenses += amt;
      expenseRows.push(tx);
    }
  }

  const savings = calculateSavingsMetrics(cycleTransactions);

  return {
    income: round2(income),
    expenses: round2(expenses),
    investments: round2(investments),
    savingsFlow: savings.netFlow,
    savingsDetail: savings,
    expenseRows,
  };
}

/**
 * Compute cycle-by-cycle Savings & Investments comparison across all cycles.
 */
export function computeCycleComparison(transactions, cycles) {
  const rows = [];
  for (const c of cycles || []) {
    const { cycleTransactions } = filterTransactionsByCycle(transactions, c);
    const metrics = computeDashboardMetrics(cycleTransactions);
    rows.push({
      name: c.name,
      status: c.status,
      income: metrics.income,
      expenses: metrics.expenses,
      savings: metrics.savingsFlow,
      investments: metrics.investments,
      netCashflow: round2(metrics.income - metrics.expenses),
    });
  }
  return rows;
}

/**
 * Clean transaction type into canonical group for Periodic Bar Analysis.
 */
export function cleanTypeName(typeStr) {
  const t = String(typeStr || '').trim();
  if (t.includes('รายรับ') && !t.includes('รับคืน')) return '📥 รายรับ';
  if (t.includes('รายจ่าย')) return '💸 รายจ่าย';
  if (t.includes('เงินลงทุน')) return '📈 เงินลงทุน';
  if (t.includes('ถอนเงินออม')) return '🔓 ถอนเงินออม';
  if (t.includes('กู้เงินออม')) return '🏦 กู้เงินออม';
  if (t.includes('คืนเงินกู้ออม')) return '♻️ คืนเงินกู้ออม';
  if (t.includes('เงินออม')) return '🐷 เงินออม';
  if (t.includes('โอนย้าย')) return '🔄 โอนย้ายกระเป๋า';
  return t || 'อื่นๆ';
}

/**
 * Compute Smart Budget Tracker progress for configured budgets.
 */
export function evaluateBudgets(expenseRows, budgets) {
  return (budgets || [])
    .filter((b) => String(b.targetCategory || '').trim() !== '')
    .map((b) => {
      const target = String(b.targetCategory).trim();
      const budgetAmt = Number(b.budgetAmount) || 0;
      let spent = 0;

      for (const tx of expenseRows || []) {
        if (target.includes(':')) {
          if (tx.category === target) spent += Number(tx.amount) || 0;
        } else {
          if (tx.mainCat === target || tx.category === target) spent += Number(tx.amount) || 0;
        }
      }

      spent = round2(spent);
      const remaining = round2(budgetAmt - spent);
      const pct = budgetAmt > 0 ? round2((spent / budgetAmt) * 100) : 100;
      let status = 'ok';
      if (pct >= 100) status = 'over';
      else if (pct >= 80) status = 'warn';

      return {
        targetCategory: target,
        budgetAmount: budgetAmt,
        spent,
        remaining,
        pct,
        status,
      };
    });
}

/**
 * Find matching '🤝 เงินทดจ่าย' row (1-based sheet row) when waiving a receivable
 * so it can be converted in-place to a real 'รายจ่าย' without double-charging the wallet.
 */
export function findMatchingAdvanceRow(rawMainRows, createdStr, debtorName, amountVal) {
  const targetAmt = Number(amountVal);
  const createdClean = String(createdStr || '').trim();
  const debtorClean = String(debtorName || '').trim();

  // Pass 1: exact timestamp + amount match
  for (let i = 0; i < (rawMainRows || []).length; i += 1) {
    const row = rawMainRows[i];
    if (!Array.isArray(row) || row.length < 4) continue;
    const rDate = String(row[0] ?? '').trim();
    const rType = String(row[1] ?? '').trim();
    const rAmt = Number(row[3]);
    if (!Number.isFinite(rAmt)) continue;
    if (rType.includes('เงินทดจ่าย') && !rType.includes('รับคืน')) {
      if (rDate === createdClean && Math.abs(rAmt - targetAmt) < 0.01) {
        return i + 1;
      }
    }
  }

  // Pass 2: debtor name in category + amount match
  for (let i = 0; i < (rawMainRows || []).length; i += 1) {
    const row = rawMainRows[i];
    if (!Array.isArray(row) || row.length < 4) continue;
    const rType = String(row[1] ?? '').trim();
    const rCat = String(row[2] ?? '').trim();
    const rAmt = Number(row[3]);
    if (!Number.isFinite(rAmt)) continue;
    if (rType.includes('เงินทดจ่าย') && !rType.includes('รับคืน')) {
      if (debtorClean && rCat.includes(debtorClean) && Math.abs(rAmt - targetAmt) < 0.01) {
        return i + 1;
      }
    }
  }

  return null;
}

/**
 * Calculate EMI amortization schedule (supports both 0% and positive annual interest rates).
 */
export function calculateEmiSchedule(principal, annualRate, months) {
  const P = Math.max(0, Number(principal) || 0);
  const n = Math.max(1, Math.floor(Number(months) || 1));
  const r = (Number(annualRate) || 0) / 100 / 12;

  let emi;
  if (r === 0) {
    emi = P / n;
  } else {
    const factor = Math.pow(1 + r, n);
    emi = (P * (r * factor)) / (factor - 1);
  }

  const schedule = [];
  let balance = P;
  let totalInterest = 0;

  for (let month = 1; month <= n; month += 1) {
    const interestPayment = balance * r;
    const principalPayment = emi - interestPayment;
    balance = Math.max(0, balance - principalPayment);
    totalInterest += interestPayment;

    schedule.push({
      month,
      emi: round2(emi),
      principalPayment: round2(principalPayment),
      interestPayment: round2(interestPayment),
      remainingBalance: round2(balance),
    });
  }

  return {
    emi: round2(emi),
    totalInterest: round2(totalInterest),
    totalPayment: round2(P + totalInterest),
    schedule,
  };
}

/**
 * Compute remaining principal for a loan based on paidMonths.
 */
export function getLoanRemainingPrincipal(loan) {
  const { schedule } = calculateEmiSchedule(loan.principal, loan.annualRate, loan.months);
  if (loan.paidMonths <= 0) return round2(loan.principal);
  if (loan.paidMonths >= loan.months) return 0;
  return schedule[loan.paidMonths - 1]?.remainingBalance ?? 0;
}

/**
 * Goal allocation helpers: calculate unallocated general pool and per-goal limits.
 */
export function computeGoalsSummary(goals, totalSavingsPool) {
  const priorityRank = new Map(PRIORITY_LEVELS.map((label, idx) => [label, idx]));
  const totalAllocated = round2(
    (goals || []).reduce((sum, g) => sum + (Number(g.saved) || 0), 0)
  );
  const unallocated = round2((Number(totalSavingsPool) || 0) - totalAllocated);

  const sorted = [...(goals || [])]
    .map((g) => {
      const target = Math.max(0, Number(g.target) || 0);
      const saved = Number(g.saved) || 0;
      const pct = target > 0 ? Math.min(100, round2((saved / target) * 100)) : 0;
      const remaining = round2(Math.max(0, target - saved));
      return {
        ...g,
        target,
        saved,
        pct,
        remaining,
        priorityScore: priorityRank.has(g.priority) ? priorityRank.get(g.priority) : 2,
      };
    })
    .sort((a, b) => a.priorityScore - b.priorityScore || b.pct - a.pct);

  return {
    sortedGoals: sorted,
    totalAllocated,
    unallocated,
  };
}

/**
 * Build dynamic goal slot options for deposit, withdraw, or loan source selection.
 */
export function getDynamicGoalSlots(goals, totalSavingsPool, isWithdraw = false) {
  const { sortedGoals, unallocated } = computeGoalsSummary(goals, totalSavingsPool);
  const slots = [];

  for (const g of sortedGoals) {
    if (isWithdraw) {
      if (g.saved > 0) {
        slots.push({
          name: g.name,
          label: `${g.name} (มีอยู่ ฿${g.saved.toLocaleString('en-US', { minimumFractionDigits: 2 })})`,
          limit: g.saved,
          isGeneral: false,
        });
      }
    } else {
      const cap = g.remaining;
      const suffix =
        cap > 0
          ? `ขาดอีก ฿${cap.toLocaleString('en-US', { minimumFractionDigits: 2 })}`
          : 'ครบเป้าแล้ว ✅';
      slots.push({
        name: g.name,
        label: `${g.name} (${suffix})`,
        limit: cap > 0 ? cap : Infinity,
        isGeneral: false,
      });
    }
  }

  slots.push({
    name: GENERAL_SAVINGS_SLOT,
    label: isWithdraw
      ? `${GENERAL_SAVINGS_SLOT} (คงเหลือ ฿${Math.max(0, unallocated).toLocaleString('en-US', { minimumFractionDigits: 2 })})`
      : `${GENERAL_SAVINGS_SLOT} (ไม่จำกัดวงเงิน)`,
    limit: isWithdraw ? Math.max(0, unallocated) : Infinity,
    isGeneral: true,
  });

  return slots;
}
