/**
 * Minimal Finance Pro — Google Apps Script Web App Bridge (`Code.gs`)
 *
 * Deploy directly inside your existing "Minimal Finance Pro" Google Sheet:
 *   Extensions -> Apps Script -> paste this file -> set Script Property `MFP_API_TOKEN`
 *   -> Deploy -> New deployment -> Web app (Execute as: Me, Who has access: Anyone).
 *
 * Security:
 *   - No Google Service Account keys are exposed to client JS.
 *   - Every request is authenticated with `MFP_API_TOKEN` stored in Script Properties.
 */

var SHEET_SCHEMAS = {
  main: {
    isFirstSheet: true,
    headers: ['วันที่', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน', 'รายละเอียด', 'กระเป๋า', 'รหัสบิล'],
    asRaw2D: true,
  },
  quickAdds: {
    title: 'QuickAdds',
    headers: ['ชื่อปุ่ม', 'ประเภท', 'หมวดหมู่', 'จำนวนเงิน'],
  },
  categories: {
    title: 'Categories',
    headers: ['ประเภท', 'หมวดหมู่หลัก', 'หมวดหมู่ย่อย'],
  },
  loans: {
    title: 'Loans',
    headers: [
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
    asRaw2D: true,
  },
  cycles: {
    title: 'Cycles',
    headers: ['ชื่อรอบบัญชี', 'เริ่มต้น', 'สิ้นสุด', 'สถานะ', 'ยอดยกมา', 'เงินจริงกรุงไทย'],
  },
  receivables: {
    title: 'Receivables',
    headers: ['ID', 'ชื่อคนติดเงิน', 'รายการ/รายละเอียด', 'จำนวนเงิน', 'กระเป๋าที่จ่าย', 'วันที่สร้าง', 'สถานะ', 'วันที่คืน'],
  },
  goals: {
    title: 'Goals',
    headers: ['ไอคอน', 'ชื่อเป้าหมาย', 'เป้าหมาย (บาท)', 'สะสมแล้ว (บาท)', 'ความสำคัญ'],
  },
  wallets: {
    title: 'Wallets',
    headers: ['ชื่อกระเป๋า'],
  },
  budgets: {
    title: 'Budgets',
    headers: ['หมวดหมู่เป้าหมาย', 'งบประมาณ (บาท)'],
  },
};

function jsonResponse(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function getSpreadsheet(spreadsheetName) {
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;

  var targetName = spreadsheetName || 'Minimal Finance Pro';
  var files = DriveApp.getFilesByName(targetName);
  if (files.hasNext()) {
    return SpreadsheetApp.open(files.next());
  }
  throw new Error('Spreadsheet "' + targetName + '" not found.');
}

function ensureWorksheet(ss, sheetKey) {
  var schema = SHEET_SCHEMAS[sheetKey];
  if (!schema) throw new Error('Unknown sheetKey: ' + sheetKey);

  var sheet;
  if (schema.isFirstSheet) {
    sheet = ss.getSheets()[0];
    // Safely ensure col 7 header 'รหัสบิล' without touching existing rows
    if (sheet.getLastRow() >= 1) {
      var firstHeader = String(sheet.getRange(1, 1).getValue()).trim();
      if (firstHeader === 'วันที่') {
        if (sheet.getMaxColumns() < 7) {
          sheet.insertColumnsAfter(sheet.getMaxColumns(), 7 - sheet.getMaxColumns());
        }
        if (String(sheet.getRange(1, 7).getValue()).trim() !== 'รหัสบิล') {
          sheet.getRange(1, 7).setValue('รหัสบิล');
        }
      }
    } else {
      sheet.appendRow(schema.headers);
    }
    return sheet;
  }

  sheet = ss.getSheetByName(schema.title);
  if (!sheet) {
    sheet = ss.insertSheet(schema.title);
    sheet.appendRow(schema.headers);
    return sheet;
  }

  // Upgrade Loans (9 cols) or Goals (5 cols) headers safely
  var neededCols = schema.headers.length;
  if (sheet.getMaxColumns() < neededCols) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), neededCols - sheet.getMaxColumns());
  }
  var existingHeaders =
    sheet.getLastRow() >= 1
      ? sheet.getRange(1, 1, 1, neededCols).getValues()[0]
      : [];
  for (var i = 0; i < neededCols; i++) {
    if (String(existingHeaders[i] || '').trim() === '') {
      sheet.getRange(1, i + 1).setValue(schema.headers[i]);
    }
  }
  return sheet;
}

function readSheetData(ss, sheetKey) {
  var schema = SHEET_SCHEMAS[sheetKey];
  var sheet = ensureWorksheet(ss, sheetKey);
  var lastRow = sheet.getLastRow();
  var lastCol = Math.max(sheet.getLastColumn(), schema.headers.length);
  if (lastRow === 0) return schema.asRaw2D ? [schema.headers] : [];

  var raw = sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
  if (schema.asRaw2D) {
    return raw;
  }

  if (raw.length <= 1) return [];
  var headers = raw[0];
  var records = [];
  for (var r = 1; r < raw.length; r++) {
    var row = raw[r];
    var hasValue = row.some(function (cell) {
      return String(cell).trim() !== '';
    });
    if (!hasValue) continue;
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      var key = String(headers[c] || schema.headers[c] || '').trim();
      if (key) obj[key] = row[c];
    }
    records.push(obj);
  }
  return records;
}

function validateToken(token) {
  var expected = PropertiesService.getScriptProperties().getProperty('MFP_API_TOKEN');
  if (!expected) {
    throw new Error('Server misconfigured: set Script Property MFP_API_TOKEN first.');
  }
  if (!token || String(token).trim() !== String(expected).trim()) {
    throw new Error('Unauthorized: invalid API token.');
  }
}

function doGet() {
  return jsonResponse({
    ok: true,
    service: 'Minimal Finance Pro Apps Script Bridge',
    message: 'Use POST requests with JSON payload and token.',
  });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var bodyStr = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var req = JSON.parse(bodyStr);
    validateToken(req.token);

    var action = req.action;
    var ss = getSpreadsheet(req.spreadsheetName);

    if (action === 'ping') {
      return jsonResponse({
        ok: true,
        spreadsheetName: ss.getName(),
        spreadsheetId: ss.getId(),
      });
    }

    if (action === 'fetchAll') {
      var keys = Array.isArray(req.sheets) && req.sheets.length > 0
        ? req.sheets
        : Object.keys(SHEET_SCHEMAS);
      var out = {};
      keys.forEach(function (k) {
        if (SHEET_SCHEMAS[k]) {
          out[k] = readSheetData(ss, k);
        }
      });
      return jsonResponse({ ok: true, data: out });
    }

    // Mutating operations acquire script lock to prevent concurrent overwrite races
    lock.waitLock(15000);

    if (action === 'appendRows') {
      var sheet = ensureWorksheet(ss, req.sheetKey);
      var rows = req.rows || [];
      if (rows.length > 0) {
        var startRow = sheet.getLastRow() + 1;
        var numCols = rows[0].length;
        sheet.getRange(startRow, 1, rows.length, numCols).setValues(rows);
      }
      return jsonResponse({ ok: true, appended: rows.length });
    }

    if (action === 'updateCell') {
      var targetSheet = ensureWorksheet(ss, req.sheetKey);
      targetSheet.getRange(Number(req.row), Number(req.col)).setValue(req.value);
      return jsonResponse({ ok: true });
    }

    if (action === 'replaceSheet') {
      var repSheet = ensureWorksheet(ss, req.sheetKey);
      var rows2d = req.rows || [];
      repSheet.clearContents();
      if (rows2d.length > 0 && rows2d[0].length > 0) {
        repSheet.getRange(1, 1, rows2d.length, rows2d[0].length).setValues(rows2d);
      }
      return jsonResponse({ ok: true, rows: rows2d.length });
    }

    return jsonResponse({ ok: false, error: 'Unsupported action: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: err && err.message ? err.message : String(err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (e2) {}
  }
}
