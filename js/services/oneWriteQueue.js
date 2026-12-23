/**
 * One Write Queue Engine & AI Bulk Parser (`js/services/oneWriteQueue.js`)
 *
 * Pure, testable helpers for:
 * 1. Compiling queued draft entries (single, transfer, multi-item receipt, savings)
 *    into canonical Google Sheets rows + aggregated Goal cell updates.
 * 2. Previewing exact wallet balance impact (Before -> After) before writing.
 * 3. Parsing freeform Thai/English text into structured queue entries via Gemini AI
 *    (plus a deterministic offline/demo parser fallback).
 */

import { buildBillMeta, prorateDiscount } from './billCodec.js';
import {
  computeWalletBalances,
  GENERAL_SAVINGS_SLOT,
  normalizeTransactions,
} from './financeEngine.js';
import { generateBillId, normalizeTimeStr, round2 } from './formatters.js';

export const TYPE_KEY_TO_SHEET = {
  '💸 รายจ่าย': 'รายจ่าย',
  '📥 รายรับ': 'รายรับ',
  '🔄 โอนย้ายกระเป๋า': 'โอนย้ายกระเป๋า',
  '🐷 เงินออม': 'เงินออม',
  '📈 เงินลงทุน': 'เงินลงทุน',
};

const SAVINGS_ACTION_LABELS = {
  เงินออม: 'ฝากเงินเพิ่ม',
  ถอนเงินออม: 'เบิกออกมาใช้',
  กู้เงินออม: 'กู้เงินออม',
  คืนเงินกู้ออม: 'คืนเงินกู้ออม',
};

export function createQueueId(prefix = 'ow') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Compute display net amount for a single queue entry.
 */
export function getQueueEntryAmount(entry) {
  if (!entry) return 0;
  if (entry.kind === 'multi') {
    const prices = (entry.items || []).map((it) => Math.max(0, Number(it.price) || 0));
    return prorateDiscount(prices, entry.discount || 0).netTotal;
  }
  return round2(Math.max(0, Number(entry.amount) || 0));
}

/**
 * Compile the entire One Write queue into Google Sheets rows + Goal updates + summary stats.
 */
export function compileQueueToBatch(queue = [], { goals = [] } = {}) {
  const mainRows = [];
  const quickNotesToLearn = [];
  const goalDeltaByName = new Map();

  const stats = {
    entryCount: 0,
    rowCount: 0,
    totalExpense: 0,
    totalIncome: 0,
    totalSavings: 0,
    totalInvest: 0,
    totalTransfer: 0,
  };

  for (const entry of queue) {
    if (!entry) continue;
    const timestamp = String(entry.timestamp || '').trim();

    if (entry.kind === 'multi') {
      const validItems = (entry.items || [])
        .map((it) => ({ ...it, price: Number(it.price) || 0 }))
        .filter((it) => it.price > 0);
      if (validItems.length === 0) continue;

      const billId = entry.billId || generateBillId();
      const { netItems, subtotal, discount, netTotal } = prorateDiscount(
        validItems.map((it) => it.price),
        entry.discount || 0
      );
      if (netTotal <= 0) continue;

      const sheetType = entry.sheetType || TYPE_KEY_TO_SHEET[entry.typeKey] || 'รายจ่าย';
      const wallet = entry.wallet || '';

      validItems.forEach((it, idx) => {
        const fullCat =
          it.subCat && it.subCat !== 'ทั่วไป' ? `${it.mainCat}: ${it.subCat}` : it.mainCat || 'ทั่วไป';
        const meta = buildBillMeta(billId, it.price, subtotal, discount, netTotal, entry.shop || '');
        mainRows.push([timestamp, sheetType, fullCat, netItems[idx], it.note || '', wallet, meta]);
        if (it.note) {
          quickNotesToLearn.push({
            mainCat: it.mainCat || 'ทั่วไป',
            subCat: it.subCat || 'ทั่วไป',
            note: it.note,
          });
        }
      });

      stats.entryCount += 1;
      if (sheetType.includes('รายรับ')) stats.totalIncome = round2(stats.totalIncome + netTotal);
      else if (sheetType.includes('ลงทุน')) stats.totalInvest = round2(stats.totalInvest + netTotal);
      else stats.totalExpense = round2(stats.totalExpense + netTotal);
      continue;
    }

    if (entry.kind === 'savings') {
      const actionType = entry.actionType || 'เงินออม';
      const actionLabel = SAVINGS_ACTION_LABELS[actionType] || actionType;
      const isOutOfGoal = actionType === 'ถอนเงินออม' || actionType === 'กู้เงินออม';
      const allocs = (entry.allocations || []).filter((a) => Number(a.amount) > 0);
      if (allocs.length === 0) continue;

      const note = String(entry.note || '');
      const wallet = entry.wallet || '';
      let sumAmt = 0;

      for (const alloc of allocs) {
        const amt = round2(Number(alloc.amount) || 0);
        if (amt <= 0) continue;
        sumAmt = round2(sumAmt + amt);

        const subCat =
          alloc.goalName && alloc.goalName !== GENERAL_SAVINGS_SLOT
            ? `${actionLabel} [${alloc.goalName}]`
            : actionLabel;
        const fullCat = `บริหารเงินออม: ${subCat}`;
        const rowNote =
          allocs.length > 1
            ? note
              ? `${note} (แบ่ง ${Number(alloc.pct || 0).toFixed(1)}%)`
              : `แบ่ง ${Number(alloc.pct || 0).toFixed(1)}%`
            : note;

        mainRows.push([timestamp, actionType, fullCat, amt, rowNote, wallet, '']);

        if (alloc.goalName && alloc.goalName !== GENERAL_SAVINGS_SLOT) {
          const delta = isOutOfGoal ? -amt : amt;
          goalDeltaByName.set(alloc.goalName, round2((goalDeltaByName.get(alloc.goalName) || 0) + delta));
        }
      }

      if (note) {
        quickNotesToLearn.push({ mainCat: 'บริหารเงินออม', subCat: actionType, note });
      }
      stats.entryCount += 1;
      stats.totalSavings = round2(stats.totalSavings + (isOutOfGoal ? -sumAmt : sumAmt));
      continue;
    }

    if (entry.kind === 'transfer') {
      const amt = round2(Number(entry.amount) || 0);
      if (amt <= 0) continue;
      const fromWallet = entry.fromWallet || entry.wallet || '';
      const toWallet = entry.toWallet || '';
      const fullCat = `โอนย้ายระหว่างกระเป๋า: เข้า ${toWallet}`;
      mainRows.push([timestamp, 'โอนย้ายกระเป๋า', fullCat, amt, entry.note || '', fromWallet, '']);
      if (entry.note) {
        quickNotesToLearn.push({
          mainCat: 'โอนย้ายระหว่างกระเป๋า',
          subCat: `เข้า ${toWallet}`,
          note: entry.note,
        });
      }
      stats.entryCount += 1;
      stats.totalTransfer = round2(stats.totalTransfer + amt);
      continue;
    }

    // Standard single transaction (expense / income / invest)
    const amt = round2(Number(entry.amount) || 0);
    if (amt <= 0) continue;
    const sheetType = entry.sheetType || TYPE_KEY_TO_SHEET[entry.typeKey] || 'รายจ่าย';
    const fullCat = entry.category
      ? entry.category
      : entry.subCat && entry.subCat !== 'ทั่วไป'
      ? `${entry.mainCat}: ${entry.subCat}`
      : entry.mainCat || 'ทั่วไป';
    const wallet = entry.wallet || '';
    mainRows.push([timestamp, sheetType, fullCat, amt, entry.note || '', wallet, '']);

    if (entry.note) {
      quickNotesToLearn.push({
        mainCat: entry.mainCat || fullCat,
        subCat: entry.subCat || null,
        note: entry.note,
      });
    }

    stats.entryCount += 1;
    if (sheetType.includes('รายรับ')) stats.totalIncome = round2(stats.totalIncome + amt);
    else if (sheetType.includes('ลงทุน')) stats.totalInvest = round2(stats.totalInvest + amt);
    else stats.totalExpense = round2(stats.totalExpense + amt);
  }

  // Resolve aggregated goal cell updates (1 update per affected Goal)
  const goalUpdates = [];
  for (const [goalName, delta] of goalDeltaByName.entries()) {
    if (Math.abs(delta) < 0.005) continue;
    const goal = (goals || []).find((g) => g.name === goalName);
    if (!goal) continue;
    const nextSaved = Math.max(0, round2((Number(goal.saved) || 0) + delta));
    goalUpdates.push({
      goalName,
      sheetRow: goal.sheetRow,
      col: 4,
      delta,
      prevSaved: Number(goal.saved) || 0,
      nextSaved,
    });
  }

  stats.rowCount = mainRows.length;
  return { mainRows, goalUpdates, quickNotesToLearn, stats };
}

/**
 * Preview exact wallet balance Before -> After impact using the real accounting engine.
 */
export function previewQueueBalanceImpact(
  queue = [],
  wallets = [],
  currentBalances = {},
  currentNetWealth = 0
) {
  const { mainRows, stats } = compileQueueToBatch(queue);
  const deltaHeader = ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'];
  const deltaTxs =
    mainRows.length > 0 ? normalizeTransactions([deltaHeader, ...mainRows], wallets[0] || '') : [];
  const { balances: deltaBalances, netWealth: deltaNetWealth } = computeWalletBalances(
    deltaTxs,
    wallets
  );

  const walletDiffs = (wallets || []).map((w) => {
    const before = round2(Number(currentBalances?.[w]) || 0);
    const delta = round2(Number(deltaBalances?.[w]) || 0);
    const after = round2(before + delta);
    return { wallet: w, before, delta, after };
  });

  return {
    walletDiffs,
    changedWallets: walletDiffs.filter((d) => Math.abs(d.delta) >= 0.01),
    netBefore: round2(Number(currentNetWealth) || 0),
    netDelta: round2(deltaNetWealth),
    netAfter: round2((Number(currentNetWealth) || 0) + deltaNetWealth),
    stats,
  };
}

/**
 * Extract JSON payload cleanly from Gemini output (supports ```json fences or bare JSON).
 */
export function extractJsonFromAiReply(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;

  try {
    return JSON.parse(candidate);
  } catch {
    const arrStart = candidate.indexOf('[');
    const arrEnd = candidate.lastIndexOf(']');
    if (arrStart >= 0 && arrEnd > arrStart) {
      try {
        return JSON.parse(candidate.slice(arrStart, arrEnd + 1));
      } catch {
        /* continue */
      }
    }
    const objStart = candidate.indexOf('{');
    const objEnd = candidate.lastIndexOf('}');
    if (objStart >= 0 && objEnd > objStart) {
      try {
        return JSON.parse(candidate.slice(objStart, objEnd + 1));
      } catch {
        /* continue */
      }
    }
    return null;
  }
}

function matchWalletName(rawWallet, wallets = [], fallbackWallet = '') {
  const list = wallets.length > 0 ? wallets : fallbackWallet ? [fallbackWallet] : [];
  if (list.length === 0) return fallbackWallet || '';
  const clean = String(rawWallet || '').trim().toLowerCase();
  if (!clean) return fallbackWallet || list[0];

  // Exact or substring match
  const direct = list.find((w) => w.toLowerCase() === clean || w.toLowerCase().includes(clean));
  if (direct) return direct;

  // Common Thai bank/wallet aliases
  const aliasRules = [
    { keys: ['กรุงไทย', 'ktb', 'krungthai'], match: ['กรุงไทย', 'ktb'] },
    { keys: ['ทรู', 'truemoney', 'true', 'วอลเล็ท', 'วอลเลต'], match: ['truemoney', 'ทรู', 'true'] },
    { keys: ['ออมสิน', 'gsb'], match: ['ออมสิน', 'gsb'] },
    { keys: ['กสิกร', 'kbank', 'kplus'], match: ['กสิกร', 'kbank'] },
    { keys: ['ไทยพาณิชย์', 'scb'], match: ['ไทยพาณิชย์', 'scb'] },
    { keys: ['เงินสด', 'cash'], match: ['เงินสด', 'cash'] },
  ];

  for (const rule of aliasRules) {
    if (rule.keys.some((k) => clean.includes(k))) {
      const hit = list.find((w) => rule.match.some((m) => w.toLowerCase().includes(m)));
      if (hit) return hit;
    }
  }

  return fallbackWallet || list[0];
}

function resolveTypeKey(rawType) {
  const t = String(rawType || '').trim().toLowerCase();
  if (t.includes('รายรับ') || t.includes('income')) return '📥 รายรับ';
  if (t.includes('โอน') || t.includes('transfer')) return '🔄 โอนย้ายกระเป๋า';
  if (t.includes('ลงทุน') || t.includes('invest')) return '📈 เงินลงทุน';
  if (t.includes('ออม') || t.includes('saving')) return '🐷 เงินออม';
  return '💸 รายจ่าย';
}

function matchCategoryPair(rawMain, rawSub, catSubMap = {}) {
  const mains = Object.keys(catSubMap);
  if (mains.length === 0) return { mainCat: 'ทั่วไป', subCat: 'ทั่วไป' };

  const cleanMain = String(rawMain || '').trim().toLowerCase();
  const cleanSub = String(rawSub || '').trim().toLowerCase();

  let matchedMain = mains.find(
    (m) => m.toLowerCase() === cleanMain || (cleanMain && m.toLowerCase().includes(cleanMain))
  );

  // Also search sub-categories if main didn't match directly
  if (!matchedMain && (cleanMain || cleanSub)) {
    const probe = cleanSub || cleanMain;
    for (const m of mains) {
      const subs = catSubMap[m] || [];
      const subHit = subs.find((s) => s.toLowerCase().includes(probe) || probe.includes(s.toLowerCase()));
      if (subHit) {
        return { mainCat: m, subCat: subHit };
      }
    }
  }

  if (!matchedMain) matchedMain = mains[0];
  const subs = catSubMap[matchedMain]?.length ? catSubMap[matchedMain] : ['ทั่วไป'];
  let matchedSub = subs.find(
    (s) => s.toLowerCase() === cleanSub || (cleanSub && s.toLowerCase().includes(cleanSub))
  );
  if (!matchedSub) matchedSub = subs[0];

  return { mainCat: matchedMain, subCat: matchedSub };
}

/**
 * Normalize parsed AI JSON into canonical One Write queue entries.
 */
export function normalizeAiParsedItems(
  parsed,
  { wallets = [], categoryDict = {}, defaultWallet = '', defaultDate = '', defaultTime = '12:00:00' } = {}
) {
  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.items)
    ? parsed.items
    : Array.isArray(parsed?.transactions)
    ? parsed.transactions
    : [];

  const entries = [];
  const fallbackW = defaultWallet || wallets[0] || '';

  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    const datePart = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date || '').trim())
      ? String(raw.date).trim()
      : defaultDate;
    const timePart = normalizeTimeStr(raw.time || '', defaultTime);
    const timestamp = `${datePart} ${timePart}`.trim();

    const typeKey = resolveTypeKey(raw.type || raw.typeKey);
    const sheetType = TYPE_KEY_TO_SHEET[typeKey] || 'รายจ่าย';

    // Multi-item receipt
    if (raw.kind === 'multi' || (Array.isArray(raw.items) && raw.items.length > 1)) {
      const catSubMap = categoryDict[typeKey] || categoryDict['💸 รายจ่าย'] || { ทั่วไป: ['ทั่วไป'] };
      const billItems = (raw.items || [])
        .map((it) => {
          const price = round2(Number(it.price ?? it.amount) || 0);
          if (price <= 0) return null;
          const { mainCat, subCat } = matchCategoryPair(it.mainCat || it.category, it.subCat, catSubMap);
          return {
            id: createQueueId('mi'),
            mainCat,
            subCat,
            price,
            note: String(it.note || it.name || '').trim(),
          };
        })
        .filter(Boolean);

      if (billItems.length === 0) continue;
      entries.push({
        id: createQueueId('ow'),
        kind: 'multi',
        timestamp,
        typeKey,
        sheetType,
        wallet: matchWalletName(raw.wallet, wallets, fallbackW),
        shop: String(raw.shop || raw.note || '').trim(),
        discount: round2(Math.max(0, Number(raw.discount) || 0)),
        items: billItems,
        source: 'ai',
      });
      continue;
    }

    const amount = round2(Number(raw.amount ?? raw.price) || 0);
    if (amount <= 0) continue;

    // Transfer
    if (typeKey === '🔄 โอนย้ายกระเป๋า' || raw.kind === 'transfer') {
      const fromWallet = matchWalletName(raw.fromWallet || raw.wallet, wallets, fallbackW);
      const otherWallets = wallets.filter((w) => w !== fromWallet);
      const toWallet = matchWalletName(raw.toWallet, otherWallets.length ? otherWallets : wallets, otherWallets[0] || fallbackW);
      entries.push({
        id: createQueueId('ow'),
        kind: 'transfer',
        timestamp,
        typeKey: '🔄 โอนย้ายกระเป๋า',
        sheetType: 'โอนย้ายกระเป๋า',
        fromWallet,
        toWallet,
        amount,
        note: String(raw.note || '').trim(),
        source: 'ai',
      });
      continue;
    }

    // Savings (defaults to general savings pool so user can adjust Goal in queue edit if desired)
    if (typeKey === '🐷 เงินออม') {
      const actionType = ['เงินออม', 'ถอนเงินออม', 'กู้เงินออม', 'คืนเงินกู้ออม'].includes(raw.actionType)
        ? raw.actionType
        : 'เงินออม';
      entries.push({
        id: createQueueId('ow'),
        kind: 'savings',
        timestamp,
        typeKey: '🐷 เงินออม',
        actionType,
        wallet: matchWalletName(raw.wallet, wallets, fallbackW),
        amount,
        note: String(raw.note || '').trim(),
        allocations: [{ goalName: GENERAL_SAVINGS_SLOT, amount, pct: 100 }],
        source: 'ai',
      });
      continue;
    }

    // Standard single transaction
    const catSubMap = categoryDict[typeKey] || categoryDict['💸 รายจ่าย'] || { ทั่วไป: ['ทั่วไป'] };
    const { mainCat, subCat } = matchCategoryPair(raw.mainCat || raw.category, raw.subCat, catSubMap);
    entries.push({
      id: createQueueId('ow'),
      kind: 'single',
      timestamp,
      typeKey,
      sheetType,
      wallet: matchWalletName(raw.wallet, wallets, fallbackW),
      mainCat,
      subCat,
      amount,
      note: String(raw.note || '').trim(),
      source: 'ai',
    });
  }

  return entries;
}

/**
 * Deterministic Thai/English bulk text parser (used in Demo Mode or offline fallback).
 * Example: "เช้า กาแฟลาเต้ 65 ทรูมันนี่, เที่ยง ข้าวหมูกรอบ 70 กรุงไทย, ค่ารถไฟฟ้า 42"
 */
export function parseBulkTextLocally(
  text,
  { wallets = [], categoryDict = {}, defaultWallet = '', defaultDate = '', defaultTime = '12:00:00' } = {}
) {
  const chunks = String(text || '')
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const timeHints = [
    { keys: ['เช้า', 'morning'], time: '08:30:00' },
    { keys: ['สาย'], time: '10:30:00' },
    { keys: ['เที่ยง', 'กลางวัน', 'lunch'], time: '12:30:00' },
    { keys: ['บ่าย', 'afternoon'], time: '15:00:00' },
    { keys: ['เย็น', 'dinner'], time: '18:30:00' },
    { keys: ['ค่ำ', 'ดึก', 'night'], time: '20:30:00' },
  ];

  const categoryHints = [
    { keys: ['กาแฟ', 'ลาเต้', 'ชา', 'อเมริกาโน่', 'coffee', 'เครื่องดื่ม', 'น้ำ'], subHint: 'กาแฟ', mainHint: 'อาหาร' },
    { keys: ['ข้าว', 'ก๋วยเตี๋ยว', 'อาหาร', 'ชาบู', 'บุฟเฟต์', 'ราเมง', 'ส้มตำ', 'หมูกรอบ', 'มื้อ'], subHint: 'อาหาร', mainHint: 'อาหาร' },
    { keys: ['รถไฟฟ้า', 'bts', 'mrt', 'แท็กซี่', 'grab', 'วิน', 'น้ำมัน', 'ทางด่วน', 'ค่ารถ'], subHint: 'เดินทาง', mainHint: 'เดินทาง' },
    { keys: ['7-11', 'เซเว่น', 'ขนม', 'lotus', 'big c', 'ของใช้', 'สบู่', 'ยาสีฟัน'], subHint: 'ของใช้', mainHint: 'ของใช้' },
    { keys: ['เงินเดือน', 'โบนัส', 'รายรับ', 'รับเงิน', 'ค่าจ้าง'], type: 'รายรับ', mainHint: 'รายรับ' },
    { keys: ['หุ้น', 'กองทุน', 'dca', 'ลงทุน', 'ทอง'], type: 'เงินลงทุน', mainHint: 'ลงทุน' },
    { keys: ['ออม', 'ฝากออม', 'เก็บเงิน'], type: 'เงินออม', mainHint: 'ออม' },
  ];

  const rawItems = [];

  for (const chunk of chunks) {
    // Extract explicit HH:MM time if present
    const explicitTime = chunk.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    let time = defaultTime;
    let working = chunk;
    if (explicitTime) {
      time = `${explicitTime[1].padStart(2, '0')}:${explicitTime[2]}:00`;
      working = working.replace(explicitTime[0], ' ');
    } else {
      for (const th of timeHints) {
        if (th.keys.some((k) => working.toLowerCase().includes(k))) {
          time = th.time;
          break;
        }
      }
    }

    // Extract amount (last number in chunk, ignoring 7-11)
    const sanitized = working.replace(/7-11/gi, 'เซเว่น');
    const numMatches = [...sanitized.matchAll(/(\d+(?:,\d{3})*(?:\.\d{1,2})?)\s*(?:บาท|฿|thb)?/gi)];
    if (numMatches.length === 0) continue;
    const lastNum = numMatches[numMatches.length - 1];
    const amount = Number(lastNum[1].replace(/,/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) continue;

    // Detect wallet mention
    let detectedWallet = '';
    const lowerChunk = chunk.toLowerCase();
    for (const w of wallets) {
      const stripped = w.replace(/^\p{Extended_Pictographic}+\s*/u, '').trim().toLowerCase();
      if (stripped && lowerChunk.includes(stripped)) {
        detectedWallet = w;
        break;
      }
    }
    if (!detectedWallet) {
      for (const alias of ['กรุงไทย', 'ทรูมันนี่', 'ทรู', 'truemoney', 'ออมสิน', 'กสิกร', 'เงินสด']) {
        if (lowerChunk.includes(alias)) {
          detectedWallet = alias;
          break;
        }
      }
    }

    // Detect type & category hints
    let type = 'รายจ่าย';
    let mainCat = '';
    let subCat = '';
    for (const ch of categoryHints) {
      if (ch.keys.some((k) => lowerChunk.includes(k))) {
        if (ch.type) type = ch.type;
        mainCat = ch.mainHint || '';
        subCat = ch.subHint || '';
        break;
      }
    }

    // Clean note text
    let note = sanitized
      .replace(lastNum[0], ' ')
      .replace(/\b(เช้า|สาย|เที่ยง|กลางวัน|บ่าย|เย็น|ค่ำ|ดึก)\b/gi, ' ')
      .replace(/(กรุงไทย|ทรูมันนี่|ทรู|truemoney|ออมสิน|กสิกร|บาท|฿)/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!note) note = chunk.trim();

    rawItems.push({
      type,
      wallet: detectedWallet || defaultWallet,
      mainCat,
      subCat,
      amount,
      note,
      date: defaultDate,
      time,
    });
  }

  return normalizeAiParsedItems(rawItems, {
    wallets,
    categoryDict,
    defaultWallet,
    defaultDate,
    defaultTime,
  });
}

/**
 * Build compact prompt & context for Gemini AI bulk transaction parsing.
 */
export function buildAiBulkParseRequest({ text, wallets, categoryDict, todayDate, nowTime, defaultWallet }) {
  const compactCategories = {};
  for (const [typeKey, mainMap] of Object.entries(categoryDict || {})) {
    compactCategories[typeKey] = mainMap;
  }

  const prompt =
    'โหมดแปลงข้อความเป็น JSON สำหรับคิว One Write (ห้ามตอบเป็นคำอธิบาย ให้ตอบเป็น JSON object เท่านั้น)\n' +
    'แปลงข้อความบันทึกการใช้เงินด้านล่างให้เป็น JSON รูปแบบ:\n' +
    '{"items":[{"kind":"single"|"multi"|"transfer","type":"รายจ่าย"|"รายรับ"|"โอนย้ายกระเป๋า"|"เงินออม"|"เงินลงทุน","date":"YYYY-MM-DD","time":"HH:MM","wallet":"ชื่อกระเป๋าที่มีใน wallets","fromWallet":"กรณีโอน","toWallet":"กรณีโอน","mainCat":"หมวดหลักที่มีใน categories","subCat":"หมวดย่อยที่มีใน categories","amount":100,"note":"รายละเอียดสั้นๆ","shop":"ชื่อร้านกรณีบิลหลายรายการ","discount":0,"items":[{"mainCat":"","subCat":"","price":50,"note":""}]}]}\n' +
    'กฎสำคัญ:\n' +
    '- ใช้ชื่อ wallet, mainCat, subCat จากรายการใน summaryContext เท่านั้น\n' +
    '- ถ้าไม่ระบุกระเป๋า ให้ใช้ defaultWallet\n' +
    '- ถ้าไม่ระบุเวลา ให้ประมาณเวลาตามช่วง (เช่น เช้า=08:30, เที่ยง=12:30, เย็น=18:30) หรือใช้ nowTime\n' +
    '- ถ้าเป็นร้านเดียวกันที่มีหลายชิ้น (เช่น "7-11 น้ำ 15 ขนม 35 ส่วนลด 5") ให้รวมเป็น kind:"multi" 1 บิล\n' +
    '- ตอบเฉพาะ JSON ล้วน ไม่มีข้อความอื่นปน\n\n' +
    `ข้อความจากผู้ใช้:\n"""${String(text || '').trim()}"""`;

  const summaryContext = {
    mode: 'bulk_parse_json',
    todayDate,
    nowTime,
    defaultWallet,
    wallets,
    categories: compactCategories,
  };

  return { prompt, summaryContext };
}
