/**
 * Google Sheets Integration Layer (`sheetsClient.js`)
 *
 * Security: Zero Google Service Account credentials exist in client code.
 * Connects to EITHER:
 *   1. Google Apps Script Web App (`bridge/google-apps-script/Code.gs`)
 *   2. Self-hosted Node.js Express proxy (`bridge/node-proxy/server.js`)
 *   3. Built-in localStorage Demo Sandbox when no bridge URL is configured
 *
 * Features:
 *   - Per-sheet TTL cache (60s transactional, 3600s Categories/QuickAdds)
 *   - Exponential-backoff retry on transient network/5xx errors
 *   - Selective cache invalidation & manual Clear Cache
 */

import { createInitialMockSheets } from './mockData.js';
import {
  buildAiBulkParseRequest,
  extractJsonFromAiReply,
  normalizeAiParsedItems,
  parseBulkTextLocally,
} from '../services/oneWriteQueue.js';

const STORAGE_CONFIG_KEY = 'mfp_bridge_config_v1';
const STORAGE_MOCK_DB_KEY = 'mfp_demo_db_v1';

export const SHEET_TTL_MS = {
  main: 60 * 1000,
  quickAdds: 3600 * 1000,
  categories: 3600 * 1000,
  loans: 60 * 1000,
  cycles: 60 * 1000,
  receivables: 60 * 1000,
  goals: 60 * 1000,
  wallets: 60 * 1000,
  budgets: 60 * 1000,
};

export const SHEET_HEADERS = {
  main: ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
  quickAdds: ['ชื่อปุ่ม', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน'],
  categories: ['ประเภท', 'หมวดหมู่หลัก', 'หมวดหมู่ย่อย'],
  loans: [
    'เงินต้น',
    'อัตราดอกเบี้ยปี',
    'ระยะเวลาเดือน',
    'งวดที่จ่ายแล้ว',
    'เดือนปีที่จ่ายล่าสุด',
    'ชื่อสัญญา',
    'แหล่งเงิน (Goal)',
    'กระเป๋าที่รับเงิน',
    'สถานะ',
  ],
  cycles: ['ชื่อรอบบัญชี', 'เริ่มต้น', 'สิ้นสุด', 'สถานะ', 'ยอดยกมา', 'เงินจริงกรุงไทย'],
  receivables: ['ID', 'ชื่อคนติดเงิน', 'รายการ/รายละเอียด', 'จำนวนเงิน', 'กระเป๋าที่จ่าย', 'วันที่สร้าง', 'สถานะ', 'วันที่คืน'],
  goals: ['ไอคอน', 'ชื่อเป้าหมาย', 'เป้าหมาย (บาท)', 'สะสมแล้ว (บาท)', 'ความสำคัญ'],
  wallets: ['ชื่อกระเป๋า'],
  budgets: ['หมวดหมู่เป้าหมาย', 'งบประมาณ (บาท)'],
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function recordsToRows(headers, records) {
  return [
    [...headers],
    ...(records || []).map((rec) => headers.map((h) => rec[h] ?? '')),
  ];
}

function rowsToRecords(headers, rows) {
  if (!Array.isArray(rows) || rows.length <= 1) return [];
  const headerRow = rows[0].map((h) => String(h ?? '').trim());
  const keys = headerRow.some(Boolean) ? headerRow : headers;
  const out = [];
  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (!Array.isArray(r) || !r.some((c) => String(c ?? '').trim() !== '')) continue;
    const obj = {};
    keys.forEach((k, idx) => {
      obj[k] = r[idx] ?? '';
    });
    out.push(obj);
  }
  return out;
}

class SheetsClient {
  constructor() {
    this.cache = new Map();
    this.config = this.loadConfig();
  }

  loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          mode: parsed.mode || (parsed.endpointUrl ? 'bridge' : 'demo'),
          endpointUrl: String(parsed.endpointUrl || '').trim(),
          apiToken: String(parsed.apiToken || '').trim(),
          spreadsheetName: String(parsed.spreadsheetName || 'Minimal Finance Pro').trim(),
        };
      }
    } catch {
      // Ignore storage error in restricted contexts
    }
    return {
      mode: 'demo',
      endpointUrl: '',
      apiToken: '',
      spreadsheetName: 'Minimal Finance Pro',
    };
  }

  saveConfig(nextConfig) {
    this.config = {
      mode: nextConfig.mode === 'bridge' && nextConfig.endpointUrl ? 'bridge' : 'demo',
      endpointUrl: String(nextConfig.endpointUrl || '').trim(),
      apiToken: String(nextConfig.apiToken || '').trim(),
      spreadsheetName: String(nextConfig.spreadsheetName || 'Minimal Finance Pro').trim(),
    };
    try {
      localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(this.config));
    } catch {
      // ignore
    }
    this.clearCache();
    return this.config;
  }

  getConfig() {
    return { ...this.config };
  }

  isDemoMode() {
    return this.config.mode !== 'bridge' || !this.config.endpointUrl;
  }

  clearCache(sheetKeys = null) {
    if (!sheetKeys) {
      this.cache.clear();
      return;
    }
    for (const key of sheetKeys) {
      this.cache.delete(key);
    }
  }

  // --- Demo Sandbox Persistence ---
  loadDemoDb() {
    try {
      const raw = localStorage.getItem(STORAGE_MOCK_DB_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    const initial = createInitialMockSheets();
    this.saveDemoDb(initial);
    return initial;
  }

  saveDemoDb(db) {
    try {
      localStorage.setItem(STORAGE_MOCK_DB_KEY, JSON.stringify(db));
    } catch {
      // ignore
    }
  }

  resetDemoDb() {
    const fresh = createInitialMockSheets();
    this.saveDemoDb(fresh);
    this.clearCache();
    return fresh;
  }

  // --- Remote Bridge Transport with Retry ---
  async callBridge(payload, { retries = 3 } = {}) {
    const { endpointUrl, apiToken, spreadsheetName } = this.config;
    if (!endpointUrl) {
      throw new Error('ยังไม่ได้ตั้งค่า Endpoint URL ของ Google Apps Script หรือ Node Proxy');
    }

    const body = JSON.stringify({
      token: apiToken,
      spreadsheetName,
      ...payload,
    });

    let lastError = null;
    for (let attempt = 0; attempt < retries; attempt += 1) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 20000);
      try {
        // Use text/plain;charset=utf-8 so Google Apps Script Web Apps do not fail CORS preflight
        const res = await fetch(endpointUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'text/plain;charset=utf-8',
          },
          body,
          signal: controller.signal,
          redirect: 'follow',
        });
        clearTimeout(timeoutId);

        if (!res.ok) {
          const text = await res.text().catch(() => '');
          const err = new Error(`HTTP ${res.status}: ${text || res.statusText}`);
          if (res.status >= 500 || res.status === 429) {
            throw err;
          }
          throw Object.assign(err, { fatal: true });
        }

        const data = await res.json();
        if (data && data.ok === false) {
          throw Object.assign(new Error(data.error || 'Sheets bridge returned error'), {
            fatal: true,
          });
        }
        return data;
      } catch (err) {
        clearTimeout(timeoutId);
        lastError = err;
        if (err.fatal || attempt === retries - 1) {
          throw err;
        }
        await sleep(450 * Math.pow(2, attempt));
      }
    }
    throw lastError;
  }

  /**
   * Test live connection without mutating data.
   */
  async testConnection(endpointUrl, apiToken, spreadsheetName = 'Minimal Finance Pro') {
    const prev = this.getConfig();
    this.config = { mode: 'bridge', endpointUrl, apiToken, spreadsheetName };
    try {
      const res = await this.callBridge({ action: 'ping' }, { retries: 1 });
      return { ok: true, info: res };
    } finally {
      this.config = prev;
    }
  }

  /**
   * Fetch all 9 sheets (batched in 1 round-trip when live, honoring per-sheet TTL cache).
   */
  async fetchAll({ forceRefresh = false } = {}) {
    if (forceRefresh) this.clearCache();

    const now = Date.now();
    const allKeys = Object.keys(SHEET_TTL_MS);
    const staleKeys = allKeys.filter((key) => {
      const hit = this.cache.get(key);
      return !hit || now - hit.ts > SHEET_TTL_MS[key];
    });

    if (staleKeys.length === 0) {
      return Object.fromEntries(allKeys.map((k) => [k, this.cache.get(k).data]));
    }

    if (this.isDemoMode()) {
      const db = this.loadDemoDb();
      for (const k of allKeys) {
        this.cache.set(k, { ts: now, data: structuredClone(db[k]) });
      }
      return Object.fromEntries(allKeys.map((k) => [k, this.cache.get(k).data]));
    }

    const response = await this.callBridge({
      action: 'fetchAll',
      sheets: staleKeys,
    });

    const payload = response.data || response;
    for (const k of staleKeys) {
      if (payload[k] !== undefined) {
        this.cache.set(k, { ts: now, data: payload[k] });
      }
    }

    return Object.fromEntries(allKeys.map((k) => [k, this.cache.get(k)?.data ?? []]));
  }

  /**
   * Append one or more rows (array of arrays) to a worksheet.
   */
  async appendRows(sheetKey, rows) {
    if (!Array.isArray(rows) || rows.length === 0) return;

    if (this.isDemoMode()) {
      const db = this.loadDemoDb();
      if (sheetKey === 'main' || sheetKey === 'loans') {
        db[sheetKey].push(...rows);
      } else {
        const headers = SHEET_HEADERS[sheetKey];
        for (const r of rows) {
          const obj = {};
          headers.forEach((h, idx) => {
            obj[h] = r[idx] ?? '';
          });
          db[sheetKey].push(obj);
        }
      }
      this.saveDemoDb(db);
      this.clearCache([sheetKey]);
      return;
    }

    await this.callBridge({
      action: 'appendRows',
      sheetKey,
      rows,
    });
    this.clearCache([sheetKey]);
  }

  /**
   * Update a single cell (1-based row and col).
   */
  async updateCell(sheetKey, row, col, value) {
    if (this.isDemoMode()) {
      const db = this.loadDemoDb();
      if (sheetKey === 'main' || sheetKey === 'loans') {
        const idx = row - 1;
        if (db[sheetKey][idx]) {
          while (db[sheetKey][idx].length < col) db[sheetKey][idx].push('');
          db[sheetKey][idx][col - 1] = value;
        }
      } else {
        const headers = SHEET_HEADERS[sheetKey];
        const recIdx = row - 2;
        if (db[sheetKey][recIdx] && headers[col - 1]) {
          db[sheetKey][recIdx][headers[col - 1]] = value;
        }
      }
      this.saveDemoDb(db);
      this.clearCache([sheetKey]);
      return;
    }

    await this.callBridge({
      action: 'updateCell',
      sheetKey,
      row,
      col,
      value,
    });
    this.clearCache([sheetKey]);
  }

  /**
   * Replace an entire worksheet with a 2D array (row 0 = headers).
   * Used by Settings editors (Wallets, Categories, QuickAdds, Budgets, Goals, Loans, Raw Data).
   */
  async replaceSheet(sheetKey, rows2d) {
    if (this.isDemoMode()) {
      const db = this.loadDemoDb();
      if (sheetKey === 'main' || sheetKey === 'loans') {
        db[sheetKey] = rows2d;
      } else {
        db[sheetKey] = rowsToRecords(SHEET_HEADERS[sheetKey], rows2d);
      }
      this.saveDemoDb(db);
      this.clearCache([sheetKey]);
      return;
    }

    await this.callBridge({
      action: 'replaceSheet',
      sheetKey,
      rows: rows2d,
    });
    this.clearCache([sheetKey]);
  }

  /**
   * Ask the AI Finance Assistant via the Apps Script bridge (keeps GEMINI_API_KEY strictly server-side).
   */
  async askAI({ prompt, summaryContext }) {
    if (this.isDemoMode()) {
      const s = summaryContext || {};
      const topCat = s.topCategories?.[0];
      const over = s.budgets?.filter((b) => b.status === 'over') || [];
      const lines = [
        `📊 **สรุปตัวอย่าง (Demo Mode)** — รอบ **${s.cycleName || 'ปัจจุบัน'}**`,
        `- รายรับ: ฿${Number(s.income || 0).toLocaleString('en-US')} | รายจ่าย: ฿${Number(s.expenses || 0).toLocaleString('en-US')} | ออม+ลงทุน: ${s.wealthRate ?? 0}%`,
        topCat
          ? `- หมวดที่ใช้จ่ายมากสุด: **${topCat.category}** (฿${Number(topCat.total || 0).toLocaleString('en-US')}, ${topCat.sharePct}%)`
          : '- ยังไม่มีข้อมูลหมวดรายจ่าย',
        over.length > 0
          ? `- ⚠️ มี ${over.length} หมวดที่เกินงบ: ${over.map((b) => b.category).join(', ')}`
          : '- ✅ ทุกหมวดงบประมาณยังอยู่ในเกณฑ์ดี',
        '',
        '💡 *เชื่อมต่อ Live Google Sheets ที่ตั้งค่า `GEMINI_API_KEY` ใน Apps Script เพื่อใช้ Gemini วิเคราะห์จริง*',
      ];
      return { ok: true, model: 'demo-local', answer: lines.join('\n') };
    }

    return this.callBridge(
      {
        action: 'askAI',
        prompt,
        summaryContext,
      },
      { retries: 1 }
    );
  }

  /**
   * Patch in-memory TTL cache after a successful optimistic write so we avoid
   * triggering an extra 9-sheet fetchAll round-trip.
   */
  patchCache({ appends = [], cellUpdates = [] } = {}) {
    const now = Date.now();
    for (const entry of appends) {
      if (!entry?.sheetKey || !Array.isArray(entry.rows) || entry.rows.length === 0) continue;
      const hit = this.cache.get(entry.sheetKey);
      if (!hit || !Array.isArray(hit.data)) continue;
      if (entry.sheetKey === 'main' || entry.sheetKey === 'loans') {
        hit.data = [...hit.data, ...entry.rows];
      } else {
        const headers = SHEET_HEADERS[entry.sheetKey] || [];
        const newRecs = entry.rows.map((r) => {
          const obj = {};
          headers.forEach((h, idx) => {
            obj[h] = r[idx] ?? '';
          });
          return obj;
        });
        hit.data = [...hit.data, ...newRecs];
      }
      hit.ts = now;
    }

    for (const upd of cellUpdates) {
      if (!upd?.sheetKey) continue;
      const hit = this.cache.get(upd.sheetKey);
      if (!hit || !Array.isArray(hit.data)) continue;
      if (upd.sheetKey === 'main' || upd.sheetKey === 'loans') {
        const idx = Number(upd.row) - 1;
        if (hit.data[idx]) {
          const rowCopy = [...hit.data[idx]];
          while (rowCopy.length < upd.col) rowCopy.push('');
          rowCopy[upd.col - 1] = upd.value;
          hit.data[idx] = rowCopy;
        }
      } else {
        const headers = SHEET_HEADERS[upd.sheetKey] || [];
        const recIdx = Number(upd.row) - 2;
        if (hit.data[recIdx] && headers[upd.col - 1]) {
          hit.data[recIdx] = { ...hit.data[recIdx], [headers[upd.col - 1]]: upd.value };
        }
      }
      hit.ts = now;
    }
  }

  /**
   * Commit multiple sheet appends and/or cell updates in ONE atomic request.
   * - If there are no cellUpdates and only 1 sheet append, uses `appendRows` directly
   *   so existing Apps Script deployments work without needing a redeploy.
   * - If cellUpdates exist, tries `batchCommit` first and falls back smoothly if an older
   *   Apps Script deployment doesn't have `batchCommit` yet.
   */
  async batchCommit({ appends = [], cellUpdates = [] } = {}) {
    const cleanAppends = appends.filter((a) => a?.sheetKey && Array.isArray(a.rows) && a.rows.length > 0);
    const cleanUpdates = cellUpdates.filter((u) => u?.sheetKey && Number(u.row) > 0 && Number(u.col) > 0);

    if (cleanAppends.length === 0 && cleanUpdates.length === 0) {
      return { ok: true, usedFallback: false };
    }

    if (this.isDemoMode()) {
      const db = this.loadDemoDb();
      for (const entry of cleanAppends) {
        if (entry.sheetKey === 'main' || entry.sheetKey === 'loans') {
          db[entry.sheetKey].push(...entry.rows);
        } else {
          const headers = SHEET_HEADERS[entry.sheetKey] || [];
          for (const r of entry.rows) {
            const obj = {};
            headers.forEach((h, idx) => {
              obj[h] = r[idx] ?? '';
            });
            db[entry.sheetKey].push(obj);
          }
        }
      }
      for (const upd of cleanUpdates) {
        if (upd.sheetKey === 'main' || upd.sheetKey === 'loans') {
          const idx = upd.row - 1;
          if (db[upd.sheetKey][idx]) {
            while (db[upd.sheetKey][idx].length < upd.col) db[upd.sheetKey][idx].push('');
            db[upd.sheetKey][idx][upd.col - 1] = upd.value;
          }
        } else {
          const headers = SHEET_HEADERS[upd.sheetKey] || [];
          const recIdx = upd.row - 2;
          if (db[upd.sheetKey][recIdx] && headers[upd.col - 1]) {
            db[upd.sheetKey][recIdx][headers[upd.col - 1]] = upd.value;
          }
        }
      }
      this.saveDemoDb(db);
      this.patchCache({ appends: cleanAppends, cellUpdates: cleanUpdates });
      return { ok: true, usedFallback: false };
    }

    // Fast path: 1 sheet append and 0 cell updates -> standard `appendRows` (1 HTTP request, zero redeploy)
    if (cleanUpdates.length === 0 && cleanAppends.length === 1) {
      await this.callBridge({
        action: 'appendRows',
        sheetKey: cleanAppends[0].sheetKey,
        rows: cleanAppends[0].rows,
      });
      this.patchCache({ appends: cleanAppends });
      return { ok: true, usedFallback: false };
    }

    // Full atomic batch path (appends + Goal cell updates in 1 HTTP request)
    try {
      await this.callBridge({
        action: 'batchCommit',
        appends: cleanAppends,
        cellUpdates: cleanUpdates,
      });
      this.patchCache({ appends: cleanAppends, cellUpdates: cleanUpdates });
      return { ok: true, usedFallback: false };
    } catch (err) {
      const msg = String(err?.message || '');
      if (!msg.includes('Unsupported action')) {
        throw err;
      }
      // Graceful fallback for older Apps Script deployments without `batchCommit`
      for (const entry of cleanAppends) {
        await this.callBridge({
          action: 'appendRows',
          sheetKey: entry.sheetKey,
          rows: entry.rows,
        });
      }
      for (const upd of cleanUpdates) {
        await this.callBridge({
          action: 'updateCell',
          sheetKey: upd.sheetKey,
          row: upd.row,
          col: upd.col,
          value: upd.value,
        });
      }
      this.patchCache({ appends: cleanAppends, cellUpdates: cleanUpdates });
      return { ok: true, usedFallback: true };
    }
  }

  /**
   * Parse freeform Thai/English text into structured One Write queue entries using Gemini AI
   * (with local parser fallback in Demo Mode).
   */
  async parseBulkTransactionsAI({
    text,
    wallets = [],
    categoryDict = {},
    todayDate = '',
    nowTime = '12:00:00',
    defaultWallet = '',
  }) {
    if (this.isDemoMode()) {
      const items = parseBulkTextLocally(text, {
        wallets,
        categoryDict,
        defaultWallet,
        defaultDate: todayDate,
        defaultTime: nowTime,
      });
      return { ok: true, model: 'demo-local-parser', items };
    }

    const { prompt, summaryContext } = buildAiBulkParseRequest({
      text,
      wallets,
      categoryDict,
      todayDate,
      nowTime,
      defaultWallet,
    });

    const res = await this.askAI({ prompt, summaryContext });
    const parsedJson = extractJsonFromAiReply(res?.answer || '');
    const items = normalizeAiParsedItems(parsedJson, {
      wallets,
      categoryDict,
      defaultWallet,
      defaultDate: todayDate,
      defaultTime: nowTime,
    });

    if (items.length === 0) {
      // Fallback to local parser if Gemini returned unexpected format
      const fallbackItems = parseBulkTextLocally(text, {
        wallets,
        categoryDict,
        defaultWallet,
        defaultDate: todayDate,
        defaultTime: nowTime,
      });
      if (fallbackItems.length > 0) {
        return { ok: true, model: `${res?.model || 'gemini'} (fallback)`, items: fallbackItems };
      }
      throw new Error('AI ไม่พบรายการที่มีจำนวนเงินชัดเจน ลองพิมพ์ เช่น "กาแฟ 65 ทรูมันนี่, ข้าวเที่ยง 70 กรุงไทย"');
    }

    return { ok: true, model: res?.model || 'gemini', items };
  }

  /**
   * Helper to convert record arrays into 2D rows with canonical headers.
   */
  toSheetRows(sheetKey, records) {
    return recordsToRows(SHEET_HEADERS[sheetKey], records);
  }
}

export const sheetsClient = new SheetsClient();
