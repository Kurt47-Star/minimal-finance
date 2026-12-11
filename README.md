# Minimal Finance Pro (Modular Web App)

Rebuilt from the legacy single-file Streamlit app (`app.py`) into a clean, modular **Vite + Vanilla ES Modules + Apache ECharts** personal finance web application with full **Light / Dark mode**, **Desktop & Mobile layout modes**, and 100% schema compatibility with your existing **`Minimal Finance Pro`** Google Sheets spreadsheet.

> Legacy files (`app.py`, `requirements.txt`, `my_finance_data.csv`) remain intact in the repository as a backup during transition.

---

## Project Architecture

```text
minimal-finance/
├── index.html                        # App shell, semantic navigation, theme preload
├── css/
│   ├── theme.css                     # Light & Dark design tokens, typography
│   ├── layout.css                    # Responsive Desktop & Mobile shells
│   └── components.css                # Cards, tables, modals, progress bars, forms
├── js/
│   ├── main.js                       # App bootstrap, view router, global controls
│   ├── api/
│   │   ├── sheetsClient.js           # Google Sheets bridge client (TTL cache, retry, Demo Sandbox)
│   │   └── mockData.js               # Realistic Thai demo dataset (all 9 worksheets)
│   ├── state/
│   │   └── store.js                  # Reactive centralized store + localStorage & URL persistence
│   ├── services/
│   │   ├── financeEngine.js          # Pure accounting, wallet balance, savings, EMI, cycle & budget math
│   │   ├── billCodec.js              # Multi-item prorated discount & column-7 bill metadata codec
│   │   ├── smartHelpers.js           # Persisted category sorting & 3-tier smart note suggestions
│   │   └── formatters.js             # THB currency, Buddhist Era (BE->CE) date parsing, Bangkok time
│   ├── components/
│   │   ├── walletStrip.js            # Multi-wallet balance cards + Net Wealth
│   │   ├── multiItemBuilder.js       # Multi-item bill editor + prorated discount + live Recheck summary
│   │   ├── goalAllocator.js          # Single & split savings goal allocator
│   │   ├── recentHistory.js          # Bill-grouped recent transactions list
│   │   └── modal.js                  # Toasts, success popup, Google Sheets Connection modal
│   └── views/
│       ├── transaction.js            # QuickAdds, Single & Multi-Item entry, Transfers, Savings, Investments
│       ├── dashboard.js              # Cycles, Wallet Calibration, KPIs, Budget Tracker, ECharts Analytics
│       ├── receivables.js            # Bill splitting, mark paid, waive & optional convert-to-expense
│       ├── goals.js                  # Priority-sorted goals, unallocated savings, inline editor
│       ├── loans.js                  # Multi-loan contracts, Goal principal sync, 0%+ EMI schedules
│       └── settings.js               # Wallets, Categories, QuickAdds, Bank Reconciliation & Raw Editor
├── bridge/
│   ├── google-apps-script/Code.gs    # Recommended zero-server Google Apps Script Web App bridge
│   └── node-proxy/server.js          # Optional self-hosted Node.js Express Service Account proxy
└── tests/
    └── financeEngine.test.js         # Vitest unit tests verifying exact parity with app.py formulas
```

---

## Quick Start (Local Development & Demo Mode)

```bash
npm install
npm run dev
```

Open the local URL printed by Vite. By default, the app starts in **Demo Sandbox Mode** (persisted in `localStorage`) so you can immediately test every view, chart, multi-item receipt, receivable, goal, and loan contract before connecting live Sheets.

### Build & Unit Tests

```bash
# Run unit tests (financeEngine, billCodec, smartHelpers, BE->CE date parsing)
npm test

# Build static production bundle (output in dist/)
npm run build
```

You can deploy the static `dist/` folder directly to **GitHub Pages**, **Vercel**, **Netlify**, or **Cloudflare Pages**.

---

## Connecting to Your Existing "Minimal Finance Pro" Google Sheet

For security, **no Google Service Account credentials are ever stored in client-side HTML/JS**. Choose either bridge option below:

### Option A: Google Apps Script Web App Bridge (Recommended — Free & Serverless)

1. Open your existing Google Sheet named **`Minimal Finance Pro`**.
2. Go to **Extensions → Apps Script**.
3. Delete any starter code in `Code.gs` and paste the full contents of [`bridge/google-apps-script/Code.gs`](bridge/google-apps-script/Code.gs).
4. Set a strong secret token in Apps Script:
   - Click **Project Settings** (gear icon on the left sidebar).
   - Scroll to **Script Properties** → click **Add script property**.
   - Property: `MFP_API_TOKEN`
   - Value: *(any strong secret string you invent, e.g. a 32-character random passphrase)*
   - Click **Save script properties**.
5. Deploy as a Web App:
   - Click **Deploy → New deployment**.
   - Click the gear icon beside *Select type* → choose **Web app**.
   - **Execute as:** `Me`
   - **Who has access:** `Anyone` *(requests without your `MFP_API_TOKEN` are rejected)*
   - Click **Deploy**, authorize permissions for Google Sheets, and copy the **Web app URL** (`https://script.google.com/macros/s/.../exec`).
6. Connect inside **Minimal Finance Pro**:
   - Click the **🔗 Link icon** (or the **Demo Mode** badge) in the top bar.
   - Switch to **☁️ Live Google Sheets**.
   - Paste your **Web app URL** and your **`MFP_API_TOKEN`**.
   - Click **ทดสอบการเชื่อมต่อ (Test Connection)** → then **บันทึก & ซิงค์ข้อมูล (Save & Sync)**.

### Option B: Optional Self-Hosted Node.js Service Account Proxy

If you prefer using your existing Google Service Account JSON on your own server or locally:

```bash
cd bridge/node-proxy
npm install
cp .env.example .env
```

Edit `bridge/node-proxy/.env`:
- Set `MFP_API_TOKEN` to a strong secret token.
- Set `SPREADSHEET_ID` to your Google Sheet ID (the segment after `/spreadsheets/d/` in the Sheet URL).
- Set `GOOGLE_APPLICATION_CREDENTIALS` to your Service Account JSON file path (or `GOOGLE_CREDENTIALS_JSON` inline).
- Make sure your Google Sheet is shared with the Service Account's `client_email` as **Editor**.

Start the proxy:

```bash
npm start
# Runs on http://localhost:8787/api/sheets
```

In the web app's **🔗 Connection Modal**, set the Endpoint URL to `http://localhost:8787/api/sheets` (or `/api/sheets` when running via `npm run dev` thanks to Vite's built-in proxy) and enter your `MFP_API_TOKEN`.

---

## Compatible Google Sheets Schema (All 9 Worksheets)

| Worksheet | Columns |
| --- | --- |
| **Sheet 1 (Main)** | `วันที่`, `ประเภท`, `หมวดหมู่`, `จำนวนเงิน`, `รายละเอียด`, `กระเป๋า`, `รหัสบิล` |
| **`QuickAdds`** | `ชื่อปุ่ม`, `ประเภท`, `หมวดหมู่`, `จำนวนเงิน` |
| **`Categories`** | `ประเภท`, `หมวดหมู่หลัก`, `หมวดหมู่ย่อย` |
| **`Loans`** | `เงินต้น`, `อัตราดอกเบี้ยปี`, `ระยะเวลาเดือน`, `งวดที่จ่ายแล้ว`, `เดือนปีที่จ่ายล่าสุด`, `ชื่อสัญญา`, `แหล่งเงิน (Goal)`, `กระเป๋าที่รับเงิน`, `สถานะ` |
| **`Cycles`** | `ชื่อรอบบัญชี`, `เริ่มต้น`, `สิ้นสุด`, `สถานะ`, `ยอดยกมา`, `เงินจริงกรุงไทย` |
| **`Receivables`** | `ID`, `ชื่อคนติดเงิน`, `รายการ/รายละเอียด`, `จำนวนเงิน`, `กระเป๋าที่จ่าย`, `วันที่สร้าง`, `สถานะ`, `วันที่คืน` |
| **`Goals`** | `ไอคอน`, `ชื่อเป้าหมาย`, `เป้าหมาย (บาท)`, `สะสมแล้ว (บาท)`, `ความสำคัญ` |
| **`Wallets`** | `ชื่อกระเป๋า` |
| **`Budgets`** | `หมวดหมู่เป้าหมาย`, `งบประมาณ (บาท)` |
