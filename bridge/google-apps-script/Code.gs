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

    if (action === 'askAI') {
      var geminiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
      if (!geminiKey) {
        return jsonResponse({
          ok: false,
          error: 'ยังไม่ได้ตั้งค่า GEMINI_API_KEY ใน Script Properties ของ Apps Script',
        });
      }
      var model =
        PropertiesService.getScriptProperties().getProperty('GEMINI_MODEL') ||
        'gemini-3.5-flash-lite';
      var promptText = String(req.prompt || '').trim();
      var summaryContext = req.summaryContext ? JSON.stringify(req.summaryContext, null, 2) : '{}';
      if (!promptText) {
        return jsonResponse({ ok: false, error: 'กรุณาระบุคำถามที่ต้องการให้ AI วิเคราะห์' });
      }

      var systemInstruction =
        'คุณคือผู้ช่วยวิเคราะห์การเงินส่วนบุคคลประจำแอป "Minimal Finance Pro" ' +
        'ตอบเป็นภาษาไทยที่สุภาพ กระชับ อ่านง่าย ใช้หัวข้อสั้นๆ หรือ bullet points พร้อมตัวเลขชัดเจน (สกุลบาท ฿) ' +
        'ให้คำแนะนำที่ทำได้จริงโดยอิงจากข้อมูลสรุปรอบบัญชีที่ส่งให้เท่านั้น ห้ามแต่งตัวเลขขึ้นมาเอง';

      var fullPrompt =
        systemInstruction +
        '\n\n=== ข้อมูลสรุปการเงินรอบบัญชี (ไม่มีข้อมูลระบุตัวตน) ===\n' +
        summaryContext +
        '\n\n=== คำถามจากผู้ใช้ ===\n' +
        promptText;

      var apiUrl =
        'https://generativelanguage.googleapis.com/v1beta/models/' +
        encodeURIComponent(model) +
        ':generateContent?key=' +
        encodeURIComponent(geminiKey);

      var aiRes = UrlFetchApp.fetch(apiUrl, {
        method: 'post',
        contentType: 'application/json',
        muteHttpExceptions: true,
        payload: JSON.stringify({
          contents: [{ parts: [{ text: fullPrompt }] }],
          generationConfig: {
            temperature: 0.45,
            maxOutputTokens: 1024,
          },
        }),
      });

      var statusCode = aiRes.getResponseCode();
      var rawText = aiRes.getContentText() || '{}';
      var parsed = {};
      try {
        parsed = JSON.parse(rawText);
      } catch (parseErr) {
        return jsonResponse({ ok: false, error: 'ไม่สามารถอ่านคำตอบจาก Gemini API ได้' });
      }

      if (statusCode < 200 || statusCode >= 300) {
        var apiMsg =
          (parsed.error && parsed.error.message) || 'Gemini API HTTP ' + statusCode;
        return jsonResponse({ ok: false, error: apiMsg });
      }

      var answerText = '';
      if (
        parsed.candidates &&
        parsed.candidates[0] &&
        parsed.candidates[0].content &&
        parsed.candidates[0].content.parts
      ) {
        answerText = parsed.candidates[0].content.parts
          .map(function (p) {
            return p.text || '';
          })
          .join('\n')
          .trim();
      }

      return jsonResponse({
        ok: true,
        model: model,
        answer: answerText || 'AI ไม่ได้ส่งข้อความตอบกลับมา กรุณาลองถามใหม่อีกครั้ง',
      });
    }

    // Mutating operations acquire script lock to prevent concurrent overwrite races
    lock.waitLock(15000);

    if (action === 'batchCommit') {
      var appends = req.appends || [];
      var cellUpdates = req.cellUpdates || [];
      var appendedRows = 0;
      var updatedCells = 0;

      appends.forEach(function (entry) {
        if (!entry || !entry.sheetKey) return;
        var bRows = entry.rows || [];
        if (bRows.length === 0) return;
        var bSheet = ensureWorksheet(ss, entry.sheetKey);
        var bStart = bSheet.getLastRow() + 1;
        var bCols = bRows[0].length;
        bSheet.getRange(bStart, 1, bRows.length, bCols).setValues(bRows);
        appendedRows += bRows.length;
      });

      cellUpdates.forEach(function (upd) {
        if (!upd || !upd.sheetKey) return;
        var uSheet = ensureWorksheet(ss, upd.sheetKey);
        uSheet.getRange(Number(upd.row), Number(upd.col)).setValue(upd.value);
        updatedCells += 1;
      });

      return jsonResponse({
        ok: true,
        appendedRows: appendedRows,
        updatedCells: updatedCells,
      });
    }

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
