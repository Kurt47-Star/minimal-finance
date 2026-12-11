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
 * 3-tier predictive note suggestions:
 *   Tier 1: Exact mainCat + subCat match
 *   Tier 2: mainCat match
 *   Tier 3: Global history fallback
 * Within each tier, ranked by frequency descending, then recency descending.
 */
export function getSmartNoteSuggestions(transactions, mainCat, subCat, limit = 12) {
  if (!Array.isArray(transactions) || transactions.length === 0) return [];

  const valid = transactions.filter((tx) => {
    const note = String(tx.note || '').trim();
    return note !== '' && note.toLowerCase() !== 'nan' && note !== 'บันทึกด่วน';
  });
  if (valid.length === 0) return [];

  const rankNotes = (rows) => {
    const stats = new Map();
    for (const tx of rows) {
      const note = String(tx.note).trim();
      const prev = stats.get(note) || { count: 0, latest: 0 };
      prev.count += 1;
      if ((tx.timestampMs || 0) > prev.latest) prev.latest = tx.timestampMs || 0;
      stats.set(note, prev);
    }
    return [...stats.entries()]
      .sort((a, b) => b[1].count - a[1].count || b[1].latest - a[1].latest)
      .map(([note]) => note);
  };

  const exactMatch = valid.filter((tx) => tx.mainCat === mainCat && tx.subCat === subCat);
  const mainMatch = valid.filter((tx) => tx.mainCat === mainCat);

  const suggestions = [];
  const seen = new Set();

  for (const tier of [rankNotes(exactMatch), rankNotes(mainMatch), rankNotes(valid)]) {
    for (const note of tier) {
      if (!seen.has(note)) {
        seen.add(note);
        suggestions.push(note);
        if (suggestions.length >= limit) return suggestions;
      }
    }
  }

  return suggestions;
}
