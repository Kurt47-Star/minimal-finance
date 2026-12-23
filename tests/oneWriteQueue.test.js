import { describe, expect, it } from 'vitest';
import {
  compileQueueToBatch,
  extractJsonFromAiReply,
  normalizeAiParsedItems,
  parseBulkTextLocally,
  previewQueueBalanceImpact,
} from '../js/services/oneWriteQueue.js';

describe('One Write Queue Engine', () => {
  const wallets = ['🏦 กรุงไทย', '📱 TrueMoney Wallet', '🌸 ออมสิน'];
  const goals = [
    { name: 'เงินฉุกเฉิน', sheetRow: 2, saved: 10000 },
    { name: 'ท่องเที่ยว', sheetRow: 3, saved: 3000 },
  ];

  it('compiles single, multi-item prorated bill, transfer, and aggregated savings into one batch', () => {
    const queue = [
      {
        id: 'q1',
        kind: 'single',
        timestamp: '2026-12-23 08:30:00',
        typeKey: '💸 รายจ่าย',
        sheetType: 'รายจ่าย',
        wallet: '📱 TrueMoney Wallet',
        mainCat: 'อาหาร/เครื่องดื่ม',
        subCat: 'กาแฟ/ของหวาน',
        amount: 65,
        note: 'ลาเต้เย็น',
      },
      {
        id: 'q2',
        kind: 'multi',
        timestamp: '2026-12-23 18:10:00',
        typeKey: '💸 รายจ่าย',
        sheetType: 'รายจ่าย',
        wallet: '🏦 กรุงไทย',
        shop: 'Lotus',
        discount: 10,
        items: [
          { mainCat: 'อาหาร/เครื่องดื่ม', subCat: 'ของสด', price: 60, note: 'ไข่ไก่' },
          { mainCat: 'ของใช้ส่วนตัว', subCat: 'ทั่วไป', price: 40, note: 'สบู่' },
        ],
      },
      {
        id: 'q3',
        kind: 'transfer',
        timestamp: '2026-12-23 19:00:00',
        fromWallet: '🏦 กรุงไทย',
        toWallet: '📱 TrueMoney Wallet',
        amount: 500,
        note: 'เติมวอลเล็ท',
      },
      {
        id: 'q4',
        kind: 'savings',
        timestamp: '2026-12-23 20:00:00',
        actionType: 'เงินออม',
        wallet: '🏦 กรุงไทย',
        amount: 1000,
        note: 'ออมรอบแรก',
        allocations: [{ goalName: 'เงินฉุกเฉิน', amount: 1000, pct: 100 }],
      },
      {
        id: 'q5',
        kind: 'savings',
        timestamp: '2026-12-23 20:05:00',
        actionType: 'เงินออม',
        wallet: '🏦 กรุงไทย',
        amount: 500,
        note: 'ออมเพิ่ม',
        allocations: [{ goalName: 'เงินฉุกเฉิน', amount: 500, pct: 100 }],
      },
    ];

    const compiled = compileQueueToBatch(queue, { goals });
    expect(compiled.stats.entryCount).toBe(5);
    expect(compiled.stats.rowCount).toBe(6); // 1 + 2 + 1 + 1 + 1
    expect(compiled.stats.totalExpense).toBe(155); // 65 + (100 - 10)
    expect(compiled.stats.totalTransfer).toBe(500);
    expect(compiled.stats.totalSavings).toBe(1500);

    // Multi-item receipt rows share bill metadata and sum exactly to 90
    const multiRows = compiled.mainRows.slice(1, 3);
    expect(multiRows[0][3] + multiRows[1][3]).toBe(90);
    expect(multiRows[0][6]).toContain('shop=Lotus');
    expect(multiRows[0][6]).toContain('disc=10.00');

    // Two savings entries touching the same Goal aggregate into 1 cell update
    expect(compiled.goalUpdates).toHaveLength(1);
    expect(compiled.goalUpdates[0].goalName).toBe('เงินฉุกเฉิน');
    expect(compiled.goalUpdates[0].nextSaved).toBe(11500);
  });

  it('previews exact Before -> After wallet balances', () => {
    const queue = [
      {
        id: 'q1',
        kind: 'single',
        timestamp: '2026-12-23 09:00:00',
        sheetType: 'รายจ่าย',
        wallet: '📱 TrueMoney Wallet',
        mainCat: 'อาหาร',
        subCat: 'กาแฟ',
        amount: 100,
        note: '',
      },
      {
        id: 'q2',
        kind: 'transfer',
        timestamp: '2026-12-23 10:00:00',
        fromWallet: '🏦 กรุงไทย',
        toWallet: '📱 TrueMoney Wallet',
        amount: 300,
        note: '',
      },
    ];

    const preview = previewQueueBalanceImpact(
      queue,
      wallets,
      { '🏦 กรุงไทย': 5000, '📱 TrueMoney Wallet': 500, '🌸 ออมสิน': 2000 },
      7500
    );

    const ktb = preview.walletDiffs.find((w) => w.wallet === '🏦 กรุงไทย');
    const tmw = preview.walletDiffs.find((w) => w.wallet === '📱 TrueMoney Wallet');
    expect(ktb.after).toBe(4700);
    expect(ktb.delta).toBe(-300);
    expect(tmw.after).toBe(700); // 500 - 100 + 300
    expect(tmw.delta).toBe(200);
    expect(preview.netAfter).toBe(7400);
  });

  it('extracts and normalizes fenced Gemini JSON including multi-item receipts', () => {
    const rawReply = '```json\n{"items":[{"kind":"single","type":"รายจ่าย","wallet":"ทรูมันนี่","mainCat":"อาหาร","subCat":"กาแฟ","amount":65,"note":"ลาเต้","time":"08:30"},{"kind":"multi","type":"รายจ่าย","wallet":"กรุงไทย","shop":"7-11","discount":5,"items":[{"mainCat":"อาหาร","subCat":"เครื่องดื่ม","price":15,"note":"น้ำเปล่า"},{"mainCat":"อาหาร","subCat":"ขนม","price":35,"note":"เลย์"}]}]}\n```';
    const parsed = extractJsonFromAiReply(rawReply);
    const items = normalizeAiParsedItems(parsed, {
      wallets,
      categoryDict: {
        '💸 รายจ่าย': {
          'อาหาร/เครื่องดื่ม': ['กาแฟ/ของหวาน', 'อาหารมื้อหลัก', 'ขนม'],
        },
      },
      defaultWallet: '🏦 กรุงไทย',
      defaultDate: '2026-12-23',
      defaultTime: '12:00:00',
    });

    expect(items).toHaveLength(2);
    expect(items[0].wallet).toBe('📱 TrueMoney Wallet');
    expect(items[0].mainCat).toBe('อาหาร/เครื่องดื่ม');
    expect(items[0].subCat).toBe('กาแฟ/ของหวาน');
    expect(items[1].kind).toBe('multi');
    expect(items[1].shop).toBe('7-11');
    expect(items[1].discount).toBe(5);
    expect(items[1].items).toHaveLength(2);
  });

  it('parses Thai freeform text locally in demo/offline mode', () => {
    const items = parseBulkTextLocally(
      'เช้า กาแฟลาเต้ 65 ทรูมันนี่, เที่ยง ข้าวหมูกรอบ 70 กรุงไทย, ค่ารถไฟฟ้า 42',
      {
        wallets,
        categoryDict: {
          '💸 รายจ่าย': {
            'อาหาร/เครื่องดื่ม': ['กาแฟ/ของหวาน', 'อาหารมื้อหลัก'],
            เดินทาง: ['รถไฟฟ้า/ขนส่ง'],
          },
        },
        defaultWallet: '🏦 กรุงไทย',
        defaultDate: '2026-12-23',
        defaultTime: '12:00:00',
      }
    );

    expect(items).toHaveLength(3);
    expect(items[0].amount).toBe(65);
    expect(items[0].wallet).toBe('📱 TrueMoney Wallet');
    expect(items[0].timestamp).toBe('2026-12-23 08:30:00');
    expect(items[1].amount).toBe(70);
    expect(items[1].wallet).toBe('🏦 กรุงไทย');
    expect(items[2].amount).toBe(42);
    expect(items[2].mainCat).toBe('เดินทาง');
  });
});
