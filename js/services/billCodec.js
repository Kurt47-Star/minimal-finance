/**
 * Multi-item Bill Codec & Bill-Grouped History
 * Compatible 100% with app.py column 7 (`รหัสบิล`):
 *   BILL_ID|orig=100.00|sub=250.00|disc=25.00|net=225.00|shop=7-Eleven
 */

import { round2 } from './formatters.js';

/**
 * Proportionally distribute a bill-level discount across items.
 * The last item absorbs any satang rounding difference so sum(netItems) === netTotal.
 */
export function prorateDiscount(itemPrices, discountAmt) {
  const prices = itemPrices.map((p) => Number(p) || 0);
  const subtotal = round2(prices.reduce((acc, p) => acc + p, 0));
  const discount = round2(Math.max(0, Number(discountAmt) || 0));
  const netTotal = round2(subtotal - discount);

  if (subtotal <= 0 || discount <= 0) {
    return {
      netItems: prices.map((p) => round2(p)),
      subtotal,
      discount: 0,
      netTotal: subtotal,
    };
  }

  const netItems = [];
  let runningSum = 0;

  for (let i = 0; i < prices.length; i += 1) {
    const p = prices[i];
    let netP;
    if (i === prices.length - 1) {
      netP = round2(netTotal - runningSum);
    } else {
      const share = discount * (p / subtotal);
      netP = round2(p - share);
      runningSum = round2(runningSum + netP);
    }
    netItems.push(netP);
  }

  return { netItems, subtotal, discount, netTotal };
}

/**
 * Encode metadata string for Sheet 1 column 7 (`รหัสบิล`).
 */
export function buildBillMeta(billId, origPrice, subtotal, discount, netTotal, shop = '') {
  const cleanShop = String(shop || '')
    .replace(/\|/g, ' ')
    .replace(/=/g, ' ')
    .trim();
  let meta =
    `${billId}` +
    `|orig=${Number(origPrice).toFixed(2)}` +
    `|sub=${Number(subtotal).toFixed(2)}` +
    `|disc=${Number(discount).toFixed(2)}` +
    `|net=${Number(netTotal).toFixed(2)}`;
  if (cleanShop) {
    meta += `|shop=${cleanShop}`;
  }
  return meta;
}

/**
 * Parse metadata string from column 7 (`รหัสบิล`).
 */
export function parseBillMeta(metaStr) {
  const s = String(metaStr ?? '').trim();
  const res = {
    billId: '',
    orig: null,
    sub: null,
    disc: 0,
    net: null,
    shop: '',
  };
  if (!s || s.toLowerCase() === 'nan') return res;

  const parts = s.split('|');
  res.billId = parts[0].trim();

  for (let i = 1; i < parts.length; i += 1) {
    const p = parts[i];
    const eqIdx = p.indexOf('=');
    if (eqIdx === -1) continue;
    const k = p.slice(0, eqIdx).trim();
    const v = p.slice(eqIdx + 1).trim();
    if (k === 'shop') {
      res.shop = v;
    } else if (k === 'orig' || k === 'sub' || k === 'disc' || k === 'net') {
      const num = Number(v);
      if (Number.isFinite(num)) res[k] = num;
    }
  }
  return res;
}

/**
 * Group normalized transactions sharing the same billId into a single bill card
 * with nested sub-items, sorted newest-first.
 */
export function buildGroupedHistory(transactions, maxEntries = null) {
  if (!Array.isArray(transactions) || transactions.length === 0) return [];

  const sorted = [...transactions].sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
  const entries = [];
  const seenBills = new Set();

  for (const tx of sorted) {
    const billId = (tx.billId || '').trim();
    if (billId) {
      if (seenBills.has(billId)) continue;
      seenBills.add(billId);

      const billRows = sorted.filter((r) => (r.billId || '').trim() === billId);
      const netSum = round2(billRows.reduce((s, r) => s + (Number(r.amount) || 0), 0));
      const first = billRows[0];
      const discVal = Number(first.billDiscount) || 0;
      const subVal =
        first.billSubtotal !== null && first.billSubtotal !== undefined
          ? Number(first.billSubtotal)
          : round2(netSum + discVal);
      const shopVal = (first.billShop || '').trim();

      const items = billRows.map((br) => ({
        rowIndex: br.rowIndex,
        category: br.category,
        mainCat: br.mainCat,
        subCat: br.subCat,
        note: br.note,
        net: Number(br.amount) || 0,
        orig:
          br.origPrice !== null && br.origPrice !== undefined
            ? Number(br.origPrice)
            : Number(br.amount) || 0,
      }));

      entries.push({
        isBill: true,
        billId,
        date: String(tx.date || '').slice(0, 16),
        type: tx.type,
        wallet: tx.wallet,
        netTotal: netSum,
        subtotal: subVal,
        discount: discVal,
        shop: shopVal,
        items,
      });
    } else {
      entries.push({
        isBill: false,
        rowIndex: tx.rowIndex,
        date: String(tx.date || '').slice(0, 16),
        type: tx.type,
        category: tx.category,
        mainCat: tx.mainCat,
        subCat: tx.subCat,
        note: tx.note,
        wallet: tx.wallet,
        netTotal: Number(tx.amount) || 0,
      });
    }

    if (maxEntries && entries.length >= maxEntries) break;
  }

  return entries;
}
