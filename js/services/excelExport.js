/**
 * Excel (.xlsx) Export Service for Accounting Cycles (`js/services/excelExport.js`)
 * Lazy-loads SheetJS (`xlsx`) on demand so initial page load stays fast.
 * Exports 2 worksheets:
 *   1. Transactions — every transaction in the selected cycle
 *   2. Summary      — cycle KPIs + expense breakdown by Main & Sub-category
 */

import { round2 } from './formatters.js';

function sanitizeFilePart(name) {
  return String(name || 'All_Time')
    .replace(/[^\w\u0E00-\u0E7F-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50) || 'Cycle';
}

export async function exportCycleToExcel({ selectedCycle, cycleTransactions, metrics }) {
  const XLSX = await import('xlsx');

  const txRows = (cycleTransactions || []).map((tx, idx) => ({
    ลำดับ: idx + 1,
    วันที่เวลา: tx.date || tx.dateOnly || '',
    ประเภท: tx.type || '',
    หมวดหมู่หลัก: tx.mainCat || '',
    หมวดหมู่ย่อย: tx.subCat || '',
    'จำนวนเงิน (บาท)': round2(tx.amount || 0),
    รายละเอียด: tx.note || '',
    กระเป๋าเงิน: tx.wallet || '',
    ร้านค้า: tx.billShop || '',
    รหัสบิล: tx.billId || '',
  }));

  const wb = XLSX.utils.book_new();

  // Sheet 1: Transactions
  const wsTx = XLSX.utils.json_to_sheet(
    txRows.length > 0
      ? txRows
      : [{ ลำดับ: '', วันที่เวลา: 'ไม่มีรายการในรอบบัญชีนี้', ประเภท: '', หมวดหมู่หลัก: '', หมวดหมู่ย่อย: '', 'จำนวนเงิน (บาท)': 0, รายละเอียด: '', กระเป๋าเงิน: '', ร้านค้า: '', รหัสบิล: '' }]
  );
  wsTx['!cols'] = [
    { wch: 7 },
    { wch: 20 },
    { wch: 16 },
    { wch: 20 },
    { wch: 20 },
    { wch: 16 },
    { wch: 30 },
    { wch: 20 },
    { wch: 16 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, wsTx, 'Transactions');

  // Sheet 2: Cycle Summary + Expense Breakdown by Category
  const catMap = new Map();
  for (const tx of metrics?.expenseRows || []) {
    const key = `${tx.mainCat}||${tx.subCat}`;
    const prev = catMap.get(key) || { mainCat: tx.mainCat, subCat: tx.subCat, count: 0, total: 0 };
    prev.count += 1;
    prev.total = round2(prev.total + (Number(tx.amount) || 0));
    catMap.set(key, prev);
  }
  const catSummary = [...catMap.values()].sort((a, b) => b.total - a.total);
  const totalExp = Number(metrics?.expenses) || 0;

  const summaryAoa = [
    ['Minimal Finance Pro — รายงานสรุปรอบบัญชี'],
    ['รอบบัญชี', selectedCycle?.name || 'All Time'],
    ['จำนวนรายการทั้งหมด', (cycleTransactions || []).length],
    [],
    ['หัวข้อสรุป', 'จำนวนเงิน (บาท)'],
    ['รายรับรวม (Income)', round2(metrics?.income || 0)],
    ['รายจ่ายรวม (Expenses)', round2(metrics?.expenses || 0)],
    ['เงินออมสุทธิ (Savings Flow)', round2(metrics?.savingsFlow || 0)],
    ['เงินลงทุนรวม (Investments)', round2(metrics?.investments || 0)],
    ['กระแสเงินสดสุทธิ (Income - Expenses)', round2((metrics?.income || 0) - (metrics?.expenses || 0))],
    [],
    ['สรุปรายจ่ายแยกตามหมวดหมู่'],
    ['หมวดหมู่หลัก', 'หมวดหมู่ย่อย', 'จำนวนครั้ง', 'ยอดรวม (บาท)', 'สัดส่วน (%)'],
    ...catSummary.map((c) => [
      c.mainCat,
      c.subCat,
      c.count,
      c.total,
      totalExp > 0 ? round2((c.total / totalExp) * 100) : 0,
    ]),
  ];

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
  wsSummary['!cols'] = [{ wch: 26 }, { wch: 24 }, { wch: 14 }, { wch: 18 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  const filename = `Minimal_Finance_Pro_${sanitizeFilePart(selectedCycle?.name)}.xlsx`;
  XLSX.writeFile(wb, filename);
  return { filename, count: txRows.length };
}
