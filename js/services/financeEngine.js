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
  const depExcludeRe = /ถอน|กู้|คืน|รายจ่าย|โอนย้าย|transfer|ปรับยอด|เงินทดจ่าย/i;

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

export function isSavingsWallet(walletName) {
  return /ออมสิน|aomsin/i.test(String(walletName || ''));
}

export function encodeReceivableDescWithGoal(desc, goalName) {
  const { cleanDesc } = parseReceivableGoal(desc);
  const cleanGoal = String(goalName || '').trim();
  if (!cleanGoal) return cleanDesc;
  return `${cleanDesc} [Goal: ${cleanGoal}]`;
}

export function parseReceivableGoal(desc) {
  const raw = String(desc || '').trim();
  const match = raw.match(/\s*\[Goal:\s*([^\]]+)\]\s*$/i);
  if (!match) {
    return { cleanDesc: raw, goalName: '' };
  }
  return {
    cleanDesc: raw.slice(0, match.index).trim(),
    goalName: match[1].trim(),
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
 * Matches app.py `compute_wallet_balances` including `ออมสิน` sync, receivables on any wallet, and transfer matching.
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
    if (isSavingsWallet(w)) {
      let adjIn = 0;
      let adjOut = 0;
      for (const tx of wRows) {
        const t = String(tx.type || '');
        const amt = Number(tx.amount) || 0;
        if (t.includes('ปรับยอดเพิ่ม') || t.includes('รับคืนเงินทดจ่าย')) adjIn += amt;
        if (
          t.includes('ปรับยอดลด') ||
          t.includes('รายจ่าย') ||
          (t.includes('เงินทดจ่าย') && !t.includes('รับคืน'))
        ) {
          adjOut += amt;
        }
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
  const incomeRows = [];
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
      incomeRows.push(tx);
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
    incomeRows,
    expenseRows,
  };
}

export function classifySavingsTxKind(tx) {
  const t = String(tx?.type || '');
  const c = String(tx?.category || '');
  const n = String(tx?.note || '');
  if (/ถอน.*ออม|ออม.*ถอน/i.test(t)) return 'withdraw';
  if (/คืน.*กู้|กู้.*คืน/i.test(t)) return 'repay';
  if (/กู้.*ออม|ออม.*กู้/i.test(t)) return 'loan';
  const depTypeRe = /ออม|save|saving/i;
  const depCatRe = /ฝากออม|ออมเงิน|เงินออม|เก็บออม|aomsin|ออมสิน/i;
  const depNoteRe = /ออมสิน|aomsin|เงินออม/i;
  const depExcludeRe = /ถอน|กู้|คืน|รายจ่าย|โอนย้าย|transfer|ปรับยอด|เงินทดจ่าย/i;
  if ((depTypeRe.test(t) || depCatRe.test(c) || depNoteRe.test(n)) && !depExcludeRe.test(t)) {
    return 'deposit';
  }
  return null;
}

/**
 * Compute cycle-by-cycle Savings & Investments comparison across all cycles,
 * including breakdown of withdrawals (ถอนมาใช้เลย) vs loans (กู้ต้องคืน).
 */
export function computeCycleComparison(transactions, cycles) {
  const rows = [];
  for (const c of cycles || []) {
    const { cycleTransactions } = filterTransactionsByCycle(transactions, c);
    const metrics = computeDashboardMetrics(cycleTransactions);
    const sav = metrics.savingsDetail;
    const savingsTransactions = cycleTransactions
      .map((tx) => {
        const kind = classifySavingsTxKind(tx);
        return kind ? { ...tx, savingsKind: kind, cycleName: c.name } : null;
      })
      .filter(Boolean);

    rows.push({
      name: c.name,
      status: c.status,
      income: metrics.income,
      expenses: metrics.expenses,
      savings: metrics.savingsFlow,
      savingsDeposits: sav.deposits,
      savingsWithdrawals: sav.withdrawals,
      savingsLoans: sav.loans,
      savingsRepayments: sav.repayments,
      savingsLoanNet: sav.outstandingLoan,
      savingsTransactions,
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

export function parseBudgetTarget(targetCategory) {
  const raw = String(targetCategory || '').trim();
  if (!raw) return { main: '', subs: [] };
  const idx = raw.indexOf(':');
  if (idx < 0) return { main: raw, subs: [] };
  const main = raw.slice(0, idx).trim();
  const subPart = raw.slice(idx + 1).trim();
  if (!subPart || subPart.toUpperCase() === 'ALL') {
    return { main, subs: [] };
  }
  const subs = [...new Set(subPart.split(',').map((s) => s.trim()).filter(Boolean))];
  return { main, subs };
}

export function formatBudgetTarget(main, subs = []) {
  const cleanMain = String(main || '').trim();
  const cleanSubs = [...new Set((subs || []).map((s) => String(s || '').trim()).filter(Boolean))];
  if (!cleanMain) return '';
  if (cleanSubs.length === 0) return cleanMain;
  return `${cleanMain}: ${cleanSubs.join(', ')}`;
}

/**
 * Compute Smart Budget Tracker progress for configured budgets.
 * Supports whole main category ("อาหาร/เครื่องดื่ม"), single sub ("อาหาร/เครื่องดื่ม: กาแฟ/ชา"),
 * and multiple sub-categories ("อาหาร/เครื่องดื่ม: ข้าวเช้า, ข้าวเที่ยง, ข้าวเย็น").
 */
export function evaluateBudgets(expenseRows, budgets) {
  return (budgets || [])
    .filter((b) => String(b.targetCategory || '').trim() !== '')
    .map((b) => {
      const target = String(b.targetCategory).trim();
      const { main, subs } = parseBudgetTarget(target);
      const subSet = new Set(subs);
      const budgetAmt = Number(b.budgetAmount) || 0;
      let spent = 0;

      for (const tx of expenseRows || []) {
        if (subs.length > 0) {
          if (tx.mainCat === main && subSet.has(tx.subCat)) {
            spent += Number(tx.amount) || 0;
          }
        } else if (tx.mainCat === main || tx.category === main) {
          spent += Number(tx.amount) || 0;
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
        mainCategory: main,
        subCategories: subs,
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

/**
 * Classify a transaction into one of the 4 core cashflow pillars for daily analytics:
 *   'income' | 'expense' | 'savings' | 'investment' | null
 */
export function classifyCashflowPillar(tx) {
  const t = String(tx.type || '');
  const c = String(tx.category || '');
  const n = String(tx.note || '');

  if (/ปรับยอด|โอนย้าย|transfer|เงินทดจ่าย|รับคืน/i.test(t)) return null;

  const isInv =
    (/ลงทุน|invest/i.test(t) ||
      /ลงทุน|invest|หุ้น|กองทุน|crypto|คริปโต|gold|ทอง/i.test(c) ||
      /ลงทุน|invest|หุ้น|กองทุน|crypto|คริปโต|gold|ทอง/i.test(n)) &&
    !/ถอน|คืน/i.test(t);
  if (isInv) return 'investment';

  const isSavDeposit =
    (/ออม|save|saving/i.test(t) ||
      /ฝากออม|ออมเงิน|เงินออม|เก็บออม|aomsin|ออมสิน/i.test(c) ||
      /ออมสิน|aomsin|เงินออม/i.test(n)) &&
    !/ถอน|กู้|คืน|รายจ่าย/i.test(t);
  if (isSavDeposit || /คืน.*กู้|กู้.*คืน/i.test(t)) return 'savings';

  if (/รายรับ|income/i.test(t) && !/รับคืน|คืน/i.test(t)) return 'income';
  if (/รายจ่าย|expense/i.test(t)) return 'expense';
  return null;
}

/**
 * Build chronological daily cashflow series across Income, Expense, Savings, and Investment,
 * plus cumulative expense burn and cumulative net cashflow.
 */
export function computeDailyCashflowSeries(cycleTransactions) {
  const byDate = new Map();

  for (const tx of cycleTransactions || []) {
    const day = String(tx.dateOnly || tx.date || '').slice(0, 10);
    if (!day || day.length < 10) continue;
    const pillar = classifyCashflowPillar(tx);
    if (!pillar) continue;

    if (!byDate.has(day)) {
      byDate.set(day, {
        date: day,
        income: 0,
        expense: 0,
        savings: 0,
        investment: 0,
        txCount: 0,
      });
    }
    const bucket = byDate.get(day);
    bucket[pillar] = round2(bucket[pillar] + (Number(tx.amount) || 0));
    bucket.txCount += 1;
  }

  const dates = [...byDate.keys()].sort();
  let cumExpense = 0;
  let cumNet = 0;

  return dates.map((d) => {
    const b = byDate.get(d);
    const netDay = round2(b.income - b.expense - b.savings - b.investment);
    cumExpense = round2(cumExpense + b.expense);
    cumNet = round2(cumNet + (b.income - b.expense));
    return {
      ...b,
      netDay,
      cumulativeExpense: cumExpense,
      cumulativeNet: cumNet,
    };
  });
}

/**
 * Analyze spending by day of week (Monday..Sunday) and compare Weekday vs. Weekend averages.
 */
export function computeDayOfWeekPattern(expenseRows) {
  const labels = ['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.'];
  // Map JS getDay() (0=Sun..6=Sat) -> index (0=Mon..6=Sun)
  const buckets = labels.map((label) => ({
    label,
    total: 0,
    count: 0,
    uniqueDates: new Set(),
  }));

  for (const tx of expenseRows || []) {
    const dt = tx.dateObj || parseCleanDateTime(tx.date);
    if (!dt) continue;
    const jsDay = dt.getDay();
    const idx = jsDay === 0 ? 6 : jsDay - 1;
    const b = buckets[idx];
    b.total = round2(b.total + (Number(tx.amount) || 0));
    b.count += 1;
    b.uniqueDates.add(String(tx.dateOnly || tx.date).slice(0, 10));
  }

  let weekdaySum = 0;
  let weekdayDays = 0;
  let weekendSum = 0;
  let weekendDays = 0;

  const days = buckets.map((b, idx) => {
    const activeDays = b.uniqueDates.size;
    const avgPerActiveDay = activeDays > 0 ? round2(b.total / activeDays) : 0;
    if (idx < 5) {
      weekdaySum += b.total;
      weekdayDays += activeDays;
    } else {
      weekendSum += b.total;
      weekendDays += activeDays;
    }
    return {
      label: b.label,
      total: b.total,
      count: b.count,
      activeDays,
      avgPerActiveDay,
      isWeekend: idx >= 5,
    };
  });

  const weekdayAvg = weekdayDays > 0 ? round2(weekdaySum / weekdayDays) : 0;
  const weekendAvg = weekendDays > 0 ? round2(weekendSum / weekendDays) : 0;
  const peakDay = [...days].sort((a, b) => b.total - a.total)[0] || days[0];

  return {
    days,
    weekdayTotal: round2(weekdaySum),
    weekendTotal: round2(weekendSum),
    weekdayAvg,
    weekendAvg,
    peakDay,
  };
}

/**
 * Compute deep spending insights:
 *   - Financial Health Ratios (Savings Rate, Investment Rate, Expense Ratio)
 *   - Daily Burn Rate, End-of-Month Projection, and No-Spend Days
 *   - Top 5 Largest Expenses
 *   - Top 6 Most Frequent Spending Habits (small repeated leaks vs big purchases)
 *   - Daily Expense Heatmap points
 */
export function computeSpendingInsights(cycleTransactions, metrics) {
  const income = Number(metrics?.income) || 0;
  const expenses = Number(metrics?.expenses) || 0;
  const savings = Number(metrics?.savingsFlow) || 0;
  const investments = Number(metrics?.investments) || 0;
  const expenseRows = metrics?.expenseRows || [];

  const savingsRate = income > 0 ? round2((Math.max(0, savings) / income) * 100) : 0;
  const investmentRate = income > 0 ? round2((investments / income) * 100) : 0;
  const expenseRate = income > 0 ? round2((expenses / income) * 100) : 0;
  const wealthRate = round2(savingsRate + investmentRate);

  // Span days across all cycle transactions
  const allDates = (cycleTransactions || [])
    .map((tx) => tx.dateObj || parseCleanDateTime(tx.date))
    .filter(Boolean)
    .map((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime());

  let spanDays = 1;
  if (allDates.length > 0) {
    const minMs = Math.min(...allDates);
    const maxMs = Math.max(...allDates);
    spanDays = Math.max(1, Math.round((maxMs - minMs) / (24 * 3600 * 1000)) + 1);
  }

  // Daily expense map for heatmap & no-spend days
  const dailySpendMap = new Map();
  for (const tx of expenseRows) {
    const d = String(tx.dateOnly || tx.date || '').slice(0, 10);
    if (!d) continue;
    dailySpendMap.set(d, round2((dailySpendMap.get(d) || 0) + (Number(tx.amount) || 0)));
  }

  const spendDaysCount = dailySpendMap.size;
  const noSpendDays = Math.max(0, spanDays - spendDaysCount);
  const dailyBurnRate = round2(expenses / spanDays);
  const projectedMonthlySpend = round2(dailyBurnRate * 30);

  // Top 5 largest expenses
  const topExpenses = [...expenseRows]
    .sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0))
    .slice(0, 5)
    .map((tx) => ({
      date: String(tx.date || '').slice(0, 10),
      category: tx.category,
      mainCat: tx.mainCat,
      subCat: tx.subCat,
      note: tx.note || tx.subCat || tx.mainCat,
      amount: round2(tx.amount),
      wallet: tx.wallet,
    }));

  // Most frequent spending habits (grouped by note if present, else subCat)
  const habitMap = new Map();
  for (const tx of expenseRows) {
    const label = (tx.note || '').trim() || `${tx.mainCat}: ${tx.subCat}`;
    const prev = habitMap.get(label) || {
      label,
      category: tx.mainCat,
      count: 0,
      total: 0,
    };
    prev.count += 1;
    prev.total = round2(prev.total + (Number(tx.amount) || 0));
    habitMap.set(label, prev);
  }

  const topHabits = [...habitMap.values()]
    .map((h) => ({ ...h, avg: round2(h.total / h.count) }))
    .sort((a, b) => b.count - a.count || b.total - a.total)
    .slice(0, 6);

  const heatmapDays = [...dailySpendMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, amount]) => ({ date, amount }));
  const maxDailySpend = heatmapDays.reduce((m, d) => Math.max(m, d.amount), 0);

  return {
    savingsRate,
    investmentRate,
    expenseRate,
    wealthRate,
    spanDays,
    spendDaysCount,
    noSpendDays,
    dailyBurnRate,
    projectedMonthlySpend,
    topExpenses,
    topHabits,
    heatmapDays,
    maxDailySpend,
  };
}

/**
 * Curated Top 10 Highest-Value Dashboard Charts Catalog.
 */
export const DASHBOARD_CHART_CATALOG = [
  {
    id: 'daily_cashflow',
    num: 1,
    icon: '📊',
    shortLabel: '1. แท่งรายวัน 4 เสา',
    title: 'กราฟแท่งกระแสเงินสดรายวัน 4 เสา (รายรับ • รายจ่าย • ออม • ลงทุน)',
    purpose: 'ดูจังหวะเงินเข้า-ออกรายวัน และเช็กวินัยว่าเรา "ออม/ลงทุนทันทีที่เงินเข้า" หรือไม่',
    essential: true,
  },
  {
    id: 'cumulative_burn',
    num: 2,
    icon: '📉',
    shortLabel: '2. ความเร็วใช้เงินสะสม',
    title: 'กราฟเส้นความเร็วเผาเงินสะสม & กระแสเงินสดสุทธิ (Cumulative Burn)',
    purpose: 'ดูความชันของรายจ่ายสะสมเพื่อเตือนล่วงหน้าก่อนเงินช็อตปลายเดือน',
    essential: true,
  },
  {
    id: 'budget_tracker',
    num: 3,
    icon: '🛡️',
    shortLabel: '3. งบประมาณรายหมวด',
    title: 'แถบติดตามเพดานงบประมาณรายหมวด (Smart Budget Tracker)',
    purpose: 'ควบคุมหมวดที่ตั้งงบไว้ ไม่ให้บานปลายเกินเพดานต่อรอบบัญชี',
    essential: true,
  },
  {
    id: 'category_donut',
    num: 4,
    icon: '🍩',
    shortLabel: '4. สัดส่วนหมวดรายจ่าย',
    title: 'กราฟโดนัท & จัดอันดับสัดส่วนหมวดรายจ่าย (Category Share & Ranking)',
    purpose: 'ตอบคำถามว่าเงินส่วนใหญ่ในรอบนี้ไหลไปอยู่ที่หมวดหลักหรือหมวดย่อยไหน',
    essential: true,
  },
  {
    id: 'mom_category',
    num: 5,
    icon: '⚖️',
    shortLabel: '5. เทียบหมวดกับรอบก่อน',
    title: 'กราฟเทียบรายจ่ายรายหมวด รอบนี้ vs รอบก่อนหน้า (Cycle-over-Cycle Delta)',
    purpose: 'จับผิดหมวดที่ค่าใช้จ่ายพุ่งขึ้นผิดปกติหรือประหยัดลงเมื่อเทียบกับรอบก่อน',
    essential: false,
  },
  {
    id: 'dow_pattern',
    num: 6,
    icon: '🗓️',
    shortLabel: '6. พฤติกรรม จ.–อา.',
    title: 'กราฟพฤติกรรมการจ่ายตามวันในสัปดาห์ (Day-of-Week: จ.–อา.)',
    purpose: 'เปรียบเทียบนิสัยการใช้เงินวันทำงาน (จ.–ศ.) กับวันหยุดสุดสัปดาห์ (ส.–อา.)',
    essential: false,
  },
  {
    id: 'spending_heatmap',
    num: 7,
    icon: '🔥',
    shortLabel: '7. Heatmap รายวัน',
    title: 'แผนที่ความร้อนความเข้มข้นรายจ่ายรายวัน (Spending Intensity Heatmap)',
    purpose: 'สแกนทั้งรอบในภาพเดียวว่าวันจ่ายหนักกระจุกตัวช่วงต้นเดือน กลางเดือน หรือปลายเดือน',
    essential: false,
  },
  {
    id: 'habits_and_spikes',
    num: 8,
    icon: '🔁',
    shortLabel: '8. จุกจิกซ้ำบ่อย vs ก้อนใหญ่',
    title: 'เทียบรายจ่ายก้อนใหญ่ (Top 5 Spikes) vs รายจ่ายจุกจิกซ้ำบ่อย (Latte Factor)',
    purpose: 'แยกแยะว่าเงินรั่วไหลจาก "ของชิ้นใหญ่ไม่กี่ครั้ง" หรือ "ของชิ้นเล็กที่ซื้อซ้ำทุกวัน"',
    essential: true,
  },
  {
    id: 'cycle_wealth',
    num: 9,
    icon: '📈',
    shortLabel: '9. ออม & ลงทุนข้ามรอบ',
    title: 'กราฟเปรียบเทียบเงินออม & เงินลงทุนข้ามรอบบัญชี (Cycle Wealth Trend)',
    purpose: 'วัดความสม่ำเสมอของการสะสมความมั่งคั่งระยะยาวข้ามแต่ละเดือน',
    essential: false,
  },
  {
    id: 'deep_drilldown',
    num: 10,
    icon: '🗺️',
    shortLabel: '10. Treemap & กรองช่วงเวลา',
    title: 'แผนผัง Treemap เจาะลึกถึงบิล & กราฟแท่งกรองตามช่วงเวลา (Deep Explorer)',
    purpose: 'ซูมดูโครงสร้างตั้งแต่หมวดหลักลงไปถึงโน้ตบิล หรือกรองแนวโน้มรายสัปดาห์/เดือน/ปี',
    essential: false,
  },
];

/**
 * Compare main-category expenses of the selected cycle against the immediately preceding cycle.
 */
export function computeCategoryDeltaVsPrevCycle(transactions, cycles, selectedCycle) {
  if (!selectedCycle || selectedCycle.id === 'ALL_TIME' || !Array.isArray(cycles) || cycles.length < 2) {
    return {
      hasPrevCycle: false,
      prevCycleName: null,
      currentTotal: 0,
      prevTotal: 0,
      totalDelta: 0,
      totalDeltaPct: 0,
      categories: [],
    };
  }

  const idx = cycles.findIndex((c) => c.id === selectedCycle.id || c.name === selectedCycle.name);
  if (idx <= 0) {
    return {
      hasPrevCycle: false,
      prevCycleName: null,
      currentTotal: 0,
      prevTotal: 0,
      totalDelta: 0,
      totalDeltaPct: 0,
      categories: [],
    };
  }

  const prevCycle = cycles[idx - 1];
  const currFiltered = filterTransactionsByCycle(transactions, selectedCycle).cycleTransactions;
  const prevFiltered = filterTransactionsByCycle(transactions, prevCycle).cycleTransactions;

  const currMetrics = computeDashboardMetrics(currFiltered);
  const prevMetrics = computeDashboardMetrics(prevFiltered);

  const currMap = new Map();
  const prevMap = new Map();
  const allCats = new Set();

  for (const tx of currMetrics.expenseRows) {
    allCats.add(tx.mainCat);
    currMap.set(tx.mainCat, round2((currMap.get(tx.mainCat) || 0) + (Number(tx.amount) || 0)));
  }
  for (const tx of prevMetrics.expenseRows) {
    allCats.add(tx.mainCat);
    prevMap.set(tx.mainCat, round2((prevMap.get(tx.mainCat) || 0) + (Number(tx.amount) || 0)));
  }

  const categories = [...allCats]
    .map((mainCat) => {
      const current = currMap.get(mainCat) || 0;
      const previous = prevMap.get(mainCat) || 0;
      const delta = round2(current - previous);
      const deltaPct = previous > 0 ? round2((delta / previous) * 100) : current > 0 ? 100 : 0;
      return { mainCat, current, previous, delta, deltaPct };
    })
    .sort((a, b) => Math.max(b.current, b.previous) - Math.max(a.current, a.previous));

  const currentTotal = currMetrics.expenses;
  const prevTotal = prevMetrics.expenses;
  const totalDelta = round2(currentTotal - prevTotal);
  const totalDeltaPct = prevTotal > 0 ? round2((totalDelta / prevTotal) * 100) : 0;

  return {
    hasPrevCycle: true,
    prevCycleName: prevCycle.name,
    currentTotal,
    prevTotal,
    totalDelta,
    totalDeltaPct,
    categories,
  };
}

/**
 * Smart Spending Trend Advisor:
 * Analyzes live spending patterns + timing in the cycle and returns:
 * - Executive Thai commentary for the current moment
 * - Prioritized chart recommendations explaining WHICH chart to look at and WHY
 * - Per-chart inline commentary banners (`chartComments`)
 */
export function analyzeSpendingTrendsAndRecommendations({
  selectedCycle,
  metrics,
  insights,
  dowPattern,
  budgetCards = [],
  categoryDelta = null,
  dailyCashflow = [],
}) {
  const income = Number(metrics?.income) || 0;
  const expenses = Number(metrics?.expenses) || 0;
  const expenseRows = metrics?.expenseRows || [];
  const spanDays = Number(insights?.spanDays) || 1;

  // 1. Determine time-of-cycle context
  let stageKey = 'mid';
  let timingBadge = `🕒 ข้อมูลช่วง ${spanDays} วันในรอบนี้`;
  let timingAdvice =
    'ช่วงกลางรอบเหมาะกับการเช็กความเร็วการใช้เงิน (กราฟ #2) และงบรายหมวด (#3) เพื่อปรับจังหวะก่อนถึงปลายเดือน';

  if (!selectedCycle || selectedCycle.id === 'ALL_TIME') {
    stageKey = 'all_time';
    timingBadge = `🌟 มุมมองภาพรวมสะสมทั้งหมด (${spanDays} วัน)`;
    timingAdvice =
      'เมื่อดูภาพรวมระยะยาว แนะนำให้โฟกัสแนวโน้มการออม/ลงทุนข้ามรอบ (กราฟ #9), สัดส่วนหมวดใหญ่ (#4) และการกรองรายเดือน (#10)';
  } else if (selectedCycle.status === 'CLOSED') {
    stageKey = 'closed';
    timingBadge = `📅 สรุปรอบบัญชีที่ปิดแล้ว (${selectedCycle.name})`;
    timingAdvice =
      'รอบที่จบแล้วเหมาะกับการทบทวนว่าหมวดไหนบานกว่ารอบก่อน (#5) และเงินหายไปกับก้อนใหญ่หรือรายจ่ายซ้ำบ่อย (#8)';
  } else if (spanDays <= 10) {
    stageKey = 'early';
    timingBadge = `🌱 ช่วงต้นรอบบัญชี (ผ่านมา ${spanDays} วัน)`;
    timingAdvice =
      'ช่วงต้นรอบควรเช็ก 2 เรื่องหลัก: แบ่งออม/ลงทุนทันทีที่เงินเข้าหรือยัง (กราฟ #1) และออกตัวใช้เงินแรงเกินไปไหม (กราฟ #2)';
  } else if (spanDays >= 21) {
    stageKey = 'late';
    timingBadge = `🏁 ช่วงโค้งสุดท้ายของรอบ (${spanDays} วัน)`;
    timingAdvice =
      'ช่วงปลายรอบควรเฝ้าระวังหมวดที่ใกล้ทะลุงบ (กราฟ #3) และอุดรูรั่วรายจ่ายจุกจิกซ้ำบ่อย (กราฟ #8)';
  }

  const recommendations = [];
  const chartComments = {};
  const recommendedSet = new Set();

  const fmtBaht = (n) =>
    `฿${Math.round(Number(n) || 0).toLocaleString('en-US')}`;

  // Rule A: Budget Overrun / Warning (#3 Budget Tracker)
  const overBudgets = budgetCards.filter((b) => b.status === 'over');
  const warnBudgets = budgetCards.filter((b) => b.status === 'warn');
  if (overBudgets.length > 0) {
    const worst = [...overBudgets].sort((a, b) => b.pct - a.pct)[0];
    const msg = `หมวด "${worst.targetCategory}" ใช้ไปแล้ว ${worst.pct.toFixed(0)}% ของงบ (เกินงบ ${fmtBaht(Math.abs(worst.remaining))})${overBudgets.length > 1 ? ` และมีอีก ${overBudgets.length - 1} หมวดที่เกินงบ` : ''}`;
    recommendations.push({
      severity: 'danger',
      priority: 100,
      icon: '🚨',
      title: `งบประมาณทะลุเพดาน ${overBudgets.length} หมวด`,
      detail: `${msg} — เปิดดูแถบงบประมาณและสัดส่วนหมวดเพื่อชะลอหมวดนี้ทันที`,
      primaryChartId: 'budget_tracker',
      chartIds: ['budget_tracker', 'category_donut'],
    });
    chartComments.budget_tracker = {
      tone: 'danger',
      badge: '🚨 ต้องระวังด่วน',
      text: `${msg} แนะนำงดรายจ่ายไม่จำเป็นในหมวดนี้จนกว่าจะตัดรอบใหม่`,
    };
    recommendedSet.add('budget_tracker');
    recommendedSet.add('category_donut');
  } else if (warnBudgets.length > 0) {
    const topWarn = [...warnBudgets].sort((a, b) => b.pct - a.pct)[0];
    const msg = `หมวด "${topWarn.targetCategory}" ใช้ไป ${topWarn.pct.toFixed(0)}% แล้ว (เหลือโควตาอีกเพียง ${fmtBaht(topWarn.remaining)})`;
    recommendations.push({
      severity: 'warning',
      priority: 88,
      icon: '⚠️',
      title: `มีหมวดใช้จ่ายใกล้เต็มเพดานงบ (${topWarn.pct.toFixed(0)}%)`,
      detail: `${msg} — ควรเช็กกราฟ #3 เพื่อคุมยอดที่เหลือในรอบนี้`,
      primaryChartId: 'budget_tracker',
      chartIds: ['budget_tracker'],
    });
    chartComments.budget_tracker = {
      tone: 'warning',
      badge: '⚠️ ใกล้เต็มงบ',
      text: msg,
    };
    recommendedSet.add('budget_tracker');
  } else if (budgetCards.length > 0) {
    chartComments.budget_tracker = {
      tone: 'good',
      badge: '✅ คุมงบได้ดี',
      text: `ทุกหมวดที่ตั้งงบไว้ (${budgetCards.length} หมวด) ยังอยู่ในเกณฑ์ปลอดภัยต่ำกว่า 80%`,
    };
  }

  // Rule B: Burn Velocity & Peak Day Spike (#2 Cumulative Burn & #7 Heatmap)
  if (expenses > 0) {
    const projRatio = income > 0 ? (insights.projectedMonthlySpend / income) * 100 : 0;
    const peakHeat = [...(insights.heatmapDays || [])].sort((a, b) => b.amount - a.amount)[0];
    const spikeRatio =
      insights.dailyBurnRate > 0 && peakHeat ? peakHeat.amount / insights.dailyBurnRate : 0;

    if (income > 0 && projRatio >= 80) {
      const msg = `อัตราเผาเงินเฉลี่ย ${fmtBaht(insights.dailyBurnRate)}/วัน หากใช้ความเร็วนี้ครบ 30 วันจะแตะ ${fmtBaht(insights.projectedMonthlySpend)} (${projRatio.toFixed(0)}% ของรายรับ)`;
      recommendations.push({
        severity: projRatio >= 100 ? 'danger' : 'warning',
        priority: 95,
        icon: '🔥',
        title: 'ความเร็วการใช้เงินสูงเสี่ยงชนเพดานรายรับ',
        detail: `${msg} — ดูความชันกราฟ #2 เพื่อหาจุดที่เส้นพุ่งชันผิดปกติ`,
        primaryChartId: 'cumulative_burn',
        chartIds: ['cumulative_burn', 'spending_heatmap'],
      });
      chartComments.cumulative_burn = {
        tone: projRatio >= 100 ? 'danger' : 'warning',
        badge: '🔥 เผาเงินเร็ว',
        text: msg,
      };
      recommendedSet.add('cumulative_burn');
      recommendedSet.add('spending_heatmap');
    } else {
      chartComments.cumulative_burn = {
        tone: 'good',
        badge: '🛡️ ความเร็วปลอดภัย',
        text: `อัตราใช้จ่ายเฉลี่ย ${fmtBaht(insights.dailyBurnRate)}/วัน (คาดครบ 30 วัน ≈ ${fmtBaht(insights.projectedMonthlySpend)}) กระแสเงินสดสุทธิยังเป็นบวกดีมาก`,
      };
    }

    if (peakHeat && spikeRatio >= 2.1) {
      const heatMsg = `วันที่ ${peakHeat.date} มียอดจ่ายพุ่งถึง ${fmtBaht(peakHeat.amount)} (สูงกว่าค่าเฉลี่ยรายวัน ${spikeRatio.toFixed(1)} เท่า) และมีวันไม่ใช้เงินเลย ${insights.noSpendDays} วัน`;
      recommendations.push({
        severity: 'info',
        priority: 72,
        icon: '🔥',
        title: `พบวันจ่ายหนักโดดเด่น (${peakHeat.date.slice(5)}: ${fmtBaht(peakHeat.amount)})`,
        detail: `${heatMsg} — ดู Heatmap (#7) เพื่อเช็กว่ารายจ่ายกระจุกช่วงไหนของรอบ`,
        primaryChartId: 'spending_heatmap',
        chartIds: ['spending_heatmap', 'cumulative_burn'],
      });
      chartComments.spending_heatmap = {
        tone: 'warning',
        badge: `พีคสุด ${peakHeat.date.slice(5)}`,
        text: heatMsg,
      };
      recommendedSet.add('spending_heatmap');
    }
  }

  // Rule C: Cycle-over-Cycle Category Surge (#5 MoM Category Delta)
  if (categoryDelta?.hasPrevCycle && categoryDelta.categories.length > 0) {
    const biggestJump = [...categoryDelta.categories]
      .filter((c) => c.delta > 150)
      .sort((a, b) => b.delta - a.delta)[0];
    const biggestDrop = [...categoryDelta.categories]
      .filter((c) => c.delta < -150)
      .sort((a, b) => a.delta - b.delta)[0];

    if (biggestJump && (biggestJump.previous === 0 || biggestJump.deltaPct >= 15)) {
      const jumpText =
        biggestJump.previous > 0
          ? `เพิ่มขึ้น +${fmtBaht(biggestJump.delta)} (+${biggestJump.deltaPct.toFixed(0)}%) จากรอบ ${categoryDelta.prevCycleName}`
          : `เกิดรายจ่ายใหม่ ${fmtBaht(biggestJump.current)} (รอบ ${categoryDelta.prevCycleName} ไม่มีหมวดนี้)`;
      recommendations.push({
        severity: 'warning',
        priority: 84,
        icon: '⚖️',
        title: `หมวด "${biggestJump.mainCat}" สูงกว่ารอบก่อนชัดเจน`,
        detail: `${jumpText} — ดูกราฟ #5 เพื่อเทียบหมวดต่อหมวดกับรอบที่แล้ว`,
        primaryChartId: 'mom_category',
        chartIds: ['mom_category'],
      });
      chartComments.mom_category = {
        tone: 'warning',
        badge: '📈 รายจ่ายขยับขึ้น',
        text: `หมวด "${biggestJump.mainCat}" ${jumpText}`,
      };
      recommendedSet.add('mom_category');
    } else if (biggestDrop) {
      chartComments.mom_category = {
        tone: 'good',
        badge: '👏 ประหยัดลงจากรอบก่อน',
        text: `หมวด "${biggestDrop.mainCat}" ลดลง ${fmtBaht(Math.abs(biggestDrop.delta))} (${biggestDrop.deltaPct.toFixed(0)}%) เทียบกับรอบ ${categoryDelta.prevCycleName}`,
      };
    }
  }

  // Rule D: Weekend vs Weekday Lifestyle Pattern (#6 Day-of-Week)
  if (dowPattern && expenses > 0) {
    const wknd = dowPattern.weekendAvg || 0;
    const wkdy = dowPattern.weekdayAvg || 0;
    if (wknd > 0 && wkdy > 0 && wknd >= wkdy * 1.35) {
      const ratio = (wknd / wkdy).toFixed(1);
      const msg = `วันเสาร์-อาทิตย์ใช้เงินเฉลี่ย ${fmtBaht(wknd)}/วัน สูงกว่าวันธรรมดา (${fmtBaht(wkdy)}/วัน) ถึง ${ratio} เท่า โดยพีคสุดคือวัน${dowPattern.peakDay.label}`;
      recommendations.push({
        severity: 'info',
        priority: 78,
        icon: '🗓️',
        title: `แนวโน้ม "สายเปย์วันหยุด" (สูงกว่าวันทำงาน ${ratio} เท่า)`,
        detail: `${msg} — เปิดดูกราฟ #6 เพื่อวางงบวันหยุดสุดสัปดาห์ให้รัดกุมขึ้น`,
        primaryChartId: 'dow_pattern',
        chartIds: ['dow_pattern'],
      });
      chartComments.dow_pattern = {
        tone: 'warning',
        badge: `สุดสัปดาห์ x${ratio}`,
        text: msg,
      };
      recommendedSet.add('dow_pattern');
    } else if (wkdy > 0 && (wknd === 0 || wkdy >= wknd * 1.3)) {
      const msg = `รายจ่ายหนักไปที่วันทำงาน จ.–ศ. (เฉลี่ย ${fmtBaht(wkdy)}/วัน พีคสุดวัน${dowPattern.peakDay.label}) มักเกิดจากค่าเดินทาง อาหาร หรือของใช้ระหว่างสัปดาห์`;
      chartComments.dow_pattern = {
        tone: 'info',
        badge: `หนักวัน${dowPattern.peakDay.label}`,
        text: msg,
      };
    }
  }

  // Rule E: Frequent Small Habits (Latte Factor) vs Big-Ticket Spikes (#8 Habits & Spikes)
  const topHabit = insights?.topHabits?.[0];
  const topSpike = insights?.topExpenses?.[0];
  if (expenses > 0 && (topHabit || topSpike)) {
    const habitRepeated = topHabit && topHabit.count >= 3;
    const spikeShare = topSpike ? round2((topSpike.amount / expenses) * 100) : 0;

    if (habitRepeated) {
      const habitShare = round2((topHabit.total / expenses) * 100);
      const msg = `"${topHabit.label}" เกิดซ้ำ ${topHabit.count} ครั้ง (เฉลี่ย ${fmtBaht(topHabit.avg)}/ครั้ง) รวมเป็น ${fmtBaht(topHabit.total)} (${habitShare}% ของรายจ่ายทั้งรอบ)`;
      recommendations.push({
        severity: 'info',
        priority: 80,
        icon: '☕',
        title: `พบรายจ่ายจุกจิกซ้ำบ่อย "${topHabit.label}" (${topHabit.count} ครั้ง)`,
        detail: `${msg} — ดูตารางเทียบ #8 เพื่อเช็กว่ารูรั่วเล็กๆ รวมกันแซงของชิ้นใหญ่หรือยัง`,
        primaryChartId: 'habits_and_spikes',
        chartIds: ['habits_and_spikes'],
      });
      chartComments.habits_and_spikes = {
        tone: 'info',
        badge: `ซ้ำสูงสุด ${topHabit.count} ครั้ง`,
        text: `${msg}${topSpike ? ` ส่วนรายการเดี่ยวก้อนใหญ่สุดคือ "${topSpike.note}" (${fmtBaht(topSpike.amount)})` : ''}`,
      };
      recommendedSet.add('habits_and_spikes');
    } else if (topSpike && spikeShare >= 30) {
      const msg = `รายการเดียว "${topSpike.note}" (${fmtBaht(topSpike.amount)}) คิดเป็นถึง ${spikeShare}% ของรายจ่ายทั้งรอบ แสดงว่ารายจ่ายรอบนี้หนักเพราะของชิ้นใหญ่ ไม่ใช่รายจ่ายจุกจิก`;
      recommendations.push({
        severity: 'info',
        priority: 76,
        icon: '💎',
        title: `รายจ่ายกระจุกที่รายการใหญ่ "${topSpike.note}" (${spikeShare}%)`,
        detail: `${msg} — ดู #8 และแผนผัง Treemap (#10) เพื่อเจาะรายละเอียดบิล`,
        primaryChartId: 'habits_and_spikes',
        chartIds: ['habits_and_spikes', 'deep_drilldown'],
      });
      chartComments.habits_and_spikes = {
        tone: 'warning',
        badge: `ก้อนใหญ่ ${spikeShare}%`,
        text: msg,
      };
      recommendedSet.add('habits_and_spikes');
      recommendedSet.add('deep_drilldown');
    }
  }

  // Rule F: Dominant Category Concentration (#4 Category Donut & #10 Deep Drilldown)
  if (expenseRows.length > 0 && expenses > 0) {
    const catTotals = new Map();
    for (const tx of expenseRows) {
      catTotals.set(tx.mainCat, round2((catTotals.get(tx.mainCat) || 0) + tx.amount));
    }
    const [topCatName, topCatVal] = [...catTotals.entries()].sort((a, b) => b[1] - a[1])[0] || [];
    if (topCatName) {
      const share = round2((topCatVal / expenses) * 100);
      chartComments.category_donut = {
        tone: share >= 50 ? 'warning' : 'info',
        badge: `อันดับ 1: ${share}%`,
        text: `หมวด "${topCatName}" กินสัดส่วนสูงสุด ${fmtBaht(topCatVal)} (${share}% ของรายจ่ายทั้งหมด) ลองสลับปุ่ม "หมวดหมู่ย่อย" เพื่อดูไส้ใน`,
      };
      if (share >= 45) {
        recommendedSet.add('category_donut');
        chartComments.deep_drilldown = {
          tone: 'info',
          badge: `ซูมหมวด ${topCatName}`,
          text: `เนื่องจากหมวด "${topCatName}" มีสัดส่วนสูงถึง ${share}% ลองใช้ตัวกรอง Treemap ด้านล่างเลือกเฉพาะหมวดนี้เพื่อดูว่าบิลไหนหนักสุด`,
        };
        if (share >= 55) recommendedSet.add('deep_drilldown');
      }
    }
  }

  // Rule G: Wealth Building Rate & Pay-Yourself-First Check (#1 Daily Cashflow & #9 Cycle Wealth)
  if (income > 0) {
    const firstIncomeDay = dailyCashflow.find((d) => d.income > 0);
    const savedEarly = dailyCashflow
      .slice(0, 3)
      .some((d) => d.savings > 0 || d.investment > 0);

    if (insights.wealthRate < 20) {
      const gap = round2(income * 0.2 - (Math.max(0, metrics.savingsFlow) + metrics.investments));
      const msg = `ตอนนี้อัตราออม+ลงทุนอยู่ที่ ${insights.wealthRate.toFixed(1)}% ของรายรับ (ต่ำกว่าเกณฑ์แนะนำ 20% อยู่ประมาณ ${fmtBaht(Math.max(0, gap))})`;
      recommendations.push({
        severity: 'warning',
        priority: 86,
        icon: '🐷',
        title: `สัดส่วนออม+ลงทุนยังต่ำกว่าเป้า 20% (ปัจจุบัน ${insights.wealthRate.toFixed(1)}%)`,
        detail: `${msg} — เช็กกราฟ #1 และ #9 เพื่อจัดสรรเงินออม/ลงทุนเพิ่มก่อนใช้จ่าย`,
        primaryChartId: 'daily_cashflow',
        chartIds: ['daily_cashflow', 'cycle_wealth'],
      });
      chartComments.daily_cashflow = {
        tone: 'warning',
        badge: `ออม+ลงทุน ${insights.wealthRate.toFixed(1)}%`,
        text: `${msg} ทริก: กดซ่อนแท่ง "รายรับ" ใน Legend ด้านล่างเพื่อซูมดูรายจ่ายรายวันชัดขึ้น`,
      };
      chartComments.cycle_wealth = {
        tone: 'warning',
        badge: 'ต่ำกว่าเกณฑ์ 20%',
        text: `รอบนี้สะสมความมั่งคั่งได้ ${insights.wealthRate.toFixed(1)}% ลองเทียบกับรอบก่อนๆ ด้านล่างว่าลดลงเพราะรายจ่ายหมวดไหน`,
      };
      recommendedSet.add('daily_cashflow');
      recommendedSet.add('cycle_wealth');
    } else {
      const praise =
        firstIncomeDay && savedEarly
          ? `ยอดเยี่ยม! คุณแบ่งเงินออม/ลงทุนตั้งแต่วันแรกๆ ที่เงินเข้า ("ออมก่อนใช้") รวม ${insights.wealthRate.toFixed(1)}% ของรายรับ`
          : `สุขภาพการเงินแข็งแรง! สัดส่วนออม+ลงทุนรวม ${insights.wealthRate.toFixed(1)}% สูงกว่าเกณฑ์มาตรฐาน 20%`;
      recommendations.push({
        severity: 'good',
        priority: 65,
        icon: '💪',
        title: `วินัยดีมาก! ออม+ลงทุนแตะ ${insights.wealthRate.toFixed(1)}% ของรายรับ`,
        detail: `${praise} — ดูจังหวะเงินเข้า-ออกในกราฟ #1 และพัฒนาการข้ามรอบในกราฟ #9`,
        primaryChartId: 'daily_cashflow',
        chartIds: ['daily_cashflow', 'cycle_wealth'],
      });
      chartComments.daily_cashflow = {
        tone: 'good',
        badge: '✅ ออมก่อนใช้',
        text: `${praise} (ทริก: คลิกชื่อ "รายรับ" ที่แถบสีด้านล่างกราฟเพื่อซ่อนแท่งเงินเดือน จะเห็นสเกลรายจ่ายรายวันชัดเจนขึ้น)`,
      };
      chartComments.cycle_wealth = {
        tone: 'good',
        badge: `สะสม ${insights.wealthRate.toFixed(1)}%`,
        text: 'รักษามาตรฐานการออมและการลงทุนต่อเนื่องข้ามรอบได้ดีเยี่ยม',
      };
      recommendedSet.add('daily_cashflow');
    }
  }

  // Always ensure core baseline charts are included if fewer than 4 were triggered
  for (const fallbackId of ['daily_cashflow', 'cumulative_burn', 'category_donut', 'habits_and_spikes']) {
    if (recommendedSet.size >= 5) break;
    recommendedSet.add(fallbackId);
  }
  if (stageKey === 'all_time') {
    recommendedSet.add('cycle_wealth');
    recommendedSet.add('deep_drilldown');
  }

  recommendations.sort((a, b) => b.priority - a.priority);

  // Build overall headline
  let headline = 'ยังไม่มีข้อมูลธุรกรรมเพียงพอในรอบนี้ เริ่มบันทึกรายการเพื่อให้ระบบวิเคราะห์แนวโน้มอัตโนมัติ';
  if (expenses > 0 || income > 0) {
    if (overBudgets.length > 0) {
      headline = `ตรวจพบงบทะลุเพดาน ${overBudgets.length} หมวด แนะนำเปิดดูกราฟ #3 และ #4 เพื่อเบรกรายจ่ายหมวดหลักทันที`;
    } else if (income > 0 && insights.projectedMonthlySpend > income * 0.85) {
      headline = `ความเร็วการใช้เงินค่อนข้างแรง (${fmtBaht(insights.dailyBurnRate)}/วัน) แนะนำดูกราฟ #2 และ #7 เพื่อคุมจังหวะก่อนปลายรอบ`;
    } else if (insights.wealthRate >= 20) {
      headline = `ภาพรวมสุขภาพการเงินแข็งแรง (ออม+ลงทุน ${insights.wealthRate.toFixed(1)}%) แนะนำเช็กกราฟ #6 และ #8 เพื่อเก็บรายละเอียดรายจ่ายจุกจิก`;
    } else {
      headline = `การใช้จ่ายอยู่ในเกณฑ์ควบคุมได้ แต่สัดส่วนออม+ลงทุนยังเพิ่มได้อีก แนะนำดูกราฟ #1, #4 และ #8`;
    }
  }

  return {
    stageKey,
    timingBadge,
    timingAdvice,
    headline,
    recommendations: recommendations.slice(0, 5),
    recommendedChartIds: DASHBOARD_CHART_CATALOG.map((c) => c.id).filter((id) =>
      recommendedSet.has(id)
    ),
    chartComments,
  };
}


