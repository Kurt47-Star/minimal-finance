/**
 * Formatters, Date/Time Parsing (including Buddhist Era > 2400 -> CE),
 * and Thailand (Asia/Bangkok) time helpers.
 */

export const TH_TZ = 'Asia/Bangkok';

export function formatCurrency(value, decimals = 2) {
  const num = Number(value);
  const safe = Number.isFinite(num) ? num : 0;
  return (
    '฿' +
    safe.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })
  );
}

export function formatNumber(value, decimals = 2) {
  const num = Number(value);
  const safe = Number.isFinite(num) ? num : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Return current date/time parts in Asia/Bangkok (UTC+7).
 */
export function getNowBangkok() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: TH_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    timeStr: `${hour}:${parts.minute}:${parts.second}`,
    timeShort: `${hour}:${parts.minute}`,
    timestamp: `${parts.year}-${parts.month}-${parts.day} ${hour}:${parts.minute}:${parts.second}`,
    yearMonth: `${parts.year}-${parts.month}`,
  };
}

/**
 * Shift a YYYY-MM-DD date string by deltaDays.
 */
export function shiftDateStr(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/**
 * Format a Date object (using local components) as YYYY-MM-DD HH:mm:ss
 */
export function formatTimestamp(dateObj) {
  if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return '';
  return (
    `${dateObj.getFullYear()}-${pad2(dateObj.getMonth() + 1)}-${pad2(dateObj.getDate())} ` +
    `${pad2(dateObj.getHours())}:${pad2(dateObj.getMinutes())}:${pad2(dateObj.getSeconds())}`
  );
}

/**
 * Parse custom time string "HH:mm" or "HH:mm:ss" -> "HH:mm:ss"
 */
export function normalizeTimeStr(timeStr, fallback = '00:00:00') {
  const parts = String(timeStr || '')
    .trim()
    .split(':')
    .map((p) => parseInt(p, 10));
  if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    const h = Math.min(23, Math.max(0, parts[0]));
    const m = Math.min(59, Math.max(0, parts[1]));
    const s = parts.length >= 3 && Number.isFinite(parts[2]) ? Math.min(59, Math.max(0, parts[2])) : 0;
    return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
  }
  return fallback;
}

/**
 * Parse mixed date/datetime strings (YYYY-MM-DD, DD/MM/YYYY, ISO, Thai BE years > 2400).
 * Returns a Date instance (interpreted as local wall-clock time for consistent filtering) or null.
 */
export function parseCleanDateTime(raw) {
  const s = String(raw ?? '').trim();
  if (!s || s.toLowerCase() === 'nan' || s.toLowerCase() === 'null') return null;

  // Pattern 1: YYYY-MM-DD or YYYY/MM/DD with optional time
  let match = s.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/
  );
  if (match) {
    let year = Number(match[1]);
    if (year > 2400) year -= 543;
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = match[4] !== undefined ? Number(match[4]) : 0;
    const min = match[5] !== undefined ? Number(match[5]) : 0;
    const sec = match[6] !== undefined ? Number(match[6]) : 0;
    const dt = new Date(year, month - 1, day, hour, min, sec);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  // Pattern 2: DD/MM/YYYY or DD-MM-YYYY (common in Thai Sheets)
  match = s.match(
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[T\s](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/
  );
  if (match) {
    let year = Number(match[3]);
    if (year > 2400) year -= 543;
    const first = Number(match[1]);
    const second = Number(match[2]);
    // Prefer day-first unless second > 12
    const day = second > 12 ? second : first;
    const month = second > 12 ? first : second;
    const hour = match[4] !== undefined ? Number(match[4]) : 0;
    const min = match[5] !== undefined ? Number(match[5]) : 0;
    const sec = match[6] !== undefined ? Number(match[6]) : 0;
    const dt = new Date(year, month - 1, day, hour, min, sec);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  // Fallback native Date parse
  const fallback = new Date(s);
  if (!Number.isNaN(fallback.getTime())) {
    if (fallback.getFullYear() > 2400) {
      fallback.setFullYear(fallback.getFullYear() - 543);
    }
    return fallback;
  }
  return null;
}

/**
 * Generate a compact bill ID matching app.py style: B20261211-093012-4A2F
 */
export function generateBillId() {
  const now = getNowBangkok();
  const compact = now.timestamp.replace(/[-:\s]/g, '');
  const rand = Math.random().toString(16).slice(2, 6).toUpperCase();
  return `B${compact.slice(0, 8)}-${compact.slice(8, 14)}-${rand}`;
}
