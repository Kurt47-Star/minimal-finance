/**
 * Minimal Finance Pro — Optional Self-Hosted Node.js Service Account Proxy (`server.js`)
 *
 * Implements the exact same POST JSON contract as `bridge/google-apps-script/Code.gs`,
 * keeping Google Service Account credentials strictly on the server via `.env`.
 */

import fs from 'node:fs';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { google } from 'googleapis';

dotenv.config();

const PORT = Number(process.env.PORT || 8787);
const API_TOKEN = String(process.env.MFP_API_TOKEN || '').trim();
const SPREADSHEET_ID = String(process.env.SPREADSHEET_ID || '').trim();
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';

const SHEET_SCHEMAS = {
  main: { isFirstSheet: true, asRaw2D: true, headers: ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'] },
  quickAdds: { title: 'QuickAdds', headers: ['ชื่อปุ่ม', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน'] },
  categories: { title: 'Categories', headers: ['ประเภท', 'หมวดหมู่หลัก', 'หมวดหมู่ย่อย'] },
  loans: {
    title: 'Loans',
    asRaw2D: true,
    headers: ['เงินต้น', 'อัตราดอกเบี้ยปี', 'ระยะเวลาเดือน', 'งวดที่จ่ายแล้ว', 'เดือนปีที่จ่ายล่าสุด', 'ชื่อสัญญา', 'แหล่งเงิน (Goal)', 'กระเป๋าที่รับเงิน', 'สถานะ'],
  },
  cycles: { title: 'Cycles', headers: ['ชื่อรอบบัญชี', 'เริ่มต้น', 'สิ้นสุด', 'สถานะ', 'ยอดยกมา', 'เงินจริงกรุงไทย'] },
  receivables: { title: 'Receivables', headers: ['ID', 'ชื่อคนติดเงิน', 'รายการ/รายละเอียด', 'จำนวนเงิน', 'กระเป๋าที่จ่าย', 'วันที่สร้าง', 'สถานะ', 'วันที่คืน'] },
  goals: { title: 'Goals', headers: ['ไอคอน', 'ชื่อเป้าหมาย', 'เป้าหมาย (บาท)', 'สะสมแล้ว (บาท)', 'ความสำคัญ'] },
  wallets: { title: 'Wallets', headers: ['ชื่อกระเป๋า'] },
  budgets: { title: 'Budgets', headers: ['หมวดหมู่เป้าหมาย', 'งบประมาณ (บาท)'] },
};

function getGoogleAuth() {
  const scopes = ['https://www.googleapis.com/auth/spreadsheets'];
  if (process.env.GOOGLE_CREDENTIALS_JSON) {
    const credentials = JSON.parse(process.env.GOOGLE_CREDENTIALS_JSON);
    return new google.auth.GoogleAuth({ credentials, scopes });
  }
  const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (keyFile && fs.existsSync(keyFile)) {
    return new google.auth.GoogleAuth({ keyFile, scopes });
  }
  throw new Error('Set GOOGLE_CREDENTIALS_JSON or GOOGLE_APPLICATION_CREDENTIALS in .env');
}

function colIndexToA1(col) {
  let n = col;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

async function getSheetTitles(sheetsApi) {
  const meta = await sheetsApi.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
  const list = meta.data.sheets || [];
  return {
    spreadsheetTitle: meta.data.properties?.title || 'Minimal Finance Pro',
    firstTitle: list[0]?.properties?.title || 'Sheet1',
    titles: new Set(list.map((s) => s.properties?.title)),
  };
}

async function resolveSheetTitle(sheetsApi, sheetKey, metaInfo) {
  const schema = SHEET_SCHEMAS[sheetKey];
  if (!schema) throw new Error(`Unknown sheetKey: ${sheetKey}`);
  if (schema.isFirstSheet) return metaInfo.firstTitle;

  if (!metaInfo.titles.has(schema.title)) {
    await sheetsApi.spreadsheets.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      requestBody: {
        requests: [{ addSheet: { properties: { title: schema.title } } }],
      },
    });
    await sheetsApi.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${schema.title}'!A1`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [schema.headers] },
    });
    metaInfo.titles.add(schema.title);
  }
  return schema.title;
}

function rowsToRecords(rows, fallbackHeaders) {
  if (!rows || rows.length <= 1) return [];
  const headers = rows[0].map((h) => String(h || '').trim());
  const out = [];
  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (!r.some((c) => String(c || '').trim() !== '')) continue;
    const obj = {};
    for (let c = 0; c < Math.max(headers.length, fallbackHeaders.length); c += 1) {
      const k = headers[c] || fallbackHeaders[c];
      if (k) obj[k] = r[c] ?? '';
    }
    out.push(obj);
  }
  return out;
}

const app = express();
app.use(cors({ origin: ALLOWED_ORIGIN }));
// Accept both application/json and text/plain (matching Apps Script CORS-safe client requests)
app.use(express.text({ type: ['text/plain', 'application/json'], limit: '5mb' }));

app.post('/api/sheets', async (req, res) => {
  try {
    const payload = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};

    if (!API_TOKEN) {
      return res.status(500).json({ ok: false, error: 'Server missing MFP_API_TOKEN in .env' });
    }
    if (String(payload.token || '').trim() !== API_TOKEN) {
      return res.status(401).json({ ok: false, error: 'Unauthorized: invalid API token' });
    }
    if (!SPREADSHEET_ID) {
      return res.status(500).json({ ok: false, error: 'Server missing SPREADSHEET_ID in .env' });
    }

    const auth = getGoogleAuth();
    const sheetsApi = google.sheets({ version: 'v4', auth });
    const metaInfo = await getSheetTitles(sheetsApi);
    const { action } = payload;

    if (action === 'ping') {
      return res.json({
        ok: true,
        spreadsheetName: metaInfo.spreadsheetTitle,
        spreadsheetId: SPREADSHEET_ID,
      });
    }

    if (action === 'fetchAll') {
      const keys =
        Array.isArray(payload.sheets) && payload.sheets.length > 0
          ? payload.sheets
          : Object.keys(SHEET_SCHEMAS);

      const resolvedTitles = [];
      for (const k of keys) {
        resolvedTitles.push({ key: k, title: await resolveSheetTitle(sheetsApi, k, metaInfo) });
      }

      const batch = await sheetsApi.spreadsheets.values.batchGet({
        spreadsheetId: SPREADSHEET_ID,
        ranges: resolvedTitles.map((r) => `'${r.title}'`),
      });

      const data = {};
      const valueRanges = batch.data.valueRanges || [];
      resolvedTitles.forEach((item, idx) => {
        const schema = SHEET_SCHEMAS[item.key];
        const rows = valueRanges[idx]?.values || [];
        data[item.key] = schema.asRaw2D ? rows : rowsToRecords(rows, schema.headers);
      });

      return res.json({ ok: true, data });
    }

    if (action === 'appendRows') {
      const title = await resolveSheetTitle(sheetsApi, payload.sheetKey, metaInfo);
      const rows = payload.rows || [];
      if (rows.length > 0) {
        await sheetsApi.spreadsheets.values.append({
          spreadsheetId: SPREADSHEET_ID,
          range: `'${title}'!A1`,
          valueInputOption: 'USER_ENTERED',
          insertDataOption: 'INSERT_ROWS',
          requestBody: { values: rows },
        });
      }
      return res.json({ ok: true, appended: rows.length });
    }

    if (action === 'updateCell') {
      const title = await resolveSheetTitle(sheetsApi, payload.sheetKey, metaInfo);
      const cell = `${colIndexToA1(Number(payload.col))}${Number(payload.row)}`;
      await sheetsApi.spreadsheets.values.update({
        spreadsheetId: SPREADSHEET_ID,
        range: `'${title}'!${cell}`,
        valueInputOption: 'USER_ENTERED',
        requestBody: { values: [[payload.value]] },
      });
      return res.json({ ok: true });
    }

    if (action === 'replaceSheet') {
      const title = await resolveSheetTitle(sheetsApi, payload.sheetKey, metaInfo);
      await sheetsApi.spreadsheets.values.clear({
        spreadsheetId: SPREADSHEET_ID,
        range: `'${title}'`,
      });
      const rows = payload.rows || [];
      if (rows.length > 0) {
        await sheetsApi.spreadsheets.values.update({
          spreadsheetId: SPREADSHEET_ID,
          range: `'${title}'!A1`,
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: rows },
        });
      }
      return res.json({ ok: true, rows: rows.length });
    }

    return res.status(400).json({ ok: false, error: `Unsupported action: ${action}` });
  } catch (err) {
    console.error('[MFP Proxy Error]', err);
    return res.status(500).json({ ok: false, error: err.message || 'Internal proxy error' });
  }
});

app.listen(PORT, () => {
  console.log(`Minimal Finance Pro Proxy running on http://localhost:${PORT}/api/sheets`);
});
