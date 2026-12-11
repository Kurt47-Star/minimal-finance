/**
 * Multi-Item Bill Builder Component
 * Add/remove items, per-item category/sub-category/price/note, optional bill-level discount
 * prorated with exact cent rounding, and live Recheck Summary before saving.
 */

import { prorateDiscount } from '../services/billCodec.js';
import {
  getQuickNoteSuggestionsWithStats,
  getSortedCategories,
} from '../services/smartHelpers.js';
import { escapeHtml, formatCurrency } from '../services/formatters.js';

export function createMultiItemState(mainCategories, catSubMap) {
  const defaultMain = mainCategories[0] || 'ทั่วไป';
  const defaultSub = (catSubMap[defaultMain] && catSubMap[defaultMain][0]) || 'ทั่วไป';
  return {
    shop: '',
    discount: 0,
    items: [
      { id: crypto.randomUUID?.() || `i-${Date.now()}-1`, mainCat: defaultMain, subCat: defaultSub, price: '', note: '' },
      { id: crypto.randomUUID?.() || `i-${Date.now()}-2`, mainCat: defaultMain, subCat: defaultSub, price: '', note: '' },
    ],
  };
}

export function renderMultiItemBuilder(
  container,
  { state, transactions, learnedQuickNotes = [], catSubMap, sortMode, onChange }
) {
  const rawMains = Object.keys(catSubMap || {});
  const sortedMains = getSortedCategories(transactions, rawMains.length ? rawMains : ['ทั่วไป'], sortMode);

  // Ensure each item has valid main/sub
  for (const item of state.items) {
    if (!sortedMains.includes(item.mainCat)) {
      item.mainCat = sortedMains[0];
    }
    const rawSubs = catSubMap[item.mainCat]?.length ? catSubMap[item.mainCat] : ['ทั่วไป'];
    const sortedSubs = getSortedCategories(transactions, rawSubs, sortMode, {
      isSub: true,
      parentCat: item.mainCat,
    });
    if (!sortedSubs.includes(item.subCat)) {
      item.subCat = sortedSubs[0];
    }
  }

  const prices = state.items.map((it) => Math.max(0, Number(it.price) || 0));
  const { netItems, subtotal, discount, netTotal } = prorateDiscount(prices, state.discount);

  const rowsHtml = state.items
    .map((item, idx) => {
      const rawSubs = catSubMap[item.mainCat]?.length ? catSubMap[item.mainCat] : ['ทั่วไป'];
      const sortedSubs = getSortedCategories(transactions, rawSubs, sortMode, {
        isSub: true,
        parentCat: item.mainCat,
      });
      const suggestions = getQuickNoteSuggestionsWithStats(transactions, item.mainCat, item.subCat, {
        learnedNotes: learnedQuickNotes,
        limit: 5,
      });
      const listId = `mi-notes-${idx}`;

      return `
        <div class="multi-item-row" data-idx="${idx}">
          <div class="row-between">
            <strong style="font-size:13px;">รายการที่ #${idx + 1}</strong>
            <div class="row-wrap">
              ${
                discount > 0 && Number(item.price) > 0
                  ? `<span class="badge badge-income mono">สุทธิ ${formatCurrency(netItems[idx])}</span>`
                  : ''
              }
              ${
                state.items.length > 1
                  ? `<button type="button" class="btn btn-ghost btn-sm mi-remove" data-idx="${idx}" title="ลบรายการนี้">✕ ลบ</button>`
                  : ''
              }
            </div>
          </div>

          <div class="grid-3">
            <div class="form-group">
              <label class="form-label">หมวดหมู่หลัก</label>
              <select class="select mi-main" data-idx="${idx}">
                ${sortedMains
                  .map(
                    (m) =>
                      `<option value="${escapeHtml(m)}" ${m === item.mainCat ? 'selected' : ''}>${escapeHtml(m)}</option>`
                  )
                  .join('')}
              </select>
            </div>

            <div class="form-group">
              <label class="form-label">หมวดหมู่ย่อย</label>
              <select class="select mi-sub" data-idx="${idx}">
                ${sortedSubs
                  .map(
                    (s) =>
                      `<option value="${escapeHtml(s)}" ${s === item.subCat ? 'selected' : ''}>${escapeHtml(s)}</option>`
                  )
                  .join('')}
              </select>
            </div>

            <div class="form-group">
              <label class="form-label">ราคาป้าย (฿)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                class="input mono mi-price"
                data-idx="${idx}"
                placeholder="0.00"
                value="${item.price === '' ? '' : escapeHtml(item.price)}"
              />
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">รายละเอียด / ชื่อสินค้า</label>
            <input
              type="text"
              class="input mi-note"
              data-idx="${idx}"
              list="${listId}"
              placeholder="พิมพ์ชื่อสินค้า หรือคลิก Quick Note ด้านล่าง (พิมพ์ใหม่จะจำอัตโนมัติ)..."
              value="${escapeHtml(item.note)}"
            />
            <datalist id="${listId}">
              ${suggestions.map((s) => `<option value="${escapeHtml(s.note)}"></option>`).join('')}
            </datalist>
            ${
              suggestions.length > 0
                ? `<div class="chip-list" style="margin-top:6px;">
                    ${suggestions
                      .slice(0, 4)
                      .map(
                        (s) =>
                          `<button type="button" class="chip mi-note-chip" data-idx="${idx}" data-note="${escapeHtml(s.note)}" style="font-size:11.5px; padding:3px 9px;">${escapeHtml(s.note)} <span style="opacity:0.65;">×${s.count}</span></button>`
                      )
                      .join('')}
                  </div>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  const recheckLines = state.items
    .map((item, idx) => {
      const p = Number(item.price) || 0;
      const netP = netItems[idx] || 0;
      const label = item.note ? `${item.mainCat}: ${item.note}` : `${item.mainCat} (${item.subCat})`;
      return `
        <div class="recheck-line">
          <span>${idx + 1}. ${escapeHtml(label)}</span>
          <span class="mono">
            ${discount > 0 && p > 0 ? `<span class="tx-subitem-orig">${formatCurrency(p)}</span>` : ''}
            <strong>${formatCurrency(netP)}</strong>
          </span>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="stack-md">
      <div class="grid-2">
        <div class="form-group">
          <label class="form-label" for="mi-shop">ร้านค้า / ชื่อบิล (ไม่บังคับ)</label>
          <input id="mi-shop" class="input" type="text" placeholder="เช่น 7-Eleven, Lotus's, Shopee" value="${escapeHtml(state.shop)}" />
        </div>
        <div class="form-group">
          <label class="form-label" for="mi-discount">ส่วนลดท้ายบิล (บาท) — เฉลี่ยตามสัดส่วนอัตโนมัติ</label>
          <input id="mi-discount" class="input mono" type="number" step="0.01" min="0" placeholder="0.00" value="${state.discount || ''}" />
        </div>
      </div>

      <div class="stack-sm">${rowsHtml}</div>

      <div>
        <button type="button" class="btn btn-sm" id="mi-add-row">➕ เพิ่มรายการในบิล</button>
      </div>

      <div class="recheck-box">
        <div style="font-weight:700; font-size:13.5px;">🧾 Recheck Summary ก่อนบันทึก (เทียบยอดตัดบัญชีธนาคาร)</div>
        ${recheckLines}
        <div class="recheck-line" style="border-top:1px dashed var(--border-strong); padding-top:6px;">
          <span>รวมราคาป้าย (Subtotal)</span>
          <span class="mono">${formatCurrency(subtotal)}</span>
        </div>
        <div class="recheck-line">
          <span>ส่วนลดท้ายบิล (Discount)</span>
          <span class="mono text-income">-${formatCurrency(discount)}</span>
        </div>
        <div class="recheck-line recheck-total">
          <span>ยอดจ่ายจริงสุทธิ (Net Bank Charge)</span>
          <span class="mono">${formatCurrency(netTotal)}</span>
        </div>
        ${
          discount > subtotal && subtotal > 0
            ? `<div class="text-danger" style="font-size:12.5px;">⚠️ ส่วนลดมากกว่าราคาป้ายรวม กรุณาตรวจสอบตัวเลข</div>`
            : ''
        }
      </div>
    </div>
  `;

  // Bind events
  container.querySelector('#mi-shop')?.addEventListener('input', (e) => {
    state.shop = e.target.value;
    onChange?.(false);
  });

  container.querySelector('#mi-discount')?.addEventListener('input', (e) => {
    state.discount = Math.max(0, Number(e.target.value) || 0);
    updateSummaryOnly();
  });

  container.querySelector('#mi-add-row')?.addEventListener('click', () => {
    const last = state.items[state.items.length - 1];
    state.items.push({
      id: `i-${Date.now()}-${Math.random().toString(16).slice(2, 5)}`,
      mainCat: last?.mainCat || sortedMains[0],
      subCat: last?.subCat || 'ทั่วไป',
      price: '',
      note: '',
    });
    onChange?.(true);
  });

  container.querySelectorAll('.mi-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      state.items.splice(idx, 1);
      onChange?.(true);
    });
  });

  container.querySelectorAll('.mi-main').forEach((sel) => {
    sel.addEventListener('change', () => {
      const idx = Number(sel.dataset.idx);
      state.items[idx].mainCat = sel.value;
      const nextSubs = catSubMap[sel.value]?.length ? catSubMap[sel.value] : ['ทั่วไป'];
      state.items[idx].subCat = getSortedCategories(transactions, nextSubs, sortMode, {
        isSub: true,
        parentCat: sel.value,
      })[0];
      onChange?.(true);
    });
  });

  container.querySelectorAll('.mi-sub').forEach((sel) => {
    sel.addEventListener('change', () => {
      const idx = Number(sel.dataset.idx);
      state.items[idx].subCat = sel.value;
      onChange?.(true);
    });
  });

  container.querySelectorAll('.mi-price').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.dataset.idx);
      state.items[idx].price = inp.value;
      updateSummaryOnly();
    });
  });

  container.querySelectorAll('.mi-note').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.dataset.idx);
      state.items[idx].note = inp.value;
      updateSummaryOnly();
    });
  });

  container.querySelectorAll('.mi-note-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const idx = Number(chip.dataset.idx);
      const note = chip.dataset.note;
      state.items[idx].note = note;
      const inp = container.querySelector(`.mi-note[data-idx="${idx}"]`);
      if (inp) inp.value = note;
      updateSummaryOnly();
    });
  });

  function updateSummaryOnly() {
    const box = container.querySelector('.recheck-box');
    if (!box) return;
    const pArr = state.items.map((it) => Math.max(0, Number(it.price) || 0));
    const calc = prorateDiscount(pArr, state.discount);
    const lines = state.items
      .map((item, idx) => {
        const p = Number(item.price) || 0;
        const netP = calc.netItems[idx] || 0;
        const label = item.note ? `${item.mainCat}: ${item.note}` : `${item.mainCat} (${item.subCat})`;
        return `
          <div class="recheck-line">
            <span>${idx + 1}. ${escapeHtml(label)}</span>
            <span class="mono">
              ${calc.discount > 0 && p > 0 ? `<span class="tx-subitem-orig">${formatCurrency(p)}</span>` : ''}
              <strong>${formatCurrency(netP)}</strong>
            </span>
          </div>
        `;
      })
      .join('');

    box.innerHTML = `
      <div style="font-weight:700; font-size:13.5px;">🧾 Recheck Summary ก่อนบันทึก (เทียบยอดตัดบัญชีธนาคาร)</div>
      ${lines}
      <div class="recheck-line" style="border-top:1px dashed var(--border-strong); padding-top:6px;">
        <span>รวมราคาป้าย (Subtotal)</span>
        <span class="mono">${formatCurrency(calc.subtotal)}</span>
      </div>
      <div class="recheck-line">
        <span>ส่วนลดท้ายบิล (Discount)</span>
        <span class="mono text-income">-${formatCurrency(calc.discount)}</span>
      </div>
      <div class="recheck-line recheck-total">
        <span>ยอดจ่ายจริงสุทธิ (Net Bank Charge)</span>
        <span class="mono">${formatCurrency(calc.netTotal)}</span>
      </div>
      ${
        calc.discount > calc.subtotal && calc.subtotal > 0
          ? `<div class="text-danger" style="font-size:12.5px;">⚠️ ส่วนลดมากกว่าราคาป้ายรวม กรุณาตรวจสอบตัวเลข</div>`
          : ''
      }
    `;
    onChange?.(false);
  }
}
