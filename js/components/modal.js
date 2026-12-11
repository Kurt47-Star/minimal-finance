/**
 * Toast notifications, Success Modal, and Google Sheets Bridge Connection Modal.
 */

import { sheetsClient } from '../api/sheetsClient.js';
import { escapeHtml, formatCurrency } from '../services/formatters.js';

export function showToast(message, type = 'info', durationMs = 3400) {
  const root = document.getElementById('toast-root');
  if (!root) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <span>${escapeHtml(message)}</span>
    <button class="btn btn-ghost btn-sm" type="button" aria-label="Close">✕</button>
  `;

  const dismiss = () => {
    toast.remove();
  };
  toast.querySelector('button')?.addEventListener('click', dismiss);
  root.appendChild(toast);
  setTimeout(dismiss, durationMs);
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (root) root.innerHTML = '';
}

export function openModal({ title, bodyHtml, footerHtml = '', onMount }) {
  const root = document.getElementById('modal-root');
  if (!root) return;

  root.innerHTML = `
    <div class="modal-backdrop" id="active-modal-backdrop">
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal-header">
          <h3>${escapeHtml(title)}</h3>
          <button type="button" class="btn btn-ghost btn-sm" id="modal-close-btn" aria-label="Close">✕</button>
        </div>
        <div class="modal-body stack-md">${bodyHtml}</div>
        ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
      </div>
    </div>
  `;

  const backdrop = document.getElementById('active-modal-backdrop');
  document.getElementById('modal-close-btn')?.addEventListener('click', closeModal);
  backdrop?.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });

  if (typeof onMount === 'function') {
    onMount(backdrop);
  }
}

export function showTransactionSuccessModal({ type, category, amount, wallet, note, metaLine = '' }) {
  openModal({
    title: '✅ บันทึกรายการเรียบร้อย',
    bodyHtml: `
      <div class="recheck-box">
        <div class="recheck-line"><span>ประเภท</span><strong>${escapeHtml(type)}</strong></div>
        <div class="recheck-line"><span>หมวดหมู่</span><strong>${escapeHtml(category)}</strong></div>
        <div class="recheck-line"><span>กระเป๋า</span><strong>${escapeHtml(wallet)}</strong></div>
        ${note ? `<div class="recheck-line"><span>รายละเอียด</span><span>${escapeHtml(note)}</span></div>` : ''}
        ${metaLine ? `<div class="recheck-line"><span>ข้อมูลบิล</span><span>${escapeHtml(metaLine)}</span></div>` : ''}
        <div class="recheck-line recheck-total">
          <span>ยอดเงินสุทธิ</span>
          <span class="mono">${formatCurrency(amount)}</span>
        </div>
      </div>
    `,
    footerHtml: `<button type="button" class="btn btn-primary" id="tx-ok-btn">ตกลง</button>`,
    onMount: () => {
      document.getElementById('tx-ok-btn')?.addEventListener('click', closeModal);
    },
  });
}

export function openConnectionModal({ onConnected }) {
  const cfg = sheetsClient.getConfig();

  openModal({
    title: '🔗 เชื่อมต่อ Google Sheets ("Minimal Finance Pro")',
    bodyHtml: `
      <div class="callout">
        <strong>ความปลอดภัย (Zero Exposed Credentials):</strong>
        <span>แอปนี้ไม่เก็บ Service Account JSON ในเบราว์เซอร์ ให้เชื่อมต่อผ่าน <b>Google Apps Script Web App</b> (<code>bridge/google-apps-script/Code.gs</code>) หรือ <b>Node.js Proxy</b> (<code>bridge/node-proxy/server.js</code>) แทน</span>
      </div>

      <div class="form-group">
        <label class="form-label">โหมดการทำงาน (Connection Mode)</label>
        <div class="segmented segmented-full" id="conn-mode-seg">
          <button type="button" class="seg-btn ${cfg.mode === 'bridge' ? 'active' : ''}" data-mode="bridge">☁️ Live Google Sheets</button>
          <button type="button" class="seg-btn ${cfg.mode !== 'bridge' ? 'active' : ''}" data-mode="demo">🧪 Demo Sandbox</button>
        </div>
      </div>

      <div id="conn-bridge-fields" class="stack-sm ${cfg.mode !== 'bridge' ? 'hidden' : ''}">
        <div class="form-group">
          <label class="form-label" for="conn-url">Bridge Endpoint URL (Apps Script Web App หรือ Node Proxy)</label>
          <input
            id="conn-url"
            class="input"
            type="url"
            placeholder="https://script.google.com/macros/s/.../exec หรือ http://localhost:8787/api/sheets"
            value="${escapeHtml(cfg.endpointUrl)}"
          />
        </div>

        <div class="form-group">
          <label class="form-label" for="conn-token">Shared Secret API Token</label>
          <input
            id="conn-token"
            class="input"
            type="password"
            placeholder="Token ที่ตั้งไว้ใน Script Properties (MFP_API_TOKEN) หรือ .env"
            value="${escapeHtml(cfg.apiToken)}"
          />
          <span class="form-hint">เก็บไว้เฉพาะใน localStorage ของเครื่องคุณเท่านั้น</span>
        </div>

        <div class="form-group">
          <label class="form-label" for="conn-sheet-name">ชื่อไฟล์ Google Sheets</label>
          <input
            id="conn-sheet-name"
            class="input"
            type="text"
            value="${escapeHtml(cfg.spreadsheetName || 'Minimal Finance Pro')}"
          />
        </div>

        <div id="conn-test-status" class="form-hint"></div>
      </div>

      <div id="conn-demo-fields" class="stack-sm ${cfg.mode === 'bridge' ? 'hidden' : ''}">
        <div class="callout callout-warning">
          <span>ในโหมด Demo ข้อมูลทั้งหมดจะจำลองในเบราว์เซอร์ (localStorage) เพื่อทดสอบทุกฟีเจอร์ได้ทันทีโดยไม่แตะต้อง Google Sheets จริง</span>
        </div>
        <button type="button" class="btn btn-sm" id="btn-reset-demo">↺ รีเซ็ตข้อมูล Demo กลับเป็นค่าเริ่มต้น</button>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn" id="btn-conn-test">ทดสอบการเชื่อมต่อ</button>
      <button type="button" class="btn btn-primary" id="btn-conn-save">บันทึก & ซิงค์ข้อมูล</button>
    `,
    onMount: (root) => {
      let activeMode = cfg.mode === 'bridge' ? 'bridge' : 'demo';
      const seg = root.querySelector('#conn-mode-seg');
      const bridgeFields = root.querySelector('#conn-bridge-fields');
      const demoFields = root.querySelector('#conn-demo-fields');
      const testBtn = root.querySelector('#btn-conn-test');
      const statusEl = root.querySelector('#conn-test-status');

      const updateVisibility = () => {
        seg.querySelectorAll('.seg-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.mode === activeMode);
        });
        bridgeFields.classList.toggle('hidden', activeMode !== 'bridge');
        demoFields.classList.toggle('hidden', activeMode === 'bridge');
        testBtn.classList.toggle('hidden', activeMode !== 'bridge');
      };
      updateVisibility();

      seg.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        activeMode = btn.dataset.mode;
        updateVisibility();
      });

      root.querySelector('#btn-reset-demo')?.addEventListener('click', async () => {
        sheetsClient.resetDemoDb();
        showToast('รีเซ็ตข้อมูล Demo เรียบร้อยแล้ว', 'success');
        if (typeof onConnected === 'function') await onConnected();
        closeModal();
      });

      testBtn?.addEventListener('click', async () => {
        const url = root.querySelector('#conn-url').value.trim();
        const token = root.querySelector('#conn-token').value.trim();
        const sheetName = root.querySelector('#conn-sheet-name').value.trim() || 'Minimal Finance Pro';
        if (!url) {
          statusEl.textContent = '⚠️ กรุณาระบุ Endpoint URL ก่อนทดสอบ';
          return;
        }
        statusEl.textContent = '⏳ กำลังทดสอบการเชื่อมต่อ...';
        testBtn.disabled = true;
        try {
          const res = await sheetsClient.testConnection(url, token, sheetName);
          statusEl.textContent = `✅ เชื่อมต่อสำเร็จ! Spreadsheet: "${res.info?.spreadsheetName || sheetName}"`;
        } catch (err) {
          statusEl.textContent = `❌ เชื่อมต่อไม่สำเร็จ: ${err.message}`;
        } finally {
          testBtn.disabled = false;
        }
      });

      root.querySelector('#btn-conn-save')?.addEventListener('click', async () => {
        const url = root.querySelector('#conn-url').value.trim();
        const token = root.querySelector('#conn-token').value.trim();
        const sheetName = root.querySelector('#conn-sheet-name').value.trim() || 'Minimal Finance Pro';

        if (activeMode === 'bridge' && !url) {
          showToast('กรุณาระบุ Endpoint URL ก่อนบันทึก', 'warning');
          return;
        }

        sheetsClient.saveConfig({
          mode: activeMode,
          endpointUrl: url,
          apiToken: token,
          spreadsheetName: sheetName,
        });
        closeModal();
        showToast(
          activeMode === 'bridge' ? 'บันทึกการเชื่อมต่อ Live Sheets แล้ว กำลังซิงค์...' : 'สลับเป็น Demo Mode แล้ว',
          'success'
        );
        if (typeof onConnected === 'function') {
          await onConnected();
        }
      });
    },
  });
}
