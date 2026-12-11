/**
 * Smart Category Sorting & 3-Tier Predictive Note Suggestions.
 * Matches app.py `get_sorted_categories` and `get_smart_note_suggestions`.
 */

export const SORT_MODES = [
  { id: 'alpha', label: '🔤 ตัวอักษร' },
  { id: 'recent', label: '🕒 ล่าสุด' },
  { id: 'frequent', label: '🔥 เยอะที่สุด' },
];

/**
 * Sort main categories or sub-categories by alphabetical, most recent, or most frequent.
 */
export function getSortedCategories(
  transactions,
  rawOptions,
  sortMode = 'alpha',
  { isSub = false, parentCat = null } = {}
) {
  if (!Array.isArray(rawOptions) || rawOptions.length === 0) return ['ทั่วไป'];
  const unique = [...new Set(rawOptions)];

  if (sortMode === 'alpha' || sortMode === '🔤 ตัวอักษร') {
    return unique.sort((a, b) => a.localeCompare(b, 'th'));
  }

  let filtered = Array.isArray(transactions) ? transactions : [];
  if (isSub && parentCat) {
    filtered = filtered.filter((tx) => tx.mainCat === parentCat);
  }
  if (filtered.length === 0) {
    return unique.sort((a, b) => a.localeCompare(b, 'th'));
  }

  const field = isSub ? 'subCat' : 'mainCat';

  if (sortMode === 'frequent' || sortMode === '🔥 เยอะที่สุด') {
    const counts = new Map();
    for (const tx of filtered) {
      const key = tx[field];
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return unique.sort(
      (a, b) => (counts.get(b) || 0) - (counts.get(a) || 0) || a.localeCompare(b, 'th')
    );
  }

  if (sortMode === 'recent' || sortMode === '🕒 ล่าสุด') {
    const latest = new Map();
    for (const tx of filtered) {
      const key = tx[field];
      const ts = tx.timestampMs || 0;
      if (ts > (latest.get(key) || -Infinity)) {
        latest.set(key, ts);
      }
    }
    return unique.sort(
      (a, b) => (latest.get(b) || -Infinity) - (latest.get(a) || -Infinity) || a.localeCompare(b, 'th')
    );
  }

  return unique.sort((a, b) => a.localeCompare(b, 'th'));
}

/**
 * 3-tier predictive Quick Note suggestions with frequency stats & auto-learned notes:
 *   Tier 1: Exact mainCat + subCat match
 *   Tier 2: mainCat match
 *   Tier 3: Global history fallback
 * Within each tier, ranked by frequency descending, then recency descending.
 *
 * `learnedNotes` is an optional array of `{ mainCat, subCat, note, count, lastUsedMs }`
 * persisted in localStorage whenever the user enters a new note.
 */
export function getQuickNoteSuggestionsWithStats(
  transactions,
  mainCat,
  subCat,
  { learnedNotes = [], limit = 10 } = {}
) {
  const isValidNote = (raw) => {
    const note = String(raw || '').trim();
    return (
      note !== '' &&
      note.toLowerCase() !== 'nan' &&
      note !== 'บันทึกด่วน' &&
      note !== 'บันทึกด่วน (Quick Action)'
    );
  };

  const txRows = (Array.isArray(transactions) ? transactions : [])
    .filter((tx) => isValidNote(tx.note))
    .map((tx) => ({
      mainCat: tx.mainCat || 'ทั่วไป',
      subCat: tx.subCat || 'ทั่วไป',
      note: String(tx.note).trim(),
      count: 1,
      latest: tx.timestampMs || 0,
      fromLearned: false,
    }));

  const learnedRows = (Array.isArray(learnedNotes) ? learnedNotes : [])
    .filter((ln) => isValidNote(ln.note))
    .map((ln) => ({
      mainCat: ln.mainCat || 'ทั่วไป',
      subCat: ln.subCat || 'ทั่วไป',
      note: String(ln.note).trim(),
      count: Math.max(1, Number(ln.count) || 1),
      latest: Number(ln.lastUsedMs) || 0,
      fromLearned: true,
    }));

  const rankTier = (txList, learnedList) => {
    const stats = new Map();
    for (const r of txList) {
      const prev = stats.get(r.note) || { txCount: 0, learnedCount: 0, latest: 0 };
      prev.txCount += r.count;
      if (r.latest > prev.latest) prev.latest = r.latest;
      stats.set(r.note, prev);
    }
    for (const r of learnedList) {
      const prev = stats.get(r.note) || { txCount: 0, learnedCount: 0, latest: 0 };
      prev.learnedCount = Math.max(prev.learnedCount, r.count);
      if (r.latest > prev.latest) prev.latest = r.latest;
      stats.set(r.note, prev);
    }

    return [...stats.entries()]
      .map(([note, st]) => ({
        note,
        count: Math.max(st.txCount, st.learnedCount),
        latest: st.latest,
        isCustomLearned: st.txCount === 0 && st.learnedCount > 0,
      }))
      .sort((a, b) => b.count - a.count || b.latest - a.latest || a.note.localeCompare(b.note, 'th'));
  };

  const t1Tx = txRows.filter((r) => r.mainCat === mainCat && r.subCat === subCat);
  const t1Ln = learnedRows.filter((r) => r.mainCat === mainCat && r.subCat === subCat);

  const t2Tx = txRows.filter((r) => r.mainCat === mainCat);
  const t2Ln = learnedRows.filter((r) => r.mainCat === mainCat);

  const tiers = [
    { tier: 1, items: rankTier(t1Tx, t1Ln) },
    { tier: 2, items: rankTier(t2Tx, t2Ln) },
    { tier: 3, items: rankTier(txRows, learnedRows) },
  ];

  const results = [];
  const seen = new Set();
  for (const { tier, items } of tiers) {
    for (const item of items) {
      if (!seen.has(item.note)) {
        seen.add(item.note);
        results.push({ ...item, tier });
        if (results.length >= limit) return results;
      }
    }
  }
  return results;
}

/**
 * Backward-compatible string list of 3-tier predictive note suggestions.
 */
export function getSmartNoteSuggestions(transactions, mainCat, subCat, limit = 12, learnedNotes = []) {
  return getQuickNoteSuggestionsWithStats(transactions, mainCat, subCat, {
    learnedNotes,
    limit,
  }).map((item) => item.note);
}

