/**
 * View 6: Settings & Data Management (`js/views/settings.js`)
 * Manage Wallets, Categories, QuickAdds, Bill-Grouped Bank Statement Reconciliation Explorer,
 * Full Raw Data Editor, and Google Sheets Bridge Connection status.
 */

import { store } from '../state/store.js';
import { sheetsClient } from '../api/sheetsClient.js';
import { buildGroupedHistory } from '../services/billCodec.js';
import { escapeHtml, formatCurrency } from '../services/formatters.js';
import { openConnectionModal, showToast } from '../components/modal.js';

const CAT_TYPES = ['💸 รายจ่าย', '📥 รายรับ', '🐷 เงินออม', '📈 เงินลงทุน'];

export function createSettingsView() {
  const local = {
    subtab: 'wallets', // 'wallets' | 'categories' | 'quickadds' | 'rawdata' | 'connection'
    explorerMode: 'grouped', // 'grouped' | 'editor'
    searchQuery: '',
    walletsDraft: null,
    categoriesDraft: null,
    quickAddsDraft: null,
    rawDraft: null,
  };

  function resetDrafts() {
    local.walletsDraft = null;
    local.categoriesDraft = null;
    local.quickAddsDraft = null;
    local.rawDraft = null;
  }

  function render(container, state) {
    if (!local.walletsDraft) local.walletsDraft = [...state.wallets];
    if (!local.categoriesDraft) local.categoriesDraft = state.rawCategories.map((c) => ({ ...c }));
    if (!local.quickAddsDraft) local.quickAddsDraft = state.quickAdds.map((q) => ({ ...q }));
    if (!local.rawDraft) {
      local.rawDraft = state.transactions.map((t) => ({
        date: t.date,
        type: t.type,
        category: t.category,
        amount: t.amount,
        note: t.note,
        wallet: t.wallet,
        billRaw: t.billRaw,
      }));
    }

    container.innerHTML = `
      <div class="stack-md">
        <section class="card">
          <div class="card-header">
            <div>
              <h1 class="card-title" style="font-size:18px;">⚙️ Settings & Data Management</h1>
              <p class="card-subtitle">จัดการกระเป๋าเงิน หมวดหมู่ ปุ่มบันทึกด่วน ตรวจกระทบยอดสเตทเมนต์ และแก้ไขข้อมูลดิบ</p>
            </div>
          </div>

          <div class="subtabs" id="settings-subtabs">
            <button type="button" class="subtab-btn ${local.subtab === 'wallets' ? 'active' : ''}" data-sub="wallets">💳 Wallets</button>
            <button type="button" class="subtab-btn ${local.subtab === 'categories' ? 'active' : ''}" data-sub="categories">🗂️ Categories</button>
            <button type="button" class="subtab-btn ${local.subtab === 'quickadds' ? 'active' : ''}" data-sub="quickadds">⚡ Quick Adds</button>
            <button type="button" class="subtab-btn ${local.subtab === 'rawdata' ? 'active' : ''}" data-sub="rawdata">🧾 Raw Data & Reconciliation</button>
            <button type="button" class="subtab-btn ${local.subtab === 'connection' ? 'active' : ''}" data-sub="connection">🔗 Google Sheets Bridge</button>
          </div>

          <div id="settings-panel"></div>
        </section>
      </div>
    `;

    container.querySelector('#settings-subtabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.subtab-btn');
      if (!btn) return;
      local.subtab = btn.dataset.sub;
      render(container, store.getState());
    });

    const panel = container.querySelector('#settings-panel');
    if (local.subtab === 'wallets') renderWalletsPanel(panel, container);
    else if (local.subtab === 'categories') renderCategoriesPanel(panel, container);
    else if (local.subtab === 'quickadds') renderQuickAddsPanel(panel, container);
    else if (local.subtab === 'rawdata') renderRawDataPanel(panel, container, state);
    else renderConnectionPanel(panel);
  }

  function renderWalletsPanel(panel, rootContainer) {
    panel.innerHTML = `
      <div class="stack-sm">
        <p class="form-hint">เพิ่มหรือแก้ไขชื่อกระเป๋าเงิน / ธนาคาร (กระเป๋าที่มีคำว่า "ออมสิน" จะผูกยอดกับคลังเงินออมโดยอัตโนมัติ)</p>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>ชื่อกระเป๋า (Wallet Name)</th>
                <th style="width:60px;"></th>
              </tr>
            </thead>
            <tbody>
              ${local.walletsDraft
                .map(
                  (w, idx) => `
                <tr>
                  <td><input class="table-input w-name" data-idx="${idx}" value="${escapeHtml(w)}" /></td>
                  <td><button type="button" class="btn btn-ghost btn-sm w-del" data-idx="${idx}">✕</button></td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
        <div class="row-between">
          <button type="button" class="btn btn-sm" id="btn-w-add">➕ เพิ่มกระเป๋าเงิน</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-w-save">💾 บันทึกรายชื่อกระเป๋า</button>
        </div>
      </div>
    `;

    panel.querySelectorAll('.w-name').forEach((inp) => {
      inp.addEventListener('input', () => {
        local.walletsDraft[Number(inp.dataset.idx)] = inp.value;
      });
    });
    panel.querySelectorAll('.w-del').forEach((btn) => {
      btn.addEventListener('click', () => {
        local.walletsDraft.splice(Number(btn.dataset.idx), 1);
        render(rootContainer, store.getState());
      });
    });
    panel.querySelector('#btn-w-add')?.addEventListener('click', () => {
      local.walletsDraft.push('💳 กระเป๋าใหม่');
      render(rootContainer, store.getState());
    });
    panel.querySelector('#btn-w-save')?.addEventListener('click', async () => {
      try {
        await store.saveWalletsTable(local.walletsDraft);
        resetDrafts();
        showToast('บันทึกกระเป๋าเงินเรียบร้อยแล้ว!', 'success');
      } catch (err) {
        showToast(`บันทึกกระเป๋าไม่สำเร็จ: ${err.message}`, 'error');
      }
    });
  }

  function renderCategoriesPanel(panel, rootContainer) {
    panel.innerHTML = `
      <div class="stack-sm">
        <p class="form-hint">จัดการโครงสร้างหมวดหมู่หลักและหมวดหมู่ย่อยสำหรับแต่ละประเภทรายการ (ชีต <code>Categories</code>)</p>
        <div class="table-wrap" style="max-height:460px; overflow:auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th style="width:160px;">ประเภท</th>
                <th>หมวดหมู่หลัก</th>
                <th>หมวดหมู่ย่อย</th>
                <th style="width:54px;"></th>
              </tr>
            </thead>
            <tbody>
              ${local.categoriesDraft
                .map(
                  (c, idx) => `
                <tr>
                  <td>
                    <select class="table-input c-type" data-idx="${idx}">
                      ${CAT_TYPES.map(
                        (t) => `<option value="${escapeHtml(t)}" ${t === c['ประเภท'] ? 'selected' : ''}>${escapeHtml(t)}</option>`
                      ).join('')}
                    </select>
                  </td>
                  <td><input class="table-input c-main" data-idx="${idx}" value="${escapeHtml(c['หมวดหมู่หลัก'] || '')}" /></td>
                  <td><input class="table-input c-sub" data-idx="${idx}" value="${escapeHtml(c['หมวดหมู่ย่อย'] || '')}" /></td>
                  <td><button type="button" class="btn btn-ghost btn-sm c-del" data-idx="${idx}">✕</button></td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
        <div class="row-between">
          <button type="button" class="btn btn-sm" id="btn-c-add">➕ เพิ่มหมวดหมู่</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-c-save">💾 บันทึกหมวดหมู่ทั้งหมด</button>
        </div>
      </div>
    `;

    panel.querySelectorAll('.c-type').forEach((el) => {
      el.addEventListener('change', () => {
        local.categoriesDraft[Number(el.dataset.idx)]['ประเภท'] = el.value;
      });
    });
    panel.querySelectorAll('.c-main').forEach((el) => {
      el.addEventListener('input', () => {
        local.categoriesDraft[Number(el.dataset.idx)]['หมวดหมู่หลัก'] = el.value;
      });
    });
    panel.querySelectorAll('.c-sub').forEach((el) => {
      el.addEventListener('input', () => {
        local.categoriesDraft[Number(el.dataset.idx)]['หมวดหมู่ย่อย'] = el.value;
      });
    });
    panel.querySelectorAll('.c-del').forEach((btn) => {
      btn.addEventListener('click', () => {
        local.categoriesDraft.splice(Number(btn.dataset.idx), 1);
        render(rootContainer, store.getState());
      });
    });
    panel.querySelector('#btn-c-add')?.addEventListener('click', () => {
      local.categoriesDraft.push({ ประเภท: '💸 รายจ่าย', หมวดหมู่หลัก: '', หมวดหมู่ย่อย: '' });
      render(rootContainer, store.getState());
    });
    panel.querySelector('#btn-c-save')?.addEventListener('click', async () => {
      try {
        await store.saveCategoriesTable(local.categoriesDraft);
        resetDrafts();
        showToast('บันทึกหมวดหมู่เรียบร้อยแล้ว!', 'success');
      } catch (err) {
        showToast(`บันทึกหมวดหมู่ไม่สำเร็จ: ${err.message}`, 'error');
      }
    });
  }

  function renderQuickAddsPanel(panel, rootContainer) {
    panel.innerHTML = `
      <div class="stack-sm">
        <p class="form-hint">กำหนดปุ่มบันทึกด่วน 1 คลิกที่แสดงบนหน้า Transaction (ชีต <code>QuickAdds</code>)</p>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>ชื่อปุ่ม</th>
                <th style="width:130px;">ประเภท</th>
                <th>หมวดหมู่ (เช่น อาหาร/เครื่องดื่ม: กาแฟ)</th>
                <th style="width:120px;">จำนวนเงิน</th>
                <th style="width:54px;"></th>
              </tr>
            </thead>
            <tbody>
              ${local.quickAddsDraft
                .map(
                  (q, idx) => `
                <tr>
                  <td><input class="table-input qa-label" data-idx="${idx}" value="${escapeHtml(q.label)}" /></td>
                  <td>
                    <select class="table-input qa-type" data-idx="${idx}">
                      ${['รายจ่าย', 'รายรับ', 'เงินออม', 'เงินลงทุน']
                        .map((t) => `<option value="${t}" ${t === q.type ? 'selected' : ''}>${t}</option>`)
                        .join('')}
                    </select>
                  </td>
                  <td><input class="table-input qa-cat" data-idx="${idx}" value="${escapeHtml(q.category)}" /></td>
                  <td><input type="number" step="1" class="table-input mono qa-amt" data-idx="${idx}" value="${q.amount}" /></td>
                  <td><button type="button" class="btn btn-ghost btn-sm qa-del" data-idx="${idx}">✕</button></td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
        <div class="row-between">
          <button type="button" class="btn btn-sm" id="btn-qa-add">➕ เพิ่มปุ่ม Quick Add</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-qa-save">💾 บันทึกปุ่มบันทึกด่วน</button>
        </div>
      </div>
    `;

    panel.querySelectorAll('.qa-label').forEach((el) => {
      el.addEventListener('input', () => {
        local.quickAddsDraft[Number(el.dataset.idx)].label = el.value;
      });
    });
    panel.querySelectorAll('.qa-type').forEach((el) => {
      el.addEventListener('change', () => {
        local.quickAddsDraft[Number(el.dataset.idx)].type = el.value;
      });
    });
    panel.querySelectorAll('.qa-cat').forEach((el) => {
      el.addEventListener('input', () => {
        local.quickAddsDraft[Number(el.dataset.idx)].category = el.value;
      });
    });
    panel.querySelectorAll('.qa-amt').forEach((el) => {
      el.addEventListener('input', () => {
        local.quickAddsDraft[Number(el.dataset.idx)].amount = Number(el.value) || 0;
      });
    });
    panel.querySelectorAll('.qa-del').forEach((btn) => {
      btn.addEventListener('click', () => {
        local.quickAddsDraft.splice(Number(btn.dataset.idx), 1);
        render(rootContainer, store.getState());
      });
    });
    panel.querySelector('#btn-qa-add')?.addEventListener('click', () => {
      local.quickAddsDraft.push({ label: '✨ ปุ่มใหม่', type: 'รายจ่าย', category: 'อาหาร/เครื่องดื่ม', amount: 50 });
      render(rootContainer, store.getState());
    });
    panel.querySelector('#btn-qa-save')?.addEventListener('click', async () => {
      try {
        await store.saveQuickAddsTable(local.quickAddsDraft);
        resetDrafts();
        showToast('บันทึกปุ่ม Quick Add เรียบร้อยแล้ว!', 'success');
      } catch (err) {
        showToast(`บันทึก Quick Add ไม่สำเร็จ: ${err.message}`, 'error');
      }
    });
  }

  function renderRawDataPanel(panel, rootContainer, state) {
    const q = local.searchQuery.trim().toLowerCase();
    const filteredTx = q
      ? state.transactions.filter((t) =>
          [t.date, t.type, t.category, t.note, t.wallet, t.billShop, t.billId]
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
      : state.transactions;

    const grouped = buildGroupedHistory(filteredTx, 80);

    panel.innerHTML = `
      <div class="stack-md">
        <div class="row-between">
          <div class="segmented" id="raw-mode-seg">
            <button type="button" class="seg-btn ${local.explorerMode === 'grouped' ? 'active' : ''}" data-m="grouped">🧾 มุมมองรวมบิล (Bank Reconciliation)</button>
            <button type="button" class="seg-btn ${local.explorerMode === 'editor' ? 'active' : ''}" data-m="editor">✏️ Raw Data Editor (${local.rawDraft.length} แถว)</button>
          </div>
          <input id="raw-search" class="input" style="max-width:260px;" type="search" placeholder="🔍 ค้นหาวันที่, หมวดหมู่, โน้ต, ร้านค้า..." value="${escapeHtml(local.searchQuery)}" />
        </div>

        ${
          local.explorerMode === 'grouped'
            ? `
          <div class="table-wrap" style="max-height:520px; overflow:auto;">
            <table class="data-table">
              <thead>
                <tr>
                  <th>วันเวลา</th>
                  <th>ประเภท</th>
                  <th>กระเป๋า</th>
                  <th>บิล / รายการ</th>
                  <th class="num-col">ยอดตัดบัญชีจริง</th>
                </tr>
              </thead>
              <tbody>
                ${grouped
                  .map((entry) => {
                    if (entry.isBill) {
                      const subSummary = entry.items
                        .map((it) => `${it.mainCat}${it.note ? ` (${it.note})` : ''}: ฿${it.net.toFixed(2)}`)
                        .join(' • ');
                      return `
                        <tr>
                          <td class="mono" style="font-size:12px;">${escapeHtml(entry.date)}</td>
                          <td><span class="badge badge-expense">${escapeHtml(entry.type)}</span></td>
                          <td>${escapeHtml(entry.wallet)}</td>
                          <td>
                            <strong>🧾 ${escapeHtml(entry.shop || 'บิลรวม')} (${entry.items.length} รายการ)</strong>
                            ${entry.discount > 0 ? `<span class="badge badge-income">ลด ฿${entry.discount.toFixed(2)}</span>` : ''}
                            <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">${escapeHtml(subSummary)}</div>
                          </td>
                          <td class="num-col mono"><strong>${formatCurrency(entry.netTotal)}</strong></td>
                        </tr>
                      `;
                    }
                    return `
                      <tr>
                        <td class="mono" style="font-size:12px;">${escapeHtml(entry.date)}</td>
                        <td><span class="badge badge-neutral">${escapeHtml(entry.type)}</span></td>
                        <td>${escapeHtml(entry.wallet)}</td>
                        <td>
                          <strong>${escapeHtml(entry.category)}</strong>
                          ${entry.note ? `<div style="font-size:12px; color:var(--text-muted);">${escapeHtml(entry.note)}</div>` : ''}
                        </td>
                        <td class="num-col mono"><strong>${formatCurrency(entry.netTotal)}</strong></td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        `
            : `
          <div class="callout callout-warning">
            <span>⚠️ การบันทึก Raw Data Editor จะเขียนทับชีตหลักทั้งหมด แสดงล่าสุด 60 แถวเพื่อความรวดเร็ว (เรียงจากใหม่ไปเก่า)</span>
          </div>
          <div class="table-wrap" style="max-height:480px; overflow:auto;">
            <table class="data-table">
              <thead>
                <tr>
                  <th>วันที่</th>
                  <th>ประเภท</th>
                  <th>หมวดหมู่</th>
                  <th>จำนวนเงิน</th>
                  <th>รายละเอียด</th>
                  <th>กระเป๋า</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                ${local.rawDraft
                  .map((r, idx) => ({ r, idx }))
                  .filter(({ r }) =>
                    !q || [r.date, r.type, r.category, r.note, r.wallet].join(' ').toLowerCase().includes(q)
                  )
                  .slice(-60)
                  .reverse()
                  .map(
                    ({ r, idx }) => `
                  <tr>
                    <td><input class="table-input mono raw-f" data-idx="${idx}" data-f="date" value="${escapeHtml(r.date)}" style="width:155px;" /></td>
                    <td><input class="table-input raw-f" data-idx="${idx}" data-f="type" value="${escapeHtml(r.type)}" style="width:110px;" /></td>
                    <td><input class="table-input raw-f" data-idx="${idx}" data-f="category" value="${escapeHtml(r.category)}" style="width:185px;" /></td>
                    <td><input type="number" step="0.01" class="table-input mono raw-f" data-idx="${idx}" data-f="amount" value="${r.amount}" style="width:95px;" /></td>
                    <td><input class="table-input raw-f" data-idx="${idx}" data-f="note" value="${escapeHtml(r.note)}" style="width:170px;" /></td>
                    <td><input class="table-input raw-f" data-idx="${idx}" data-f="wallet" value="${escapeHtml(r.wallet)}" style="width:130px;" /></td>
                    <td><button type="button" class="btn btn-ghost btn-sm raw-del" data-idx="${idx}">✕</button></td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
          <div class="row-between">
            <button type="button" class="btn btn-sm" id="btn-raw-reset">↺ ยกเลิกการแก้ไขที่ยังไม่บันทึก</button>
            <button type="button" class="btn btn-primary btn-sm" id="btn-raw-save">💾 บันทึกข้อมูลดิบลง Google Sheets</button>
          </div>
        `
        }
      </div>
    `;

    panel.querySelector('#raw-mode-seg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      local.explorerMode = btn.dataset.m;
      render(rootContainer, store.getState());
    });

    panel.querySelector('#raw-search')?.addEventListener('input', (e) => {
      local.searchQuery = e.target.value;
      renderRawDataPanel(panel, rootContainer, store.getState());
      const inp = panel.querySelector('#raw-search');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    });

    panel.querySelectorAll('.raw-f').forEach((inp) => {
      inp.addEventListener('input', () => {
        const idx = Number(inp.dataset.idx);
        const f = inp.dataset.f;
        local.rawDraft[idx][f] = f === 'amount' ? Number(inp.value) || 0 : inp.value;
      });
    });

    panel.querySelectorAll('.raw-del').forEach((btn) => {
      btn.addEventListener('click', () => {
        local.rawDraft.splice(Number(btn.dataset.idx), 1);
        render(rootContainer, store.getState());
      });
    });

    panel.querySelector('#btn-raw-reset')?.addEventListener('click', () => {
      local.rawDraft = null;
      render(rootContainer, store.getState());
    });

    panel.querySelector('#btn-raw-save')?.addEventListener('click', async () => {
      try {
        await store.saveRawMainData(local.rawDraft);
        resetDrafts();
        showToast('บันทึกข้อมูลดิบเรียบร้อยแล้ว!', 'success');
      } catch (err) {
        showToast(`บันทึกข้อมูลดิบไม่สำเร็จ: ${err.message}`, 'error');
      }
    });
  }

  function renderConnectionPanel(panel) {
    const cfg = sheetsClient.getConfig();
    const isDemo = sheetsClient.isDemoMode();
    panel.innerHTML = `
      <div class="stack-md">
        <div class="recheck-box">
          <div class="recheck-line">
            <span>สถานะการเชื่อมต่อ</span>
            <span class="badge ${isDemo ? 'badge-warning' : 'badge-income'}">${isDemo ? '🧪 Demo Sandbox Mode' : '☁️ Connected to Live Bridge'}</span>
          </div>
          <div class="recheck-line">
            <span>Spreadsheet Name</span>
            <strong>${escapeHtml(cfg.spreadsheetName)}</strong>
          </div>
          <div class="recheck-line">
            <span>Endpoint URL</span>
            <span class="mono" style="font-size:12px;">${escapeHtml(cfg.endpointUrl || '— (Demo Mode)')}</span>
          </div>
        </div>
        <div class="row-wrap">
          <button type="button" id="btn-open-conn-modal" class="btn btn-primary">🔗 ตั้งค่าการเชื่อมต่อ Google Sheets</button>
          <button type="button" id="btn-force-sync-settings" class="btn">🔄 ดึงข้อมูลสด (Clear Cache)</button>
        </div>
      </div>
    `;

    panel.querySelector('#btn-open-conn-modal')?.addEventListener('click', () => {
      openConnectionModal({
        onConnected: () => store.syncAll({ forceRefresh: true }),
      });
    });

    panel.querySelector('#btn-force-sync-settings')?.addEventListener('click', async () => {
      try {
        await store.syncAll({ forceRefresh: true });
        resetDrafts();
        showToast('ซิงค์ข้อมูลล่าสุดเรียบร้อย!', 'success');
      } catch (err) {
        showToast(`ซิงค์ไม่สำเร็จ: ${err.message}`, 'error');
      }
    });
  }

  return {
    render,
    unmount: resetDrafts,
  };
}
