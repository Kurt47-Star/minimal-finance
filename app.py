import datetime
import json
import gspread
from google.oauth2.service_account import Credentials
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st

# ตั้งค่าหน้าจอเริ่มต้น
st.set_page_config(
    page_title="Minimal Finance Pro",
    layout="wide",
    initial_sidebar_state="expanded",
)

# 🔤 CSS สไตล์ Soft UI ที่รองรับทั้ง Light & Dark Mode
st.markdown(
    """
<style>
@import url('https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;500;600;700&family=Prompt:wght@300;400;500;600&display=swap');
html, body, [class*="css"] {
    font-family: 'Poppins', 'Prompt', sans-serif !important;
}
h1, h2, h3 { font-weight: 700; color: var(--text-color); }
.stButton>button {
    border-radius: 12px;
    font-weight: 500;
    padding: 10px;
    border: 1px solid var(--border-color);
    background-color: var(--secondary-background-color);
    color: var(--text-color);
    box-shadow: 0 4px 6px rgba(0, 0, 0, 0.05);
    transition: all 0.3s ease;
}
.stButton>button:hover {
    border-color: #f9744b;
    color: #f9744b;
    transform: translateY(-2px);
}
.quick-add-text { font-size: 18px; font-weight: 600; margin-bottom: 8px; color: var(--text-color); opacity: 0.9; }
.metric-card {
    background-color: var(--secondary-background-color);
    padding: 24px;
    border-radius: 20px;
    text-align: left;
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.04);
    border: 1px solid var(--border-color);
    margin-bottom: 1rem;
}
.metric-title { font-size: 15px; font-weight: 500; opacity: 0.7; margin-bottom: 5px; color: var(--text-color); }
.metric-value { color: var(--text-color); font-size: 32px; font-weight: 700; margin: 0; line-height: 1.2; }
.metric-currency { color: var(--text-color); opacity: 0.5; font-size: 14px; font-weight: 500; margin-top: 5px; }
input[type=number]::-webkit-inner-spin-button, input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
</style>
""",
    unsafe_allow_html=True,
)

st.title("Minimal Finance Pro")

# 🌍 บังคับโซนเวลาแอปให้อยู่ในเขตประเทศไทย (UTC+7)
TZ_TH = datetime.timezone(datetime.timedelta(hours=7))

# 🧹 ตัวแปรนับรอบการส่งฟอร์ม เพื่อล้างค่าช่องกรอกข้อมูล
if "form_ver" not in st.session_state:
  st.session_state.form_ver = 0

# 💾 จัดการค่าเริ่มต้นของการจัดเรียงหมวดหมู่
SORT_MODES = ["🔤 ตัวอักษร", "🕒 ล่าสุด", "🔥 เยอะที่สุด"]
saved_sort_mode = st.query_params.get("cat_sort", "🕒 ล่าสุด")
default_sort_idx = (
    SORT_MODES.index(saved_sort_mode) if saved_sort_mode in SORT_MODES else 1
)

# 🎉 ระบบแสดง Pop-up แจ้งเตือนเมื่อบันทึกรายการสำเร็จ (HTML บรรทัดเดียว ป้องกันกล่องโค้ด)
if hasattr(st, "dialog"):

  @st.dialog("✅ บันทึกรายการสำเร็จ!")
  def show_success_modal(info):
    note_val = info.get("note", "")
    bill_items = info.get("bill_items", [])
    bill_disc = float(info.get("bill_discount", 0.0))
    bill_sub = float(info.get("bill_subtotal", info["amt"]))

    disc_html = (
        f"<p style='font-size: 13px; color: #2a9d8f; margin: 4px 0;'>"
        f"🏷️ ยอดเต็ม ฿{bill_sub:,.2f} • ส่วนลด -฿{bill_disc:,.2f}</p>"
        if bill_disc > 0
        else ""
    )
    note_html = (
        f"<p style='font-size: 13px; opacity: 0.6; margin-top: 6px;'>📝 Note:"
        f" {note_val}</p>"
        if note_val
        else ""
    )

    items_html = ""
    if bill_items:
      lines = []
      for bi in bill_items:
        label_txt = bi["note"] if bi["note"] else bi["cat"]
        if bill_disc > 0 and abs(bi["orig"] - bi["net"]) >= 0.01:
          lines.append(
              f"<div style='display:flex; justify-content:space-between;"
              f" font-size:13px; padding:2px 0;'><span>• {label_txt}</span>"
              f"<span>฿{bi['net']:,.2f} <span style='opacity:0.5;'>(ป้าย"
              f" ฿{bi['orig']:,.2f})</span></span></div>"
          )
        else:
          lines.append(
              f"<div style='display:flex; justify-content:space-between;"
              f" font-size:13px; padding:2px 0;'><span>• {label_txt}</span>"
              f"<span>฿{bi['net']:,.2f}</span></div>"
          )
      items_html = (
          "<div style='text-align:left; background: rgba(128,128,128,0.08);"
          " border-radius: 10px; padding: 10px 14px; margin-top: 10px;'>"
          + "".join(lines)
          + "</div>"
      )

    modal_html = (
        "<div style='text-align: center; padding: 12px 0;'>"
        "<div style='font-size: 50px; margin-bottom: 4px;'>🎉</div>"
        f"<h2 style='color: #2a9d8f; margin: 0;'>฿{info['amt']:,.2f}</h2>"
        f"{disc_html}"
        "<p style='font-size: 16px; font-weight: 600; margin: 8px 0 4px 0;'>"
        f"{info['type']} • {info['cat']}</p>"
        "<p style='font-size: 14px; opacity: 0.7; margin: 0;'>"
        f"💳 กระเป๋า: {info['wallet']}</p>"
        f"{note_html}{items_html}</div>"
    )
    st.markdown(modal_html, unsafe_allow_html=True)
    if st.button("ตกลง (ปิดหน้าต่าง)", use_container_width=True):
      st.rerun()


if "tx_success_popup" in st.session_state:
  info = st.session_state.pop("tx_success_popup")
  if hasattr(st, "dialog"):
    show_success_modal(info)
  else:
    st.toast(f"✅ บันทึกสำเร็จ: {info['cat']} (฿{info['amt']:,.2f})", icon="🎉")
    st.success(
        f"🎉 **บันทึกรายการสำเร็จ!** | **{info['type']}** - {info['cat']} จำนวน"
        f" **฿{info['amt']:,.2f}** ({info['wallet']})"
    )


# --- ระบบเชื่อมต่อคลาวด์ ---
@st.cache_resource
def init_connection():
  creds_dict = json.loads(st.secrets["google_credentials"])
  scopes = [
      "https://www.googleapis.com/auth/spreadsheets",
      "https://www.googleapis.com/auth/drive",
  ]
  creds = Credentials.from_service_account_info(creds_dict, scopes=scopes)
  return gspread.authorize(creds)


client = init_connection()
spreadsheet_name = "Minimal Finance Pro"

LOAN_HEADERS = [
    "เงินต้น",
    "อัตราดอกเบี้ยปี",
    "ระยะเวลาเดือน",
    "งวดที่จ่ายแล้ว",
    "เดือนปีที่จ่ายล่าสุด",
    "ชื่อสัญญา",
    "แหล่งเงิน (Goal)",
    "กระเป๋าที่รับเงิน",
    "สถานะ",
]


# 🚀 ระบบ Smart Cache (ไม่มีคำสั่ง resize ตัดแถว)
@st.cache_resource(ttl=3600)
def get_google_sheets():
  try:
    sh = client.open(spreadsheet_name)
  except Exception:
    return None, None, None, None, None, None, None, None, None

  sheet_main = sh.sheet1

  # ตรวจสอบและเพิ่มหัวคอลัมน์ที่ 7 'รหัสบิล' อัตโนมัติ (ไม่แตะต้องจำนวนแถวเดิม)
  try:
    headers_main = sheet_main.row_values(1)
    if headers_main and str(headers_main[0]).strip() == "วันที่":
      if sheet_main.col_count < 7:
        sheet_main.add_cols(7 - sheet_main.col_count)
      if len(headers_main) < 7 or str(headers_main[6]).strip() != "รหัสบิล":
        sheet_main.update_cell(1, 7, "รหัสบิล")
  except Exception:
    pass

  try:
    sheet_qa = sh.worksheet("QuickAdds")
  except:
    sheet_qa = sh.add_worksheet(title="QuickAdds", rows="50", cols="5")
    sheet_qa.append_row(["ชื่อปุ่ม", "ประเภท", "หมวดหมู่", "จำนวนเงิน"])

  try:
    sheet_cat = sh.worksheet("Categories")
  except:
    sheet_cat = sh.add_worksheet(title="Categories", rows="100", cols="3")
    sheet_cat.append_row(["ประเภท", "หมวดหมู่หลัก", "หมวดหมู่ย่อย"])

  # อัปเกรดชีต Loans ให้รองรับ Multi-Loan (9 คอลัมน์) โดยไม่กระทบข้อมูลเดิม
  try:
    sheet_loan = sh.worksheet("Loans")
    if sheet_loan.col_count < len(LOAN_HEADERS):
      sheet_loan.add_cols(len(LOAN_HEADERS) - sheet_loan.col_count)
    existing_loan_headers = sheet_loan.row_values(1)
    if len(existing_loan_headers) < len(LOAN_HEADERS):
      for col_i in range(len(existing_loan_headers) + 1, len(LOAN_HEADERS) + 1):
        sheet_loan.update_cell(1, col_i, LOAN_HEADERS[col_i - 1])
  except:
    sheet_loan = sh.add_worksheet(
        title="Loans", rows="30", cols=str(len(LOAN_HEADERS))
    )
    sheet_loan.append_row(LOAN_HEADERS)
    sheet_loan.append_row([
        10000.0,
        15.0,
        12,
        0,
        "",
        "สัญญาเริ่มต้น #1",
        "📦 คลังออมทั่วไป",
        "🏦 กรุงไทย",
        "🟢 กำลังผ่อน",
    ])

  try:
    sheet_cycle = sh.worksheet("Cycles")
  except:
    sheet_cycle = sh.add_worksheet(title="Cycles", rows="50", cols="10")
    sheet_cycle.append_row([
        "ชื่อรอบบัญชี",
        "เริ่มต้น",
        "สิ้นสุด",
        "สถานะ",
        "ยอดยกมา",
        "เงินจริงกรุงไทย",
    ])
    sheet_cycle.append_row([
        "July 2026",
        "2026-06-25 00:00:00",
        "2026-07-31 23:59:59",
        "CLOSED",
        0.0,
        2501.0,
    ])
    sheet_cycle.append_row([
        "August 2026",
        "2026-08-01 23:18:00",
        "2026-08-29 20:18:26",
        "CLOSED",
        2501.0,
        2501.0,
    ])
    sheet_cycle.append_row(
        ["September 2026", "2026-08-29 20:18:27", "", "ACTIVE", 0.0, 0.0]
    )

  try:
    sheet_debt = sh.worksheet("Receivables")
  except:
    sheet_debt = sh.add_worksheet(title="Receivables", rows="50", cols="8")
    sheet_debt.append_row([
        "ID",
        "ชื่อคนติดเงิน",
        "รายการ/รายละเอียด",
        "จำนวนเงิน",
        "กระเป๋าที่จ่าย",
        "วันที่สร้าง",
        "สถานะ",
        "วันที่คืน",
    ])

  try:
    sheet_goal = sh.worksheet("Goals")
    headers_goal = sheet_goal.row_values(1)
    if len(headers_goal) < 5 or headers_goal[4] != "ความสำคัญ":
      sheet_goal.update_cell(1, 5, "ความสำคัญ")
  except:
    sheet_goal = sh.add_worksheet(title="Goals", rows="30", cols="5")
    sheet_goal.append_row(
        ["ไอคอน", "ชื่อเป้าหมาย", "เป้าหมาย (บาท)", "สะสมแล้ว (บาท)", "ความสำคัญ"]
    )
    sheet_goal.append_row([
        "✈️",
        "GRE / Future Studies Fund",
        100000.0,
        0.0,
        "🔥 สูง (High)",
    ])

  try:
    sheet_wallet = sh.worksheet("Wallets")
  except:
    sheet_wallet = sh.add_worksheet(title="Wallets", rows="30", cols="3")
    sheet_wallet.append_row(["ชื่อกระเป๋า"])
    sheet_wallet.append_row(["🏦 กรุงไทย"])
    sheet_wallet.append_row(["📱 TrueMoney Wallet"])
    sheet_wallet.append_row(["🌸 ออมสิน"])

  try:
    sheet_budget = sh.worksheet("Budgets")
  except:
    sheet_budget = sh.add_worksheet(title="Budgets", rows="50", cols="2")
    sheet_budget.append_row(["หมวดหมู่เป้าหมาย", "งบประมาณ (บาท)"])
    sheet_budget.append_row(["อาหาร/เครื่องดื่ม", 5000.0])

  return (
      sheet_main,
      sheet_qa,
      sheet_cat,
      sheet_loan,
      sheet_cycle,
      sheet_debt,
      sheet_goal,
      sheet_wallet,
      sheet_budget,
  )


(
    sheet,
    qa_sheet,
    cat_sheet,
    loan_sheet,
    cycle_sheet,
    debt_sheet,
    goal_sheet,
    wallet_sheet,
    budget_sheet,
) = get_google_sheets()

if sheet is None:
  st.error(f"❌ หาไฟล์ Google Sheets ที่ชื่อ '{spreadsheet_name}' ไม่เจอครับ")
  st.stop()


# --- ฟังก์ชันโหลดข้อมูลแยก Cache ---
@st.cache_data(ttl=60)
def fetch_main_data():
  return sheet.get_all_values()


@st.cache_data(ttl=3600)
def fetch_quick_adds():
  return qa_sheet.get_all_records()


@st.cache_data(ttl=3600)
def fetch_categories():
  return cat_sheet.get_all_records()


@st.cache_data(ttl=60)
def fetch_loans():
  return loan_sheet.get_all_values()


@st.cache_data(ttl=60)
def fetch_cycles():
  return cycle_sheet.get_all_records()


@st.cache_data(ttl=60)
def fetch_receivables():
  return debt_sheet.get_all_records()


@st.cache_data(ttl=60)
def fetch_goals():
  return goal_sheet.get_all_records()


@st.cache_data(ttl=60)
def fetch_wallets():
  return wallet_sheet.get_all_records()


@st.cache_data(ttl=60)
def fetch_budgets():
  return budget_sheet.get_all_records()


def parse_custom_time(time_str, default_time):
  try:
    parts = str(time_str).strip().split(":")
    if len(parts) == 3:
      return datetime.time(int(parts[0]), int(parts[1]), int(parts[2]))
    elif len(parts) == 2:
      return datetime.time(int(parts[0]), int(parts[1]), 0)
  except Exception:
    pass
  return default_time


def parse_clean_datetime(date_series):
  s = date_series.astype(str).str.strip()
  dt = pd.to_datetime(s, format="mixed", errors="coerce")
  if dt.isna().any():
    dt_alt = pd.to_datetime(s, format="mixed", dayfirst=True, errors="coerce")
    dt = dt.fillna(dt_alt)
  return dt


# 🧾 ระบบคำนวณส่วนลดเฉลี่ยตามสัดส่วน & อ่าน Metadata รหัสบิล
def prorate_discount(item_prices, discount_amt):
  """เฉลี่ยส่วนลดท้ายบิลตามสัดส่วนราคาลงแต่ละรายการ เพื่อให้ผลรวมตรงกับยอดตัดบัญชีจริงทุกสตางค์"""
  prices = [float(p) for p in item_prices]
  subtotal = round(sum(prices), 2)
  discount = round(max(0.0, float(discount_amt)), 2)
  net_total = round(subtotal - discount, 2)

  if subtotal <= 0 or discount <= 0:
    return [round(p, 2) for p in prices], subtotal, 0.0, subtotal

  net_items = []
  running_sum = 0.0
  for i, p in enumerate(prices):
    if i == len(prices) - 1:
      net_p = round(net_total - running_sum, 2)
    else:
      share = discount * (p / subtotal)
      net_p = round(p - share, 2)
      running_sum = round(running_sum + net_p, 2)
    net_items.append(net_p)
  return net_items, subtotal, discount, net_total


def build_bill_meta(bill_id, orig_price, subtotal, discount, net_total, shop=""):
  clean_shop = str(shop).replace("|", " ").replace("=", " ").strip()
  meta = (
      f"{bill_id}|orig={orig_price:.2f}|sub={subtotal:.2f}"
      f"|disc={discount:.2f}|net={net_total:.2f}"
  )
  if clean_shop:
    meta += f"|shop={clean_shop}"
  return meta


def parse_bill_meta(meta_str):
  s = str(meta_str).strip()
  res = {
      "bill_id": "",
      "orig": None,
      "sub": None,
      "disc": 0.0,
      "net": None,
      "shop": "",
  }
  if not s or s.lower() == "nan":
    return res
  parts = s.split("|")
  res["bill_id"] = parts[0].strip()
  for p in parts[1:]:
    if "=" in p:
      k, v = p.split("=", 1)
      k = k.strip()
      v = v.strip()
      if k == "shop":
        res["shop"] = v
      else:
        try:
          res[k] = float(v)
        except ValueError:
          pass
  return res


def build_grouped_history(df_source, max_entries=None):
  """รวมรายการที่มี บิล_ID เดียวกันเป็นการ์ดบิลก้อนใหญ่ พร้อมรายการย่อยด้านใน"""
  if df_source.empty:
    return []
  df_s = df_source.sort_values(by="วันเวลา", ascending=False).copy()
  entries = []
  seen_bills = set()

  for _, r in df_s.iterrows():
    b_id = str(r.get("บิล_ID", "")).strip()
    if b_id:
      if b_id in seen_bills:
        continue
      seen_bills.add(b_id)
      bill_rows = df_s[df_s["บิล_ID"] == b_id]
      net_sum = round(float(bill_rows["จำนวนเงิน"].sum()), 2)
      disc_val = (
          float(bill_rows["ส่วนลดบิล"].iloc[0])
          if "ส่วนลดบิล" in bill_rows.columns
          and pd.notnull(bill_rows["ส่วนลดบิล"].iloc[0])
          else 0.0
      )
      sub_raw = (
          bill_rows["ยอดเต็มบิล"].iloc[0]
          if "ยอดเต็มบิล" in bill_rows.columns
          else None
      )
      sub_val = (
          float(sub_raw) if pd.notnull(sub_raw) else round(net_sum + disc_val, 2)
      )
      shop_val = (
          str(bill_rows["ร้านค้าบิล"].iloc[0]).strip()
          if "ร้านค้าบิล" in bill_rows.columns
          else ""
      )

      items = []
      for _, br in bill_rows.iterrows():
        orig_p = br.get("ราคาป้าย", None)
        items.append({
            "cat": str(br["หมวดหมู่"]).strip(),
            "main_cat": str(br["หมวดหมู่หลัก"]).strip(),
            "sub_cat": str(br["หมวดหมู่ย่อย"]).strip(),
            "note": str(br["รายละเอียด"]).strip(),
            "net": float(br["จำนวนเงิน"]),
            "orig": (
                float(orig_p) if pd.notnull(orig_p) else float(br["จำนวนเงิน"])
            ),
        })

      entries.append({
          "is_bill": True,
          "bill_id": b_id,
          "date": str(r["วันที่"])[:16],
          "type": str(r["ประเภท"]).strip(),
          "wallet": str(r["กระเป๋า"]).strip(),
          "net_total": net_sum,
          "subtotal": sub_val,
          "discount": disc_val,
          "shop": shop_val,
          "items": items,
      })
    else:
      entries.append({
          "is_bill": False,
          "date": str(r["วันที่"])[:16],
          "type": str(r["ประเภท"]).strip(),
          "cat": str(r["หมวดหมู่"]).strip(),
          "note": str(r["รายละเอียด"]).strip(),
          "wallet": str(r["กระเป๋า"]).strip(),
          "net_total": float(r["จำนวนเงิน"]),
      })

    if max_entries and len(entries) >= max_entries:
      break
  return entries


def find_matching_advance_row(all_rows, created_str, debtor_name, amount_val):
  """ค้นหาหมายเลขแถว (1-based) ของรายการ '🤝 เงินทดจ่าย' ในชีตหลักเพื่อแปลงเป็นรายจ่ายโดยไม่หักเงินซ้ำ"""
  target_amt = float(amount_val)
  created_clean = str(created_str).strip()
  debtor_clean = str(debtor_name).strip()

  for i, row in enumerate(all_rows):
    if len(row) < 4:
      continue
    r_date = str(row[0]).strip()
    r_type = str(row[1]).strip()
    try:
      r_amt = float(row[3])
    except (ValueError, TypeError):
      continue
    if "เงินทดจ่าย" in r_type and "รับคืน" not in r_type:
      if r_date == created_clean and abs(r_amt - target_amt) < 0.01:
        return i + 1

  for i, row in enumerate(all_rows):
    if len(row) < 4:
      continue
    r_type = str(row[1]).strip()
    r_cat = str(row[2]).strip()
    try:
      r_amt = float(row[3])
    except (ValueError, TypeError):
      continue
    if "เงินทดจ่าย" in r_type and "รับคืน" not in r_type:
      if (
          debtor_clean
          and debtor_clean in r_cat
          and abs(r_amt - target_amt) < 0.01
      ):
        return i + 1

  return None


def calculate_emi_schedule(P, annual_r, n):
  """คำนวณตารางผ่อนชำระ EMI รองรับทั้งกรณีมีดอกเบี้ยและดอกเบี้ย 0%"""
  n = max(1, int(n))
  r = (float(annual_r) / 100.0) / 12.0
  if r == 0:
    emi = float(P) / n
  else:
    emi = float(P) * (r * (1 + r) ** n) / ((1 + r) ** n - 1)

  schedule = []
  balance = float(P)
  for month in range(1, n + 1):
    interest_payment = balance * r
    principal_payment = emi - interest_payment
    balance = max(0.0, balance - principal_payment)
    schedule.append({
        "งวดที่": month,
        "ยอดชำระ (EMI)": emi,
        "ตัดเงินต้น": principal_payment,
        "จ่ายดอกเบี้ย": interest_payment,
        "เงินต้นคงเหลือ": balance,
    })
  return emi, pd.DataFrame(schedule)


def load_loans_df(default_wallet="🏦 กรุงไทย"):
  raw_rows = fetch_loans()
  if not raw_rows or len(raw_rows) <= 1:
    return pd.DataFrame(columns=LOAN_HEADERS + ["sheet_row"])

  parsed = []
  for idx, row in enumerate(raw_rows[1:], start=2):
    if not any(str(cell).strip() for cell in row):
      continue
    padded = list(row) + [""] * (len(LOAN_HEADERS) - len(row))
    padded = padded[: len(LOAN_HEADERS)]
    try:
      p_val = float(padded[0])
    except (ValueError, TypeError):
      continue
    if p_val <= 0:
      continue
    try:
      r_val = float(padded[1])
    except (ValueError, TypeError):
      r_val = 0.0
    try:
      m_val = max(1, int(float(padded[2])))
    except (ValueError, TypeError):
      m_val = 12
    try:
      paid_val = max(0, int(float(padded[3])))
    except (ValueError, TypeError):
      paid_val = 0

    last_paid = str(padded[4]).strip()
    title = str(padded[5]).strip() or f"สัญญา #{len(parsed) + 1}"
    source_goal = str(padded[6]).strip() or "📦 คลังออมทั่วไป"
    recv_wallet = str(padded[7]).strip() or default_wallet
    status = str(padded[8]).strip()
    if not status:
      status = "✅ ปิดสัญญาแล้ว" if paid_val >= m_val else "🟢 กำลังผ่อน"

    parsed.append({
        "เงินต้น": p_val,
        "อัตราดอกเบี้ยปี": r_val,
        "ระยะเวลาเดือน": m_val,
        "งวดที่จ่ายแล้ว": paid_val,
        "เดือนปีที่จ่ายล่าสุด": last_paid,
        "ชื่อสัญญา": title,
        "แหล่งเงิน (Goal)": source_goal,
        "กระเป๋าที่รับเงิน": recv_wallet,
        "สถานะ": status,
        "sheet_row": idx,
    })
  return pd.DataFrame(parsed)


def load_data():
  records = fetch_main_data()
  if not records:
    return pd.DataFrame(
        columns=[
            "วันที่",
            "ประเภท",
            "หมวดหมู่",
            "จำนวนเงิน",
            "รายละเอียด",
            "กระเป๋า",
            "รหัสบิล",
            "หมวดหมู่หลัก",
            "หมวดหมู่ย่อย",
            "วันเวลา",
            "วันที่_date",
            "บิล_ID",
            "ราคาป้าย",
            "ยอดเต็มบิล",
            "ส่วนลดบิล",
            "ร้านค้าบิล",
        ]
    )

  df = pd.DataFrame(records)
  while len(df.columns) < 7:
    df[len(df.columns)] = ""
  df = df.iloc[:, :7]
  df.columns = [
      "วันที่",
      "ประเภท",
      "หมวดหมู่",
      "จำนวนเงิน",
      "รายละเอียด",
      "กระเป๋า",
      "รหัสบิล",
  ]

  df = df[df["วันที่"].astype(str).str.strip() != "วันที่"]
  df = df[df["วันที่"].astype(str).str.strip() != ""]
  df = df.reset_index(drop=True)

  parsed_time = parse_clean_datetime(df["วันที่"])
  df["วันเวลา"] = parsed_time.apply(
      lambda x: (
          x.replace(year=x.year - 543)
          if pd.notnull(x) and x.year > 2400
          else x
      )
  )
  df["วันที่"] = (
      df["วันเวลา"]
      .dt.strftime("%Y-%m-%d %H:%M:%S")
      .fillna(df["วันที่"].astype(str))
  )
  df["วันที่_date"] = df["วันเวลา"].dt.date
  df["จำนวนเงิน"] = pd.to_numeric(df["จำนวนเงิน"], errors="coerce").fillna(0.0)
  df["ประเภท"] = df["ประเภท"].astype(str).str.strip()
  df["หมวดหมู่"] = df["หมวดหมู่"].astype(str).str.strip()
  df["รายละเอียด"] = df["รายละเอียด"].astype(str).str.strip()
  df["กระเป๋า"] = (
      df["กระเป๋า"]
      .fillna("🏦 กรุงไทย")
      .astype(str)
      .str.strip()
      .replace("", "🏦 กรุงไทย")
  )
  df["รหัสบิล"] = df["รหัสบิล"].fillna("").astype(str).str.strip()
  df["หมวดหมู่หลัก"] = df["หมวดหมู่"].apply(
      lambda x: str(x).split(":")[0].strip() if pd.notnull(x) else "ทั่วไป"
  )
  df["หมวดหมู่ย่อย"] = df["หมวดหมู่"].apply(
      lambda x: (
          str(x).split(":")[1].strip()
          if pd.notnull(x) and ":" in str(x)
          else "ทั่วไป"
      )
  )

  # แตกข้อมูล Metadata ของบิลรวมไว้ใช้งานในหน้าประวัติและ Explorer
  parsed_meta = df["รหัสบิล"].apply(parse_bill_meta)
  df["บิล_ID"] = parsed_meta.apply(lambda d: d["bill_id"])
  df["ราคาป้าย"] = parsed_meta.apply(lambda d: d["orig"])
  df["ยอดเต็มบิล"] = parsed_meta.apply(lambda d: d["sub"])
  df["ส่วนลดบิล"] = parsed_meta.apply(lambda d: d["disc"])
  df["ร้านค้าบิล"] = parsed_meta.apply(lambda d: d["shop"])
  return df


def load_categories():
  records = fetch_categories()
  df = (
      pd.DataFrame(records)
      if records
      else pd.DataFrame(columns=["ประเภท", "หมวดหมู่หลัก", "หมวดหมู่ย่อย"])
  )
  cat_dict = {
      "📥 รายรับ": {},
      "💸 รายจ่าย": {},
      "🐷 เงินออม": {},
      "📈 เงินลงทุน": {},
  }
  for _, row in df.iterrows():
    p = str(row["ประเภท"]).strip()
    m = str(row["หมวดหมู่หลัก"]).strip()
    y = str(row["หมวดหมู่ย่อย"]).strip()
    if p in cat_dict:
      if m not in cat_dict[p]:
        cat_dict[p][m] = []
      if y and y not in cat_dict[p][m]:
        cat_dict[p][m].append(y)
  return df, cat_dict


df = load_data()
qa_records = fetch_quick_adds()
qa_df = (
    pd.DataFrame(qa_records)
    if qa_records
    else pd.DataFrame(columns=["ชื่อปุ่ม", "ประเภท", "หมวดหมู่", "จำนวนเงิน"])
)
cat_raw_df, SUB_CATEGORIES = load_categories()


# 🔀 ฟังก์ชันจัดเรียง Categories & Sub-categories
def get_sorted_categories(
    df_source, raw_options, sort_by="🔤 ตัวอักษร", is_sub=False, parent_cat=None
):
  if not raw_options:
    return ["ทั่วไป"]

  if sort_by == "🔤 ตัวอักษร":
    return sorted(list(raw_options))

  df_filtered = df_source.copy()
  col_target = "หมวดหมู่ย่อย" if is_sub else "หมวดหมู่หลัก"

  if is_sub and parent_cat:
    df_filtered = df_filtered[df_filtered["หมวดหมู่หลัก"] == parent_cat]

  if df_filtered.empty:
    return sorted(list(raw_options))

  if sort_by == "🔥 เยอะที่สุด":
    counts = df_filtered[col_target].value_counts()
    return sorted(
        list(raw_options), key=lambda x: counts.get(x, 0), reverse=True
    )

  elif sort_by == "🕒 ล่าสุด":
    last_times = df_filtered.groupby(col_target)["วันเวลา"].max()
    min_time = pd.Timestamp.min
    return sorted(
        list(raw_options),
        key=lambda x: last_times.get(x, min_time),
        reverse=True,
    )

  return sorted(list(raw_options))


# 💡 ฟังก์ชันวิเคราะห์ประวัติโน้ตเก่า เพื่อทำนายคำแนะนำตามหมวดหมู่ (Smart Predictive Notes)
def get_smart_note_suggestions(df_source, main_cat, sub_cat, limit=12):
  if df_source.empty or "รายละเอียด" not in df_source.columns:
    return []

  valid = df_source.dropna(subset=["รายละเอียด"]).copy()
  valid["รายละเอียด"] = valid["รายละเอียด"].astype(str).str.strip()
  valid = valid[
      (valid["รายละเอียด"] != "")
      & (valid["รายละเอียด"] != "nan")
      & (valid["รายละเอียด"] != "บันทึกด่วน")
  ]

  if valid.empty:
    return []

  exact_match = valid[
      (valid["หมวดหมู่หลัก"] == main_cat) & (valid["หมวดหมู่ย่อย"] == sub_cat)
  ]
  main_match = valid[valid["หมวดหมู่หลัก"] == main_cat]

  suggestions = []

  def rank_notes(df_sub):
    if df_sub.empty:
      return []
    grp = (
        df_sub.groupby("รายละเอียด")
        .agg(count=("วันที่", "count"), latest=("วันเวลา", "max"))
        .sort_values(by=["count", "latest"], ascending=[False, False])
    )
    return list(grp.index)

  for n in rank_notes(exact_match):
    if n not in suggestions:
      suggestions.append(n)

  for n in rank_notes(main_match):
    if n not in suggestions:
      suggestions.append(n)

  for n in rank_notes(valid):
    if n not in suggestions:
      suggestions.append(n)

  return suggestions[:limit]


budgets_data = fetch_budgets()
df_budgets = (
    pd.DataFrame(budgets_data)
    if budgets_data
    else pd.DataFrame(columns=["หมวดหมู่เป้าหมาย", "งบประมาณ (บาท)"])
)

wallets_data = fetch_wallets()
df_wallets = (
    pd.DataFrame(wallets_data)
    if wallets_data
    else pd.DataFrame(columns=["ชื่อกระเป๋า"])
)
wallet_list = [
    str(w).strip()
    for w in df_wallets["ชื่อกระเป๋า"].tolist()
    if pd.notnull(w) and str(w).strip() != ""
]
if not wallet_list:
  wallet_list = ["🏦 กรุงไทย", "📱 TrueMoney Wallet", "🌸 ออมสิน"]

df_loans = load_loans_df(wallet_list[0] if wallet_list else "🏦 กรุงไทย")

goals_data = fetch_goals()
df_goals = (
    pd.DataFrame(goals_data)
    if goals_data
    else pd.DataFrame(
        columns=[
            "ไอคอน",
            "ชื่อเป้าหมาย",
            "เป้าหมาย (บาท)",
            "สะสมแล้ว (บาท)",
            "ความสำคัญ",
        ]
    )
)
if "ความสำคัญ" not in df_goals.columns:
  df_goals["ความสำคัญ"] = "⭐ ปานกลาง (Medium)"

PRIORITY_LEVELS = [
    "🚀 ด่วนที่สุด (Critical)",
    "🔥 สูง (High)",
    "⭐ ปานกลาง (Medium)",
    "🟢 ต่ำ (Low)",
    "🧊 เผื่อไว้ (Optional)",
]


def calculate_savings_metrics(df_source):
  if df_source.empty or "ประเภท" not in df_source.columns:
    return 0.0, 0.0, 0.0, 0.0, 0.0, 0.0
  dep_mask = (
      df_source["ประเภท"]
      .astype(str)
      .str.contains("ออม|save|saving", case=False, na=False)
      | df_source["หมวดหมู่"]
      .astype(str)
      .str.contains(
          "ฝากออม|ออมเงิน|เงินออม|เก็บออม|aomsin|ออมสิน",
          case=False,
          na=False,
      )
      | df_source["รายละเอียด"]
      .astype(str)
      .str.contains("ออมสิน|aomsin|เงินออม", case=False, na=False)
  ) & ~df_source["ประเภท"].astype(str).str.contains(
      "ถอน|กู้|คืน|รายจ่าย|โอนย้าย|transfer|ปรับยอด", case=False, na=False
  )

  with_mask = (
      df_source["ประเภท"]
      .astype(str)
      .str.contains("ถอน.*ออม|ออม.*ถอน", case=False, na=False)
  )
  loan_mask = df_source["ประเภท"].astype(str).str.contains(
      "กู้.*ออม|ออม.*กู้", case=False, na=False
  ) & ~df_source["ประเภท"].astype(str).str.contains(
      "คืน", case=False, na=False
  )
  repay_mask = (
      df_source["ประเภท"]
      .astype(str)
      .str.contains("คืน.*กู้|กู้.*คืน", case=False, na=False)
  )

  dep_val = float(df_source[dep_mask]["จำนวนเงิน"].sum())
  with_val = float(df_source[with_mask]["จำนวนเงิน"].sum())
  loan_val = float(df_source[loan_mask]["จำนวนเงิน"].sum())
  repay_val = float(df_source[repay_mask]["จำนวนเงิน"].sum())

  net_flow = dep_val + repay_val - with_val - loan_val
  outstanding = loan_val - repay_val
  return dep_val, with_val, loan_val, repay_val, net_flow, outstanding


_, _, _, _, total_sav_now, outstanding_loan = calculate_savings_metrics(df)


# 💰 ฟังก์ชันคำนวณยอดเงินคงเหลือทุกกระเป๋า
def compute_wallet_balances(df_target, wallet_list_Input):
  def is_transfer_row(row_type):
    t = str(row_type).strip().lower()
    return "โอนย้าย" in t or "transfer" in t

  def is_income_type(row_type):
    v = str(row_type).strip()
    return bool(
        "รายรับ" in v
        or "ถอนเงินออม" in v
        or "กู้เงินออม" in v
        or "รับคืนเงินทดจ่าย" in v
        or "ปรับยอดเพิ่ม" in v
    )

  def is_expense_type(row_type):
    v = str(row_type).strip()
    return bool(
        ("รายจ่าย" in v)
        or ("เงินลงทุน" in v)
        or ("เงินออม" in v and "ถอน" not in v and "กู้" not in v)
        or ("คืนเงินกู้ออม" in v)
        or ("เงินทดจ่าย" in v and "รับคืน" not in v)
        or ("ปรับยอดลด" in v)
    )

  def safe_sum_by_mask(df_sub, mask_func):
    if df_sub.empty or "ประเภท" not in df_sub.columns:
      return 0.0
    mask = df_sub["ประเภท"].apply(mask_func).astype(bool)
    return float(df_sub[mask]["จำนวนเงิน"].sum())

  _, _, _, _, sav_target, _ = calculate_savings_metrics(df_target)
  balances = {w: 0.0 for w in wallet_list_Input}

  for w in wallet_list_Input:
    if "ออมสิน" in w:
      df_w = df_target[df_target["กระเป๋า"] == w]
      w_adj_in = float(
          df_w[
              df_w["ประเภท"]
              .astype(str)
              .str.contains("ปรับยอดเพิ่ม", na=False)
          ]["จำนวนเงิน"].sum()
          if not df_w.empty
          else 0.0
      )
      w_adj_out = float(
          df_w[
              df_w["ประเภท"].astype(str).str.contains("ปรับยอดลด", na=False)
          ]["จำนวนเงิน"].sum()
          if not df_w.empty
          else 0.0
      )
      balances[w] = sav_target + w_adj_in - w_adj_out
    else:
      df_w = df_target[df_target["กระเป๋า"] == w]
      w_in = safe_sum_by_mask(df_w, is_income_type)
      w_out = safe_sum_by_mask(df_w, is_expense_type)
      balances[w] = w_in - w_out

  if not df_target.empty and "ประเภท" in df_target.columns:
    mask_tr = df_target["ประเภท"].apply(is_transfer_row).astype(bool)
    trans_df = df_target[mask_tr]
    if not trans_df.empty:
      for _, row in trans_df.iterrows():
        amt = float(row["จำนวนเงิน"])
        cat_str = str(row["หมวดหมู่"]).strip().lower()
        rec_wallet = str(row["กระเป๋า"]).strip()

        to_w = None
        for w in wallet_list_Input:
          w_clean = w.lower()
          if (
              "truemoney" in w_clean
              or "ทรู" in w_clean
              or "true money" in w_clean
          ):
            if (
                "truemoney" in cat_str
                or "ทรู" in cat_str
                or "true money" in cat_str
            ):
              to_w = w
              break
          elif "กรุงไทย" in w_clean or "krungthai" in w_clean:
            if "กรุงไทย" in cat_str or "krungthai" in cat_str:
              to_w = w
              break
          elif "ออมสิน" in w_clean or "aomsin" in w_clean:
            if "ออมสิน" in cat_str or "aomsin" in cat_str:
              to_w = w
              break
          elif w_clean in cat_str:
            to_w = w
            break

        if to_w and to_w in balances:
          balances[to_w] += amt
          from_w = rec_wallet
          if from_w == to_w:
            for w in wallet_list_Input:
              if "กรุงไทย" in w or "krungthai" in w.lower():
                from_w = w
                break
          if from_w in balances and from_w != to_w:
            balances[from_w] -= amt

  return balances, sum(balances.values())


current_wallet_balances, current_net_wealth = compute_wallet_balances(
    df, wallet_list
)


# ฟังก์ชันสร้าง HTML แสดงการ์ดยอดเงินทุกกระเป๋า
def render_wallet_cards_html(balances_dict, net_total):
  card_colors = [
      "#2a9d8f",
      "#f4a261",
      "#457b9d",
      "#e9c46a",
      "#8ab17d",
      "#e76f51",
      "#f9744b",
  ]
  cards_html = ""
  for idx, w in enumerate(wallet_list):
    c = card_colors[idx % len(card_colors)]
    bal = balances_dict.get(w, 0.0)
    cards_html += (
        f"<div style='flex: 1; min-width: 155px; background-color: {c}18;"
        f" border: 1px solid {c}; padding: 12px 16px; border-radius:"
        f" 14px;'><span style='font-size: 13px; opacity: 0.85;'>{w}</span><h3"
        f" style='margin: 4px 0 0 0; color: {c}; font-size:"
        f" 22px;'>฿{bal:,.2f}</h3></div>"
    )
  cards_html += (
      "<div style='flex: 1; min-width: 165px; background-color:"
      " var(--secondary-background-color); border: 2px solid #2a9d8f; padding:"
      " 12px 16px; border-radius: 14px;'><span style='font-size: 13px; opacity:"
      " 0.9; font-weight: 600;'>💰 รวมทั้งหมด (Net Wealth)</span><h3"
      f" style='margin: 4px 0 0 0; font-size: 22px;'>฿{net_total:,.2f}</h3></div>"
  )
  return (
      "<div style='display: flex; flex-wrap: wrap; gap: 12px; margin-bottom:"
      f" 18px;'>{cards_html}</div>"
  )


# 🧾 ฟังก์ชันแสดง 5 บิล/รายการล่าสุด (แยกก้อนใหญ่ + รายการย่อยให้เทียบยอดธนาคารได้ทันที)
def render_recent_5_transactions(df_source):
  st.markdown(
      "<p class='quick-add-text'>🕒 5 บิล/รายการล่าสุด (Recent History)</p>",
      unsafe_allow_html=True,
  )
  if df_source.empty:
    st.info("ยังไม่มีรายการบันทึกในระบบครับ")
    return

  grouped_entries = build_grouped_history(df_source, max_entries=5)
  for entry in grouped_entries:
    t_str = entry["type"]
    if any(
        k in t_str
        for k in [
            "รายรับ",
            "ถอนเงินออม",
            "กู้เงินออม",
            "รับคืน",
            "ปรับยอดเพิ่ม",
        ]
    ):
      color, sign, icon = "#2a9d8f", "+", "📥"
    elif any(k in t_str for k in ["โอนย้าย"]):
      color, sign, icon = "#e9c46a", "🔄", "🔄"
    elif any(k in t_str for k in ["ออม"]):
      color, sign, icon = "#457b9d", "-", "🐷"
    elif any(k in t_str for k in ["ลงทุน"]):
      color, sign, icon = "#e9c46a", "-", "📈"
    else:
      color, sign, icon = "#f9744b", "-", "💸"

    if entry["is_bill"]:
      shop_badge = f" • {entry['shop']}" if entry["shop"] else ""
      disc_val = entry["discount"]
      sub_val = entry["subtotal"]

      with st.container(border=True):
        c_left, c_right = st.columns([2.6, 1.4])
        with c_left:
          st.markdown(
              f"**🧾 บิลรวม ({len(entry['items'])} รายการ){shop_badge}**"
          )
          st.caption(f"🕒 {entry['date']} • {entry['wallet']}")
        with c_right:
          sub_caption_html = (
              f"<div style='text-align: right; font-size: 11px;"
              f" color: #2a9d8f;'>เต็ม ฿{sub_val:,.2f} • ลด"
              f" -฿{disc_val:,.2f}</div>"
              if disc_val > 0
              else (
                  "<div style='text-align: right; font-size: 11px;"
                  " opacity: 0.6;'>ยอดตัดบัญชีจริง</div>"
              )
          )
          st.markdown(
              f"<div style='text-align: right; font-weight: 700; font-size:"
              f" 17px; color: {color};'>{sign}฿{entry['net_total']:,.2f}</div>"
              f"{sub_caption_html}",
              unsafe_allow_html=True,
          )

        sub_lines_html = ""
        for it in entry["items"]:
          item_label = it["note"] if it["note"] else it["sub_cat"]
          cat_hint = f" ({it['cat']})" if it["note"] else f" ({it['main_cat']})"
          if disc_val > 0 and abs(it["orig"] - it["net"]) >= 0.01:
            price_txt = (
                f"฿{it['net']:,.2f} <span style='opacity:0.55;'>(ป้าย"
                f" ฿{it['orig']:,.2f})</span>"
            )
          else:
            price_txt = f"฿{it['net']:,.2f}"
          sub_lines_html += (
              "<div style='display:flex; justify-content:space-between;"
              " font-size:12.5px; padding: 3px 0; border-top: 1px dashed"
              " rgba(128,128,128,0.18);'>"
              f"<span style='opacity:0.88;'>- {item_label}<span"
              f" style='opacity:0.5; font-size:11px;'>{cat_hint}</span></span>"
              f"<span style='font-weight:600; white-space:nowrap;'>{price_txt}</span>"
              "</div>"
          )
        st.markdown(
            f"<div style='margin-top: 6px;'>{sub_lines_html}</div>",
            unsafe_allow_html=True,
        )
    else:
      note_str = entry["note"]
      note_line = f" • 📝 {note_str}" if note_str and note_str != "nan" else ""
      with st.container(border=True):
        c_left, c_right = st.columns([2.8, 1.2])
        with c_left:
          st.markdown(f"**{icon} {entry['cat']}**")
          st.caption(f"🕒 {entry['date']} • {entry['wallet']}{note_line}")
        with c_right:
          st.markdown(
              f"<div style='text-align: right; font-weight: 700; font-size:"
              f" 16px; color: {color};'>{sign}฿{entry['net_total']:,.2f}</div>"
              f"<div style='text-align: right; font-size: 11px; opacity:"
              f" 0.6;'>{t_str}</div>",
              unsafe_allow_html=True,
          )


# 🧾 Component สร้างบิลหลายรายการ + ส่วนลด + Recheck ยอดแบบเรียลไทม์ (HTML บรรทัดเดียว ป้องกันกล่องโค้ด)
def render_multi_item_builder(mode, type_entry, sort_choice):
  ids_key = f"{mode}_bill_item_ids"
  next_key = f"{mode}_bill_next_id"
  fver = st.session_state.form_ver

  if ids_key not in st.session_state:
    st.session_state[ids_key] = [0, 1]
  if next_key not in st.session_state:
    st.session_state[next_key] = 2

  raw_main_opts = (
      list(SUB_CATEGORIES[type_entry].keys())
      if SUB_CATEGORIES.get(type_entry)
      else ["ทั่วไป"]
  )
  main_options = get_sorted_categories(
      df, raw_main_opts, sort_choice, is_sub=False
  )

  st.markdown(
      "<p style='font-size: 15px; font-weight: 600; margin-bottom: 6px;'>"
      "🛒 รายการสินค้าในบิลนี้</p>",
      unsafe_allow_html=True,
  )

  collected_items = []
  item_ids = st.session_state[ids_key]

  for idx, item_id in enumerate(list(item_ids)):
    with st.container(border=True):
      h_col1, h_col2 = st.columns([4, 1])
      with h_col1:
        st.markdown(f"**รายการที่ {idx + 1}**")
      with h_col2:
        if len(item_ids) > 1:
          if st.button(
              "🗑️ ลบ",
              key=f"{mode}_del_bi_{item_id}_{fver}",
              use_container_width=True,
          ):
            st.session_state[ids_key].remove(item_id)
            st.rerun()

      c1, c2 = st.columns(2)
      with c1:
        m_cat = st.selectbox(
            "Category",
            main_options,
            key=f"{mode}_bi_main_{item_id}_{fver}",
        )
      with c2:
        raw_sub_opts = (
            SUB_CATEGORIES[type_entry].get(m_cat, ["ทั่วไป"])
            if m_cat in SUB_CATEGORIES.get(type_entry, {})
            else ["ทั่วไป"]
        )
        sub_options = get_sorted_categories(
            df, raw_sub_opts, sort_choice, is_sub=True, parent_cat=m_cat
        )
        s_cat = st.selectbox(
            "Sub-category",
            sub_options,
            key=f"{mode}_bi_sub_{item_id}_{fver}",
        )

      sugg_list = get_smart_note_suggestions(df, m_cat, s_cat, limit=3)
      note_placeholder = (
          f"เช่น {', '.join(sugg_list)}"
          if sugg_list
          else "เช่น ถุงยาง, น้ำผลไม้..."
      )

      c3, c4 = st.columns([1.2, 1.8])
      with c3:
        price_val = st.number_input(
            "ราคา (THB)",
            min_value=0.0,
            step=10.0,
            format="%.2f",
            value=None,
            placeholder="0.00",
            key=f"{mode}_bi_amt_{item_id}_{fver}",
        )
      with c4:
        note_val = st.text_input(
            "รายละเอียด (Note)",
            placeholder=note_placeholder,
            key=f"{mode}_bi_note_{item_id}_{fver}",
        )

      collected_items.append({
          "idx": idx + 1,
          "main_cat": m_cat,
          "sub_cat": s_cat,
          "full_cat": f"{m_cat}: {s_cat}" if s_cat != "ทั่วไป" else m_cat,
          "price": float(price_val) if price_val is not None else 0.0,
          "note": str(note_val).strip(),
      })

  if st.button(
      "➕ เพิ่มรายการสินค้าในบิลนี้",
      key=f"{mode}_add_bi_btn_{fver}",
      use_container_width=True,
  ):
    st.session_state[ids_key].append(st.session_state[next_key])
    st.session_state[next_key] += 1
    st.rerun()

  st.markdown("<div style='margin-top: 8px;'></div>", unsafe_allow_html=True)
  dc1, dc2 = st.columns([1.2, 1.5])
  with dc1:
    discount_val = st.number_input(
        "🏷️ ส่วนลดท้ายบิล (THB)",
        min_value=0.0,
        step=5.0,
        format="%.2f",
        value=0.0,
        key=f"{mode}_bill_disc_{fver}",
    )
  with dc2:
    shop_name = st.text_input(
        "🏪 ชื่อร้าน / หมายเหตุบิล (ไม่บังคับ)",
        placeholder="เช่น 7-Eleven, Lotus's, CJ...",
        key=f"{mode}_bill_shop_{fver}",
    )

  # 🧮 กล่อง Recheck ยอดรวมแบบเรียลไทม์ก่อนกดบันทึก (ต่อสตริงบรรทัดเดียว ไม่มีบรรทัดว่าง)
  valid_items = [it for it in collected_items if it["price"] > 0]
  raw_prices = [it["price"] for it in valid_items]
  disc_num = float(discount_val) if discount_val is not None else 0.0
  net_prices, subtotal, disc_clean, net_total = prorate_discount(
      raw_prices, disc_num
  )

  for it, np_val in zip(valid_items, net_prices):
    it["net_price"] = np_val

  preview_rows = ""
  for it in valid_items:
    lbl = it["note"] if it["note"] else it["sub_cat"]
    if (
        disc_clean > 0
        and net_total > 0
        and abs(it["price"] - it["net_price"]) >= 0.01
    ):
      p_str = (
          f"฿{it['net_price']:,.2f} <span style='opacity:0.55;'>(ป้าย"
          f" ฿{it['price']:,.2f})</span>"
      )
    else:
      p_str = f"฿{it['price']:,.2f}"
    preview_rows += (
        "<div style='display:flex; justify-content:space-between;"
        " font-size:13px; padding:2px 0;'>"
        f"<span>- {lbl} <span style='opacity:0.55; font-size:11px;'>"
        f"({it['full_cat']})</span></span>"
        f"<span style='font-weight:600;'>{p_str}</span></div>"
    )

  border_clr = "#d62828" if (subtotal > 0 and net_total <= 0) else "#2a9d8f"
  net_clr = "#d62828" if (subtotal > 0 and net_total <= 0) else "#2a9d8f"

  disc_row_html = (
      "<div style='display:flex; justify-content:space-between;"
      " font-size:13px; color:#f9744b; margin-bottom:4px;'>"
      "<span>🏷️ ส่วนลดท้ายบิล (เฉลี่ยลงแต่ละรายการตามสัดส่วน)</span>"
      f"<span>-฿{disc_clean:,.2f}</span></div>"
      if disc_clean > 0
      else ""
  )
  preview_block_html = (
      "<div style='margin-top:8px; padding-top:6px; border-top:1px dashed"
      f" rgba(128,128,128,0.2);'>{preview_rows}</div>"
      if preview_rows
      else ""
  )
  recheck_html = (
      "<div style='background-color: var(--secondary-background-color);"
      f" border: 1.5px solid {border_clr}; border-radius: 16px;"
      " padding: 16px 18px; margin: 12px 0;'>"
      "<div style='display:flex; justify-content:space-between;"
      " align-items:center; margin-bottom: 6px;'>"
      "<span style='font-size:14px; font-weight:600; opacity:0.85;'>"
      f"🧮 Recheck ยอดบิล ({len(valid_items)} รายการที่กรอกราคา)</span>"
      f"<span style='font-size:13px; opacity:0.7;'>ยอดเต็ม:"
      f" ฿{subtotal:,.2f}</span></div>"
      f"{disc_row_html}"
      "<div style='display:flex; justify-content:space-between;"
      " align-items:baseline; border-top: 1px solid rgba(128,128,128,0.2);"
      " padding-top:8px; margin-top:4px;'>"
      "<span style='font-size:15px; font-weight:700;'>"
      "💳 ยอดจ่ายจริงสุทธิ (เทียบสลิปธนาคาร)</span>"
      f"<span style='font-size:26px; font-weight:700; color:{net_clr};'>"
      f"฿{net_total:,.2f}</span></div>"
      f"{preview_block_html}</div>"
  )
  st.markdown(recheck_html, unsafe_allow_html=True)

  if subtotal > 0 and net_total <= 0:
    st.error("⚠️ ส่วนลดต้องน้อยกว่ายอดรวมราคาสินค้าครับ")

  return valid_items, subtotal, disc_clean, net_total, str(shop_name).strip()


def get_goal_limit(goal_label, df_g, is_withdraw):
  raw_g = goal_label.split(" (")[0]
  if raw_g == "📦 คลังออมทั่วไป" or df_g.empty:
    if is_withdraw:
      total_allocated = (
          pd.to_numeric(df_g["สะสมแล้ว (บาท)"], errors="coerce").sum()
          if not df_g.empty
          else 0.0
      )
      return max(0.0, total_sav_now - total_allocated)
    else:
      return float("inf")

  row = df_g[df_g["ชื่อเป้าหมาย"] == raw_g]
  if not row.empty:
    s = float(row.iloc[0]["สะสมแล้ว (บาท)"])
    if is_withdraw:
      return max(0.0, s)
    else:
      t = float(row.iloc[0]["เป้าหมาย (บาท)"])
      return max(0.0, t - s)
  return float("inf")


def get_dynamic_goal_options(is_withdraw=False):
  options = []
  general_limit = get_goal_limit("📦 คลังออมทั่วไป", df_goals, is_withdraw)

  if is_withdraw:
    options.append(f"📦 คลังออมทั่วไป (ถอนได้: ฿{general_limit:,.2f})")
  else:
    options.append("📦 คลังออมทั่วไป (ไม่ระบุเป้าหมาย)")

  if not df_goals.empty:
    for _, row in df_goals.iterrows():
      g_name = str(row["ชื่อเป้าหมาย"]).strip()
      g_saved = (
          float(row["สะสมแล้ว (บาท)"])
          if pd.notnull(row["สะสมแล้ว (บาท)"])
          else 0.0
      )
      g_target = (
          float(row["เป้าหมาย (บาท)"])
          if pd.notnull(row["เป้าหมาย (บาท)"])
          else 1.0
      )

      if is_withdraw:
        options.append(f"{g_name} (ถอนได้: ฿{g_saved:,.2f})")
      else:
        options.append(f"{g_name} (เป้าหมาย: ฿{g_target:,.2f})")
  return options


def update_goal_saved_delta(goal_name, delta_amount):
  """ปรับยอดสะสมในชีต Goals (+ สำหรับคืนเงินต้น/ฝาก, - สำหรับกู้/เบิก)"""
  if not goal_name or goal_name == "📦 คลังออมทั่วไป" or df_goals.empty:
    return False
  for g_idx, g_row in df_goals.iterrows():
    if str(g_row["ชื่อเป้าหมาย"]).strip() == str(goal_name).strip():
      curr_saved = (
          float(g_row["สะสมแล้ว (บาท)"])
          if pd.notnull(g_row["สะสมแล้ว (บาท)"])
          else 0.0
      )
      new_saved = round(max(0.0, curr_saved + float(delta_amount)), 2)
      goal_sheet.update_cell(int(g_idx) + 2, 4, new_saved)
      fetch_goals.clear()
      return True
  return False


goal_options_list = ["📦 คลังออมทั่วไป (ไม่ระบุเป้าหมาย)"] + (
    df_goals["ชื่อเป้าหมาย"].tolist() if not df_goals.empty else []
)

HONEY_POT_MAP = {
    "รายรับ": "#2a9d8f",
    "รายจ่าย": "#f9744b",
    "เงินออม": "#457b9d",
    "เงินลงทุน": "#e9c46a",
    "เงินสุทธิ": "#8ab17d",
}
SUB_CAT_PALETTE = [
    "#124d54",
    "#f9744b",
    "#e9c46a",
    "#2a9d8f",
    "#457b9d",
    "#f4a261",
    "#8ab17d",
    "#e76f51",
    "#d62828",
    "#003049",
    "#fcbf49",
]


def setup_balance_logic(mode, selected_goals, caps):
  state_key = f"{mode}_alloc_pcts"
  lock_prefix = f"lock_{mode}_"

  if state_key not in st.session_state or set(
      st.session_state[state_key].keys()
  ) != set(selected_goals):
    n = len(selected_goals)
    if n > 0:
      st.session_state[state_key] = {}
      for g in selected_goals:
        st.session_state[state_key][g] = min(100.0 / n, caps.get(g, 100.0))
    else:
      st.session_state[state_key] = {}

  def on_change_widget(changed_goal, source_widget):
    widget_key = f"{mode}_{source_widget}_{changed_goal}"
    new_val = st.session_state[widget_key]
    old_val = st.session_state[state_key][changed_goal]
    diff = new_val - old_val

    if abs(diff) < 0.01:
      return

    unlocked_others = [
        g
        for g in selected_goals
        if g != changed_goal
        and not st.session_state.get(f"{lock_prefix}{g}", False)
    ]
    locked_others = [
        g
        for g in selected_goals
        if g != changed_goal
        and st.session_state.get(f"{lock_prefix}{g}", False)
    ]

    locked_sum = sum(st.session_state[state_key][g] for g in locked_others)

    max_allowed = 100.0 - locked_sum
    if new_val > max_allowed:
      new_val = max_allowed
      st.session_state[widget_key] = new_val
      diff = new_val - old_val

    if not unlocked_others:
      if abs(diff) > 0.01:
        st.session_state[widget_key] = old_val
        st.toast("⚠️ เป้าหมายอื่นถูกล็อกไว้ทั้งหมด ไม่สามารถปรับสัดส่วนเพิ่ม/ลดได้")
      return

    target_unlocked_sum = max(0.0, 100.0 - locked_sum - new_val)
    current_unlocked_sum = sum(
        st.session_state[state_key][g] for g in unlocked_others
    )

    for g in unlocked_others:
      if current_unlocked_sum > 0:
        st.session_state[state_key][g] -= diff * (
            st.session_state[state_key][g] / current_unlocked_sum
        )
      else:
        st.session_state[state_key][g] = target_unlocked_sum / len(
            unlocked_others
        )

    active_unlocked = unlocked_others.copy()
    for _ in range(10):
      out_of_bounds = False
      excess = 0.0

      for g in list(active_unlocked):
        if st.session_state[state_key][g] < 0:
          excess += st.session_state[state_key][g]
          st.session_state[state_key][g] = 0.0
          active_unlocked.remove(g)
          out_of_bounds = True
        elif st.session_state[state_key][g] > caps[g]:
          excess += st.session_state[state_key][g] - caps[g]
          st.session_state[state_key][g] = caps[g]
          active_unlocked.remove(g)
          out_of_bounds = True

      if not out_of_bounds or not active_unlocked:
        break

      if active_unlocked:
        sum_active = sum(st.session_state[state_key][g] for g in active_unlocked)
        for g in active_unlocked:
          if sum_active > 0:
            st.session_state[state_key][g] += excess * (
                st.session_state[state_key][g] / sum_active
            )
          else:
            st.session_state[state_key][g] += excess / len(active_unlocked)

    st.session_state[state_key][changed_goal] = new_val

  return state_key, on_change_widget


# --- แถบเมนูด้านข้างสลับโหมด ---
st.sidebar.markdown("## ⚙️ Settings")
app_mode = st.sidebar.radio("Layout Mode:", ["📱 Mobile Mode", "💻 Desktop Mode"])
if st.sidebar.button("🔄 ดึงข้อมูลสด (Clear Cache)", use_container_width=True):
  st.cache_data.clear()
  st.rerun()
st.sidebar.markdown("---")

# ==========================================
# 📱 โหมดมือถือ (Mobile Mode)
# ==========================================
if app_mode == "📱 Mobile Mode":
  st.markdown(
      render_wallet_cards_html(current_wallet_balances, current_net_wealth),
      unsafe_allow_html=True,
  )

  st.markdown(
      "<p class='quick-add-text'>Quick Actions</p>", unsafe_allow_html=True
  )
  if not qa_df.empty:
    for i, row in qa_df.iterrows():
      if st.button(
          str(row["ชื่อปุ่ม"]), use_container_width=True, key=f"mb_qa_{i}"
      ):
        now_str = datetime.datetime.now(TZ_TH).strftime("%Y-%m-%d %H:%M:%S")
        default_wallet = wallet_list[0] if wallet_list else "🏦 กรุงไทย"
        sheet.append_row([
            now_str,
            str(row["ประเภท"]),
            str(row["หมวดหมู่"]),
            float(row["จำนวนเงิน"]),
            "บันทึกด่วน",
            default_wallet,
            "",
        ])
        fetch_main_data.clear()
        st.session_state["tx_success_popup"] = {
            "type": str(row["ประเภท"]),
            "cat": str(row["หมวดหมู่"]),
            "amt": float(row["จำนวนเงิน"]),
            "wallet": default_wallet,
            "note": "บันทึกด่วน (Quick Action)",
        }
        st.rerun()

  st.markdown("---")
  st.markdown(
      "<p class='quick-add-text'>New Transaction</p>", unsafe_allow_html=True
  )

  type_entry = st.selectbox(
      "Type",
      ["💸 รายจ่าย", "📥 รายรับ", "🔄 โอนย้ายกระเป๋า", "🐷 เงินออม", "📈 เงินลงทุน"],
  )

  main_cat = "ทั่วไป"
  sub_cat = "ทั่วไป"
  is_multi_mode_mb = False
  multi_items_mb = []
  multi_sub_mb, multi_disc_mb, multi_net_mb, multi_shop_mb = 0.0, 0.0, 0.0, ""

  if "โอนย้ายกระเป๋า" in type_entry:
    c_tr1, c_tr2 = st.columns(2)
    with c_tr1:
      from_wallet = st.selectbox(
          "โอนออกจาก (From):", wallet_list, key="mb_tr_from"
      )
    with c_tr2:
      to_options = (
          [w for w in wallet_list if w != from_wallet]
          if len(wallet_list) > 1
          else wallet_list
      )
      to_wallet = st.selectbox("เข้ากระเป๋า (To):", to_options, key="mb_tr_to")
    wallet_entry = from_wallet
    main_cat = "โอนย้ายระหว่างกระเป๋า"
    sub_cat = f"เข้า {to_wallet}"
  else:
    wallet_entry = st.selectbox(
        "กระเป๋าเงิน (Wallet)", wallet_list, key="mb_wallet_select"
    )
    if "เงินออม" in type_entry:
      sav_action = st.radio(
          "การดำเนินการเงินออม:",
          ["📥 ฝากเงินเพิ่ม", "🔓 เบิกออกมาใช้"],
          horizontal=True,
      )

      is_withdraw_mode = "เบิก" in sav_action
      if is_withdraw_mode:
        st.caption(
            "📉 *ระบบจะหักยอดจากคลังเป้าหมาย"
            " และนำเงินไปเข้ากระเป๋าที่คุณเลือกด้านบนโดยอัตโนมัติ*"
        )

      dynamic_options_mb = get_dynamic_goal_options(is_withdraw_mode)

      mb_alloc_mode = st.radio(
          "รูปแบบการจัดสรรเงินออม:",
          ["🎯 เป้าหมายเดียว (Single)", "🔀 แบ่งหลายเป้าหมาย (Split)"],
          horizontal=True,
          key="mb_alloc_mode",
      )

      if mb_alloc_mode == "🎯 เป้าหมายเดียว (Single)":
        selected_goal_mb = st.selectbox(
            "🎯 เลือกเป้าหมายออมเงิน (Slot):",
            dynamic_options_mb,
            key="mb_goal_slot",
        )
        selected_goals_split_mb = []
      else:
        selected_goal_mb = None
        st.markdown("**🎯 เลือกเป้าหมายที่ต้องการจัดสรรเงิน:**")
        selected_goals_split_mb = st.multiselect(
            "สล็อตเงินออม (เลือกได้หลายอัน):",
            dynamic_options_mb,
            default=(
                dynamic_options_mb[:2]
                if len(dynamic_options_mb) >= 2
                else dynamic_options_mb
            ),
            key="mb_goals_split",
            label_visibility="collapsed",
        )

      loan_warn_mb = (
          f"<p style='margin:0; font-size:13px; color:#f9744b;'>⚠️"
          f" ยอดหนี้ค้างคืนคลัง: <b>฿{outstanding_loan:,.2f}</b></p>"
          if outstanding_loan > 0
          else ""
      )
      st.markdown(
          "<div style='background-color: rgba(69, 123, 157, 0.1);"
          " border-left: 4px solid #457b9d; padding: 10px 15px;"
          " border-radius: 8px; margin-bottom: 10px;'>"
          "<p style='margin:0; font-size: 13px; opacity: 0.8;'>"
          f"💰 คลังเงินออมปัจจุบัน: <b>฿{total_sav_now:,.2f}</b></p>"
          f"{loan_warn_mb}</div>",
          unsafe_allow_html=True,
      )
      main_cat = "บริหารเงินออม"
      action_name = sav_action.split(" ")[1]
      sub_cat = action_name
    else:
      entry_style_mb = st.radio(
          "รูปแบบการบันทึก:",
          ["📝 รายการเดียว (Single)", "🧾 หลายรายการใน 1 บิล (Multi-Item)"],
          horizontal=True,
          key="mb_entry_style",
      )
      is_multi_mode_mb = "Multi-Item" in entry_style_mb

      def on_sort_change_mb():
        st.query_params["cat_sort"] = st.session_state.mb_cat_sort

      sort_choice_mb = st.radio(
          "เรียงลำดับหมวดหมู่:",
          SORT_MODES,
          index=default_sort_idx,
          horizontal=True,
          key="mb_cat_sort",
          on_change=on_sort_change_mb,
      )

      if not is_multi_mode_mb:
        raw_main = (
            list(SUB_CATEGORIES[type_entry].keys())
            if SUB_CATEGORIES.get(type_entry)
            else ["ทั่วไป"]
        )
        main_options = get_sorted_categories(
            df, raw_main, sort_choice_mb, is_sub=False
        )
        main_cat = st.selectbox("Category", main_options, key="mb_main")

        raw_sub = (
            SUB_CATEGORIES[type_entry].get(main_cat, ["ทั่วไป"])
            if main_cat in SUB_CATEGORIES.get(type_entry, {})
            else ["ทั่วไป"]
        )
        sub_options = get_sorted_categories(
            df, raw_sub, sort_choice_mb, is_sub=True, parent_cat=main_cat
        )
        sub_cat = st.selectbox("Sub-category", sub_options, key="mb_sub")

  c_md1, c_mt1 = st.columns(2)
  with c_md1:
    date_shortcut = st.radio(
        "วันที่ (Date)",
        ["วันนี้", "เมื่อวาน", "ระบุเอง"],
        horizontal=True,
        key="mb_date_mode",
    )
    chosen_date = (
        datetime.datetime.now(TZ_TH).date()
        if date_shortcut == "วันนี้"
        else (
            (datetime.datetime.now(TZ_TH) - datetime.timedelta(days=1)).date()
            if date_shortcut == "เมื่อวาน"
            else st.date_input(
                "เลือกวัน",
                datetime.datetime.now(TZ_TH).date(),
                key="mb_date_picker",
            )
        )
    )
  with c_mt1:
    time_shortcut = st.radio(
        "เวลา (Time)",
        ["⏱️ เวลาปัจจุบัน", "⏰ พิมพ์ระบุเอง"],
        horizontal=True,
        key="mb_time_mode",
    )
    if time_shortcut == "⏱️ เวลาปัจจุบัน":
      chosen_time_str = datetime.datetime.now(TZ_TH).strftime("%H:%M:%S")
      st.text_input("เวลา", value=chosen_time_str, disabled=True, key="mb_time_show")
    else:
      chosen_time_str = st.text_input(
          "⏰ พิมพ์เวลา (เช่น 22:34:23)",
          value=datetime.datetime.now(TZ_TH).strftime("%H:%M:%S"),
          placeholder="HH:MM:SS",
          key="mb_time_type",
      )

  if is_multi_mode_mb:
    (
        multi_items_mb,
        multi_sub_mb,
        multi_disc_mb,
        multi_net_mb,
        multi_shop_mb,
    ) = render_multi_item_builder("mb", type_entry, sort_choice_mb)

    if st.button(
        f"💾 บันทึกบิลรวม ({len(multi_items_mb)} รายการ • ฿{multi_net_mb:,.2f})",
        use_container_width=True,
        key="mb_save_multi_btn",
    ):
      if not multi_items_mb:
        st.error("กรุณากรอกราคาสินค้าอย่างน้อย 1 รายการครับ")
      elif multi_net_mb <= 0:
        st.error("ยอดจ่ายจริงสุทธิต้องมากกว่า 0 บาท (ตรวจสอบส่วนลดอีกครั้งครับ)")
      else:
        final_type = type_entry.split(" ")[1]
        final_time = (
            datetime.datetime.now(TZ_TH).time()
            if time_shortcut == "⏱️ เวลาปัจจุบัน"
            else parse_custom_time(
                chosen_time_str, datetime.datetime.now(TZ_TH).time()
            )
        )
        combined_datetime = datetime.datetime.combine(chosen_date, final_time)
        dt_str = combined_datetime.strftime("%Y-%m-%d %H:%M:%S")
        bill_id = (
            f"B{datetime.datetime.now(TZ_TH).strftime('%y%m%d-%H%M%S-%f')[:17]}"
        )

        rows_to_add = []
        popup_items = []
        for it in multi_items_mb:
          meta_str = build_bill_meta(
              bill_id,
              it["price"],
              multi_sub_mb,
              multi_disc_mb,
              multi_net_mb,
              multi_shop_mb,
          )
          rows_to_add.append([
              dt_str,
              final_type,
              it["full_cat"],
              float(it["net_price"]),
              it["note"],
              wallet_entry,
              meta_str,
          ])
          popup_items.append({
              "cat": it["full_cat"],
              "note": it["note"],
              "orig": it["price"],
              "net": it["net_price"],
          })

        sheet.append_rows(rows_to_add)
        st.session_state["mb_bill_item_ids"] = [0, 1]
        st.session_state["mb_bill_next_id"] = 2
        st.session_state.form_ver += 1
        st.session_state["tx_success_popup"] = {
            "type": final_type,
            "cat": (
                f"บิลรวม {len(multi_items_mb)} รายการ"
                + (f" ({multi_shop_mb})" if multi_shop_mb else "")
            ),
            "amt": float(multi_net_mb),
            "wallet": wallet_entry,
            "note": "",
            "bill_items": popup_items,
            "bill_subtotal": multi_sub_mb,
            "bill_discount": multi_disc_mb,
        }
        fetch_main_data.clear()
        st.rerun()
  else:
    amount = st.number_input(
        "Amount (THB)",
        min_value=0.0,
        step=50.0,
        format="%.2f",
        value=None,
        placeholder="0.00",
        key=f"mb_amount_{st.session_state.form_ver}",
    )

    alloc_pcts_mb = {}
    if "เงินออม" in type_entry and mb_alloc_mode == "🔀 แบ่งหลายเป้าหมาย (Split)":
      if len(selected_goals_split_mb) > 0:
        st.markdown(
            "<p style='font-size:14px; font-weight:600; color:#2a9d8f;"
            " margin-bottom:5px;'>📊 ระบุสัดส่วน % (พิมพ์ตัวเลข หรือ"
            " เลื่อนปรับอัตโนมัติ)</p>",
            unsafe_allow_html=True,
        )

        current_amt = amount if amount else 0.0

        caps_mb = {}
        for g in selected_goals_split_mb:
          limit_amt = get_goal_limit(g, df_goals, is_withdraw_mode)
          if current_amt > 0:
            caps_mb[g] = min(100.0, (limit_amt / current_amt) * 100.0)
          else:
            caps_mb[g] = 100.0

        state_key, on_change_widget = setup_balance_logic(
            "mb", selected_goals_split_mb, caps_mb
        )

        for idx, g in enumerate(selected_goals_split_mb):
          raw_g_key = g.split(" (")[0]
          _max = caps_mb[g]

          st.session_state[f"mb_num_{g}"] = st.session_state[state_key][g]
          st.session_state[f"mb_sld_{g}"] = st.session_state[state_key][g]

          split_thb = current_amt * (st.session_state[state_key][g] / 100.0)
          cap_text = f" / สูงสุด {_max:.1f}%" if _max < 100.0 else ""

          st.markdown(
              f"<span style='font-size:14px; font-weight:500;'>{raw_g_key}</span>"
              f" <span style='font-size:13px; color:#2a9d8f;'> (฿{split_thb:,.0f}{cap_text})</span>",
              unsafe_allow_html=True,
          )

          if _max <= 0.0:
            st.info(f"🎉 เป้าหมาย {raw_g_key} เต็มแล้ว!")
            st.session_state[state_key][g] = 0.0
          else:
            col_num, col_sld, col_lock = st.columns([1.5, 3, 0.8])
            with col_num:
              st.number_input(
                  "hidden_num",
                  min_value=0.0,
                  max_value=float(_max),
                  step=1.0,
                  format="%.1f",
                  key=f"mb_num_{g}",
                  on_change=on_change_widget,
                  args=(g, "num"),
                  label_visibility="collapsed",
              )
            with col_sld:
              st.slider(
                  "hidden_sld",
                  min_value=0.0,
                  max_value=float(_max),
                  step=0.1,
                  format="%.1f%%",
                  key=f"mb_sld_{g}",
                  on_change=on_change_widget,
                  args=(g, "sld"),
                  label_visibility="collapsed",
              )
            with col_lock:
              st.checkbox("🔒", key=f"lock_mb_{g}", help="ล็อกสัดส่วน")

        alloc_pcts_mb = st.session_state[state_key]

        total_cap_sum = sum(caps_mb.values())
        if total_cap_sum < 99.9 and current_amt > 0:
          st.warning(
              f"⚠️ เงินที่คุณระบุมากเกินกว่าเป้าหมายที่เลือกไว้จะรับได้!"
              f" (ใส่ได้สูงสุด {total_cap_sum:.1f}%) กรุณาเพิ่ม '📦 คลังออมทั่วไป'"
              " ในตัวเลือกด้านบนเพื่อรับยอดเงินที่ล้น"
          )
      else:
        st.warning("⚠️ กรุณาเลือกเป้าหมายที่ต้องการแบ่งเงินด้านบนก่อนครับ")

    # 💡 ระบบวิเคราะห์โน้ตแนะนำตามหมวดหมู่ (Smart Predictive Notes)
    smart_note_suggestions_mb = get_smart_note_suggestions(df, main_cat, sub_cat)
    note_input_key_mb = f"mb_note_{st.session_state.form_ver}"
    if note_input_key_mb not in st.session_state:
      st.session_state[note_input_key_mb] = ""

    if smart_note_suggestions_mb:
      st.caption(
          "💡 แนะนำจากที่เคยพิมพ์ในหมวดนี้ (พิมพ์ค้นหาหรือคลิกเลือกได้เลย):"
      )

      def on_select_suggested_note_mb():
        chosen = st.session_state[f"mb_note_picker_{st.session_state.form_ver}"]
        if chosen and chosen != "(พิมพ์ระบุเองด้านล่าง)":
          st.session_state[note_input_key_mb] = chosen

      note_options_mb = ["(พิมพ์ระบุเองด้านล่าง)"] + smart_note_suggestions_mb
      st.selectbox(
          "ค้นหาคำจากประวัติ:",
          note_options_mb,
          key=f"mb_note_picker_{st.session_state.form_ver}",
          on_change=on_select_suggested_note_mb,
          label_visibility="collapsed",
      )

      top_chips_mb = smart_note_suggestions_mb[:4]
      chip_cols_mb = st.columns(len(top_chips_mb))
      for idx_c, chip_text in enumerate(top_chips_mb):
        if chip_cols_mb[idx_c].button(
            f"⚡ {chip_text}",
            key=f"mb_chip_{idx_c}_{st.session_state.form_ver}",
            use_container_width=True,
        ):
          st.session_state[note_input_key_mb] = chip_text
          st.rerun()

    note = st.text_input(
        "Note (รายละเอียด)",
        placeholder="พิมพ์รายละเอียด หรือเลือกจากคำแนะนำด้านบน...",
        key=note_input_key_mb,
    )

    if st.button("Save Transaction", use_container_width=True):
      if amount is None or amount <= 0:
        st.error("กรุณาระบุจำนวนเงินครับ")
      else:
        if (
            "เงินออม" in type_entry
            and mb_alloc_mode == "🔀 แบ่งหลายเป้าหมาย (Split)"
        ):
          if len(selected_goals_split_mb) == 0:
            st.error("❌ กรุณาเลือกเป้าหมายที่จะแบ่งเงินครับ")
            st.stop()
          total_pct = sum(alloc_pcts_mb.values())

          if abs(total_pct - 100.0) > 0.1:
            total_cap_sum = sum(caps_mb.values())
            if total_cap_sum < 99.5:
              st.error(
                  "❌ เงินล้นเป้าหมาย! (สล็อตตัน) กรุณาเพิ่ม '📦 คลังออมทั่วไป'"
                  " ในช่องด้านบนเพื่อให้ระบบมีสล็อตเก็บเงินส่วนที่ล้นครับ"
              )
              st.stop()
            else:
              st.error(
                  f"❌ สัดส่วนรวมต้องเท่ากับ 100% (ตอนนี้รวมได้ {total_pct:.1f}%)"
                  " กรุณาเช็คตัวเลขและตัวล็อก 🔒 อีกครั้ง"
              )
              st.stop()

        final_type = type_entry.split(" ")[1]
        final_time = (
            datetime.datetime.now(TZ_TH).time()
            if time_shortcut == "⏱️ เวลาปัจจุบัน"
            else parse_custom_time(
                chosen_time_str, datetime.datetime.now(TZ_TH).time()
            )
        )
        combined_datetime = datetime.datetime.combine(chosen_date, final_time)

        popup_cat_display = ""
        if final_type == "เงินออม":
          if "เบิกออกมาใช้" in sav_action:
            final_type = "ถอนเงินออม"

          if mb_alloc_mode == "🎯 เป้าหมายเดียว (Single)":
            raw_goal_name = selected_goal_mb.split(" (")[0]
            sub_cat_final = (
                f"{action_name} [{raw_goal_name}]"
                if raw_goal_name != "📦 คลังออมทั่วไป"
                else action_name
            )
            full_category = f"{main_cat}: {sub_cat_final}"
            popup_cat_display = full_category

            delta_val = (
                float(amount) if final_type == "เงินออม" else -float(amount)
            )
            update_goal_saved_delta(raw_goal_name, delta_val)
            sheet.append_row([
                combined_datetime.strftime("%Y-%m-%d %H:%M:%S"),
                final_type,
                full_category,
                amount,
                note,
                wallet_entry,
                "",
            ])

          else:
            popup_cat_display = (
                f"{main_cat}: {action_name} (แบ่ง {len(alloc_pcts_mb)} เป้าหมาย)"
            )
            for g, pct in alloc_pcts_mb.items():
              if pct > 0:
                split_amt = float(amount) * (pct / 100.0)
                raw_g_name = g.split(" (")[0]
                sub_cat_final = (
                    f"{action_name} [{raw_g_name}]"
                    if raw_g_name != "📦 คลังออมทั่วไป"
                    else action_name
                )
                full_category = f"{main_cat}: {sub_cat_final}"
                split_note = (
                    f"{note} (แบ่ง {pct:.1f}%)" if note else f"แบ่ง {pct:.1f}%"
                )

                delta_val = (
                    float(split_amt)
                    if final_type == "เงินออม"
                    else -float(split_amt)
                )
                update_goal_saved_delta(raw_g_name, delta_val)
                sheet.append_row([
                    combined_datetime.strftime("%Y-%m-%d %H:%M:%S"),
                    final_type,
                    full_category,
                    split_amt,
                    split_note,
                    wallet_entry,
                    "",
                ])
        else:
          full_category = (
              f"{main_cat}: {sub_cat}" if sub_cat != "ทั่วไป" else main_cat
          )
          popup_cat_display = full_category
          sheet.append_row([
              combined_datetime.strftime("%Y-%m-%d %H:%M:%S"),
              final_type,
              full_category,
              amount,
              note,
              wallet_entry,
              "",
          ])

        st.session_state.form_ver += 1
        st.session_state["tx_success_popup"] = {
            "type": final_type,
            "cat": popup_cat_display,
            "amt": float(amount),
            "wallet": wallet_entry,
            "note": note,
        }
        fetch_main_data.clear()
        st.rerun()

  st.markdown("---")
  render_recent_5_transactions(df)

# ==========================================
# 💻 โหมดคอมพิวเตอร์ (Desktop Mode - 6 Tabs)
# ==========================================
else:
  tab1, tab2, tab3, tab4, tab5, tab6 = st.tabs([
      "✨ Transaction",
      "📊 Dashboard",
      "🤝 ลูกหนี้ & หารบิล",
      "🎯 Goals",
      "⚙️ Settings",
      "🏦 Loan Simulator",
  ])

  with tab1:
    st.markdown(
        render_wallet_cards_html(current_wallet_balances, current_net_wealth),
        unsafe_allow_html=True,
    )

    col_main, col_recent = st.columns([1.8, 1.2], gap="large")
    with col_main:
      st.markdown(
          "<p class='quick-add-text'>Quick Actions</p>", unsafe_allow_html=True
      )
      if not qa_df.empty:
        cols = st.columns(4)
        for i, row in qa_df.iterrows():
          col = cols[i % 4]
          if col.button(
              str(row["ชื่อปุ่ม"]), use_container_width=True, key=f"dt_qa_{i}"
          ):
            now_str = datetime.datetime.now(TZ_TH).strftime("%Y-%m-%d %H:%M:%S")
            default_wallet = wallet_list[0] if wallet_list else "🏦 กรุงไทย"
            sheet.append_row([
                now_str,
                str(row["ประเภท"]),
                str(row["หมวดหมู่"]),
                float(row["จำนวนเงิน"]),
                "บันทึกด่วน",
                default_wallet,
                "",
            ])
            fetch_main_data.clear()
            st.session_state["tx_success_popup"] = {
                "type": str(row["ประเภท"]),
                "cat": str(row["หมวดหมู่"]),
                "amt": float(row["จำนวนเงิน"]),
                "wallet": default_wallet,
                "note": "บันทึกด่วน (Quick Action)",
            }
            st.rerun()

      st.markdown("---")
      st.markdown(
          "<p class='quick-add-text'>New Transaction</p>",
          unsafe_allow_html=True,
      )

      c_type, c_wallet = st.columns([3, 1.5])
      with c_type:
        type_entry = st.radio(
            "Type",
            [
                "📥 รายรับ",
                "💸 รายจ่าย",
                "🔄 โอนย้ายกระเป๋า",
                "🐷 เงินออม",
                "📈 เงินลงทุน",
            ],
            horizontal=True,
            label_visibility="collapsed",
        )
      with c_wallet:
        if "โอนย้ายกระเป๋า" not in type_entry:
          wallet_entry = st.selectbox(
              "กระเป๋าเงิน (Wallet):",
              wallet_list,
              label_visibility="collapsed",
              key="dt_wallet_select",
          )

      main_cat_dt = "ทั่วไป"
      sub_cat_dt = "ทั่วไป"
      is_multi_mode_dt = False
      multi_items_dt = []
      multi_sub_dt, multi_disc_dt, multi_net_dt, multi_shop_dt = 0.0, 0.0, 0.0, ""

      if "โอนย้ายกระเป๋า" in type_entry:
        c_tf1, c_tf2 = st.columns(2)
        with c_tf1:
          from_wallet = st.selectbox(
              "โอนออกจากกระเป๋า (From):", wallet_list, key="dt_tr_from"
          )
        with c_tf2:
          to_options = (
              [w for w in wallet_list if w != from_wallet]
              if len(wallet_list) > 1
              else wallet_list
          )
          to_wallet = st.selectbox(
              "โอนเข้ากระเป๋า (To):", to_options, key="dt_tr_to"
          )
        wallet_entry = from_wallet
        main_cat_dt = "โอนย้ายระหว่างกระเป๋า"
        sub_cat_dt = f"เข้า {to_wallet}"
      elif "เงินออม" in type_entry:
        sav_action = st.radio(
            "การดำเนินการเงินออม:",
            ["📥 ฝากเงินเพิ่ม", "🔓 เบิกออกมาใช้"],
            horizontal=True,
            key="dt_sav_action",
        )

        is_withdraw_mode = "เบิก" in sav_action
        if is_withdraw_mode:
          st.caption(
              "📉 *ระบบจะหักยอดจากคลังเป้าหมาย"
              " และนำเงินไปบวกเข้ากระเป๋าที่คุณเลือกด้านบนโดยอัตโนมัติ*"
          )

        dynamic_options_dt = get_dynamic_goal_options(is_withdraw_mode)

        dt_alloc_mode = st.radio(
            "รูปแบบการจัดสรรเงินออม:",
            ["🎯 เป้าหมายเดียว (Single)", "🔀 แบ่งหลายเป้าหมาย (Split)"],
            horizontal=True,
            key="dt_alloc_mode",
        )

        if dt_alloc_mode == "🎯 เป้าหมายเดียว (Single)":
          selected_goal_dt = st.selectbox(
              "🎯 เลือกเป้าหมายออมเงิน (Slot):",
              dynamic_options_dt,
              key="dt_goal_slot",
          )
          selected_goals_split_dt = []
        else:
          selected_goal_dt = None
          st.markdown("**🎯 เลือกเป้าหมายที่ต้องการจัดสรรเงิน:**")
          selected_goals_split_dt = st.multiselect(
              "สล็อตเงินออม (เลือกได้หลายอัน):",
              dynamic_options_dt,
              default=(
                  dynamic_options_dt[:2]
                  if len(dynamic_options_dt) >= 2
                  else dynamic_options_dt
              ),
              key="dt_goals_split",
              label_visibility="collapsed",
          )

        loan_warn_dt = (
            f"<p style='margin:0; color: #f9744b; font-size: 14px;"
            f" font-weight:600;'>⚠️ ยอดหนี้ค้างคืนคลัง:"
            f" ฿{outstanding_loan:,.2f}</p>"
            if outstanding_loan > 0
            else ""
        )
        st.markdown(
            "<div style='background-color: rgba(69, 123, 157, 0.1);"
            " border-left: 4px solid #457b9d; padding: 12px 20px;"
            " border-radius: 8px; margin: 10px 0;'>"
            "<p style='margin:0; font-size: 14px; opacity: 0.8;'>"
            f"💰 คลังเงินออมปัจจุบัน: <b>฿{total_sav_now:,.2f}</b></p>"
            f"{loan_warn_dt}</div>",
            unsafe_allow_html=True,
        )
        main_cat_dt = "บริหารเงินออม"
        action_name = sav_action.split(" ")[1]
        sub_cat_dt = action_name
      else:
        c_mode_sel, c_sort_sel = st.columns([1.3, 1.2])
        with c_mode_sel:
          entry_style_dt = st.radio(
              "รูปแบบการบันทึก:",
              ["📝 รายการเดียว (Single)", "🧾 หลายรายการใน 1 บิล (Multi-Item)"],
              horizontal=True,
              key="dt_entry_style",
          )
          is_multi_mode_dt = "Multi-Item" in entry_style_dt
        with c_sort_sel:

          def on_sort_change_dt():
            st.query_params["cat_sort"] = st.session_state.dt_cat_sort

          sort_choice_dt = st.radio(
              "เรียงลำดับหมวดหมู่:",
              SORT_MODES,
              index=default_sort_idx,
              horizontal=True,
              key="dt_cat_sort",
              on_change=on_sort_change_dt,
          )

        if not is_multi_mode_dt:
          c_main, c_sub = st.columns(2)
          with c_main:
            raw_main_dt = (
                list(SUB_CATEGORIES[type_entry].keys())
                if SUB_CATEGORIES.get(type_entry)
                else ["ทั่วไป"]
            )
            main_options = get_sorted_categories(
                df, raw_main_dt, sort_choice_dt, is_sub=False
            )
            main_cat_dt = st.selectbox("Category", main_options, key="dt_main")
          with c_sub:
            raw_sub_dt = (
                SUB_CATEGORIES[type_entry].get(main_cat_dt, ["ทั่วไป"])
                if main_cat_dt in SUB_CATEGORIES.get(type_entry, {})
                else ["ทั่วไป"]
            )
            sub_options = get_sorted_categories(
                df,
                raw_sub_dt,
                sort_choice_dt,
                is_sub=True,
                parent_cat=main_cat_dt,
            )
            sub_cat_dt = st.selectbox("Sub-category", sub_options, key="dt_sub")

      c_date_tool, c_time_tool = st.columns([1, 1])
      with c_date_tool:
        date_shortcut_dt = st.radio(
            "วันที่ (Date)",
            ["วันนี้", "เมื่อวาน", "ระบุเอง"],
            horizontal=True,
            key="dt_date_shortcut",
        )
        chosen_date_dt = (
            datetime.datetime.now(TZ_TH).date()
            if date_shortcut_dt == "วันนี้"
            else (
                (
                    datetime.datetime.now(TZ_TH) - datetime.timedelta(days=1)
                ).date()
                if date_shortcut_dt == "เมื่อวาน"
                else st.date_input(
                    "เลือกวัน",
                    datetime.datetime.now(TZ_TH).date(),
                    key="dt_date_picker",
                )
            )
        )
      with c_time_tool:
        time_shortcut_dt = st.radio(
            "เวลา (Time)",
            ["⏱️ เวลาปัจจุบัน", "⏰ พิมพ์ระบุเอง"],
            horizontal=True,
            key="dt_time_shortcut",
        )
        if time_shortcut_dt == "⏱️ เวลาปัจจุบัน":
          chosen_time_dt_str = datetime.datetime.now(TZ_TH).strftime("%H:%M:%S")
          st.text_input(
              "เวลา", value=chosen_time_dt_str, disabled=True, key="dt_time_show"
          )
        else:
          chosen_time_dt_str = st.text_input(
              "⏰ พิมพ์เวลา (เช่น 22:34:23)",
              value=datetime.datetime.now(TZ_TH).strftime("%H:%M:%S"),
              placeholder="HH:MM:SS",
              key="dt_time_type",
          )

      if is_multi_mode_dt:
        (
            multi_items_dt,
            multi_sub_dt,
            multi_disc_dt,
            multi_net_dt,
            multi_shop_dt,
        ) = render_multi_item_builder("dt", type_entry, sort_choice_dt)

        if st.button(
            f"💾 บันทึกบิลรวม ({len(multi_items_dt)} รายการ •"
            f" ฿{multi_net_dt:,.2f})",
            use_container_width=True,
            key="dt_save_multi_btn",
        ):
          if not multi_items_dt:
            st.error("กรุณากรอกราคาสินค้าอย่างน้อย 1 รายการครับ")
          elif multi_net_dt <= 0:
            st.error("ยอดจ่ายจริงสุทธิต้องมากกว่า 0 บาท (ตรวจสอบส่วนลดอีกครั้งครับ)")
          else:
            final_type = type_entry.split(" ")[1]
            final_time_dt = (
                datetime.datetime.now(TZ_TH).time()
                if time_shortcut_dt == "⏱️ เวลาปัจจุบัน"
                else parse_custom_time(
                    chosen_time_dt_str, datetime.datetime.now(TZ_TH).time()
                )
            )
            combined_datetime = datetime.datetime.combine(
                chosen_date_dt, final_time_dt
            )
            dt_str = combined_datetime.strftime("%Y-%m-%d %H:%M:%S")
            bill_id = f"B{datetime.datetime.now(TZ_TH).strftime('%y%m%d-%H%M%S-%f')[:17]}"

            rows_to_add = []
            popup_items = []
            for it in multi_items_dt:
              meta_str = build_bill_meta(
                  bill_id,
                  it["price"],
                  multi_sub_dt,
                  multi_disc_dt,
                  multi_net_dt,
                  multi_shop_dt,
              )
              rows_to_add.append([
                  dt_str,
                  final_type,
                  it["full_cat"],
                  float(it["net_price"]),
                  it["note"],
                  wallet_entry,
                  meta_str,
              ])
              popup_items.append({
                  "cat": it["full_cat"],
                  "note": it["note"],
                  "orig": it["price"],
                  "net": it["net_price"],
              })

            sheet.append_rows(rows_to_add)
            st.session_state["dt_bill_item_ids"] = [0, 1]
            st.session_state["dt_bill_next_id"] = 2
            st.session_state.form_ver += 1
            st.session_state["tx_success_popup"] = {
                "type": final_type,
                "cat": (
                    f"บิลรวม {len(multi_items_dt)} รายการ"
                    + (f" ({multi_shop_dt})" if multi_shop_dt else "")
                ),
                "amt": float(multi_net_dt),
                "wallet": wallet_entry,
                "note": "",
                "bill_items": popup_items,
                "bill_subtotal": multi_sub_dt,
                "bill_discount": multi_disc_dt,
            }
            fetch_main_data.clear()
            st.rerun()
      else:
        amount = st.number_input(
            "Amount (THB)",
            min_value=0.0,
            step=50.0,
            format="%.2f",
            value=None,
            placeholder="0.00",
            key=f"dt_amount_{st.session_state.form_ver}",
        )

        alloc_pcts_dt = {}
        if (
            "เงินออม" in type_entry
            and dt_alloc_mode == "🔀 แบ่งหลายเป้าหมาย (Split)"
        ):
          if len(selected_goals_split_dt) > 0:
            st.markdown(
                "<p style='font-size:14px; font-weight:600; color:#2a9d8f;"
                " margin-bottom:5px;'>📊 ระบุสัดส่วน % (พิมพ์ตัวเลข หรือ"
                " เลื่อนปรับอัตโนมัติ)</p>",
                unsafe_allow_html=True,
            )

            current_amt = amount if amount else 0.0

            caps_dt = {}
            for g in selected_goals_split_dt:
              limit_amt = get_goal_limit(g, df_goals, is_withdraw_mode)
              if current_amt > 0:
                caps_dt[g] = min(100.0, (limit_amt / current_amt) * 100.0)
              else:
                caps_dt[g] = 100.0

            state_key, on_change_widget = setup_balance_logic(
                "dt", selected_goals_split_dt, caps_dt
            )

            cols_pct = st.columns(2)
            for idx, g in enumerate(selected_goals_split_dt):
              with cols_pct[idx % 2]:
                raw_g_key = g.split(" (")[0]
                _max = caps_dt[g]

                st.session_state[f"dt_num_{g}"] = st.session_state[state_key][g]
                st.session_state[f"dt_sld_{g}"] = st.session_state[state_key][g]

                split_thb = current_amt * (
                    st.session_state[state_key][g] / 100.0
                )
                cap_text = f" / สูงสุด {_max:.1f}%" if _max < 100.0 else ""

                st.markdown(
                    f"<span style='font-size:14px;"
                    f" font-weight:500;'>{raw_g_key}</span> <span"
                    f" style='font-size:13px; color:#2a9d8f;'>"
                    f" (฿{split_thb:,.0f}{cap_text})</span>",
                    unsafe_allow_html=True,
                )

                if _max <= 0.0:
                  st.info(f"🎉 เป้าหมายเต็มแล้ว!")
                  st.session_state[state_key][g] = 0.0
                else:
                  c_num, c_sld, c_lock = st.columns([1.5, 3, 0.8])
                  with c_num:
                    st.number_input(
                        "hidden_num",
                        min_value=0.0,
                        max_value=float(_max),
                        step=1.0,
                        format="%.1f",
                        key=f"dt_num_{g}",
                        on_change=on_change_widget,
                        args=(g, "num"),
                        label_visibility="collapsed",
                    )
                  with c_sld:
                    st.slider(
                        "hidden_sld",
                        min_value=0.0,
                        max_value=float(_max),
                        step=0.1,
                        format="%.1f%%",
                        key=f"dt_sld_{g}",
                        on_change=on_change_widget,
                        args=(g, "sld"),
                        label_visibility="collapsed",
                    )
                  with c_lock:
                    st.checkbox("🔒", key=f"lock_dt_{g}", help="ล็อกสัดส่วน")

            alloc_pcts_dt = st.session_state[state_key]

            total_cap_sum = sum(caps_dt.values())
            if total_cap_sum < 99.9 and current_amt > 0:
              st.warning(
                  f"⚠️ เงินที่คุณระบุมากเกินกว่าเป้าหมายที่เลือกไว้จะรับได้!"
                  f" (ใส่ได้สูงสุด {total_cap_sum:.1f}%) กรุณาเพิ่ม '📦"
                  " คลังออมทั่วไป' ในตัวเลือกด้านบนเพื่อรับยอดเงินที่ล้น"
              )
          else:
            st.warning("⚠️ กรุณาเลือกเป้าหมายที่ต้องการแบ่งเงินด้านบนก่อนครับ")

        # 💡 ระบบวิเคราะห์โน้ตแนะนำตามหมวดหมู่ (Desktop Mode)
        smart_note_suggestions_dt = get_smart_note_suggestions(
            df, main_cat_dt, sub_cat_dt
        )
        note_input_key_dt = f"dt_note_{st.session_state.form_ver}"
        if note_input_key_dt not in st.session_state:
          st.session_state[note_input_key_dt] = ""

        if smart_note_suggestions_dt:
          st.caption(
              "💡 แนะนำจากที่เคยพิมพ์ในหมวดนี้ (พิมพ์ค้นหาหรือคลิกเลือกได้เลย):"
          )

          def on_select_suggested_note_dt():
            chosen = st.session_state[
                f"dt_note_picker_{st.session_state.form_ver}"
            ]
            if chosen and chosen != "(พิมพ์ระบุเองด้านล่าง)":
              st.session_state[note_input_key_dt] = chosen

          note_options_dt = [
              "(พิมพ์ระบุเองด้านล่าง)"
          ] + smart_note_suggestions_dt
          st.selectbox(
              "ค้นหาคำจากประวัติ:",
              note_options_dt,
              key=f"dt_note_picker_{st.session_state.form_ver}",
              on_change=on_select_suggested_note_dt,
              label_visibility="collapsed",
          )

          top_chips_dt = smart_note_suggestions_dt[:5]
          chip_cols_dt = st.columns(len(top_chips_dt))
          for idx_c, chip_text in enumerate(top_chips_dt):
            if chip_cols_dt[idx_c].button(
                f"⚡ {chip_text}",
                key=f"dt_chip_{idx_c}_{st.session_state.form_ver}",
                use_container_width=True,
            ):
              st.session_state[note_input_key_dt] = chip_text
              st.rerun()

        note = st.text_input(
            "Note (รายละเอียด)",
            placeholder="พิมพ์รายละเอียด หรือเลือกจากคำแนะนำด้านบน...",
            key=note_input_key_dt,
        )

        if st.button("Save Transaction", use_container_width=True):
          if amount is None or amount <= 0:
            st.error("กรุณาระบุจำนวนเงินครับ")
          else:
            if (
                "เงินออม" in type_entry
                and dt_alloc_mode == "🔀 แบ่งหลายเป้าหมาย (Split)"
            ):
              if len(selected_goals_split_dt) == 0:
                st.error("❌ กรุณาเลือกเป้าหมายที่จะแบ่งเงินครับ")
                st.stop()
              total_pct = sum(alloc_pcts_dt.values())

              if abs(total_pct - 100.0) > 0.1:
                total_cap_sum = sum(caps_dt.values())
                if total_cap_sum < 99.5:
                  st.error(
                      "❌ เงินล้นเป้าหมาย! (สล็อตตัน) กรุณาเพิ่ม '📦"
                      " คลังออมทั่วไป' ในช่องด้านบนเพื่อให้ระบบมีสล็อตเก็บเงินส่วนที่ล้นครับ"
                  )
                  st.stop()
                else:
                  st.error(
                      f"❌ สัดส่วนรวมต้องเท่ากับ 100% (ตอนนี้รวมได้"
                      f" {total_pct:.1f}%) กรุณาเช็คตัวเลขและตัวล็อก 🔒 อีกครั้ง"
                  )
                  st.stop()

            final_type = type_entry.split(" ")[1]
            final_time_dt = (
                datetime.datetime.now(TZ_TH).time()
                if time_shortcut_dt == "⏱️ เวลาปัจจุบัน"
                else parse_custom_time(
                    chosen_time_dt_str, datetime.datetime.now(TZ_TH).time()
                )
            )
            combined_datetime = datetime.datetime.combine(
                chosen_date_dt, final_time_dt
            )

            popup_cat_display = ""
            if final_type == "เงินออม":
              if "เบิกออกมาใช้" in sav_action:
                final_type = "ถอนเงินออม"

              if dt_alloc_mode == "🎯 เป้าหมายเดียว (Single)":
                raw_goal_name = selected_goal_dt.split(" (")[0]
                sub_cat_final = (
                    f"{action_name} [{raw_goal_name}]"
                    if raw_goal_name != "📦 คลังออมทั่วไป"
                    else action_name
                )
                full_category = f"{main_cat_dt}: {sub_cat_final}"
                popup_cat_display = full_category

                delta_val = (
                    float(amount) if final_type == "เงินออม" else -float(amount)
                )
                update_goal_saved_delta(raw_goal_name, delta_val)
                sheet.append_row([
                    combined_datetime.strftime("%Y-%m-%d %H:%M:%S"),
                    final_type,
                    full_category,
                    amount,
                    note,
                    wallet_entry,
                    "",
                ])

              else:
                popup_cat_display = (
                    f"{main_cat_dt}: {action_name} (แบ่ง {len(alloc_pcts_dt)}"
                    " เป้าหมาย)"
                )
                for g, pct in alloc_pcts_dt.items():
                  if pct > 0:
                    split_amt = float(amount) * (pct / 100.0)
                    raw_g_name = g.split(" (")[0]
                    sub_cat_final = (
                        f"{action_name} [{raw_g_name}]"
                        if raw_g_name != "📦 คลังออมทั่วไป"
                        else action_name
                    )
                    full_category = f"{main_cat_dt}: {sub_cat_final}"
                    split_note = (
                        f"{note} (แบ่ง {pct:.1f}%)"
                        if note
                        else f"แบ่ง {pct:.1f}%"
                    )

                    delta_val = (
                        float(split_amt)
                        if final_type == "เงินออม"
                        else -float(split_amt)
                    )
                    update_goal_saved_delta(raw_g_name, delta_val)
                    sheet.append_row([
                        combined_datetime.strftime("%Y-%m-%d %H:%M:%S"),
                        final_type,
                        full_category,
                        split_amt,
                        split_note,
                        wallet_entry,
                        "",
                    ])
            else:
              full_category = (
                  f"{main_cat_dt}: {sub_cat_dt}"
                  if sub_cat_dt != "ทั่วไป"
                  else main_cat_dt
              )
              popup_cat_display = full_category
              sheet.append_row([
                  combined_datetime.strftime("%Y-%m-%d %H:%M:%S"),
                  final_type,
                  full_category,
                  amount,
                  note,
                  wallet_entry,
                  "",
              ])

            st.session_state.form_ver += 1
            st.session_state["tx_success_popup"] = {
                "type": final_type,
                "cat": popup_cat_display,
                "amt": float(amount),
                "wallet": wallet_entry,
                "note": note,
            }
            fetch_main_data.clear()
            st.rerun()

    with col_recent:
      render_recent_5_transactions(df)

  # ==========================================
  # 📊 Tab 2: Dashboard
  # ==========================================
  with tab2:
    df_chart = df.copy()

    cycles_data = fetch_cycles()
    df_cycles = (
        pd.DataFrame(cycles_data)
        if cycles_data
        else pd.DataFrame(
            columns=[
                "ชื่อรอบบัญชี",
                "เริ่มต้น",
                "สิ้นสุด",
                "สถานะ",
                "ยอดยกมา",
                "เงินจริงกรุงไทย",
            ]
        )
    )

    cycle_options = []
    active_cycle_name = "รอบปัจจุบัน"
    active_row_idx = None
    active_carry_forward = 0.0

    for idx, row in df_cycles.iterrows():
      c_name = str(row["ชื่อรอบบัญชี"]).strip()
      c_status = str(row["สถานะ"]).strip()
      c_start = str(row["เริ่มต้น"]).strip()
      c_end = str(row["สิ้นสุด"]).strip()
      c_carry = (
          float(row.get("ยอดยกมา", 0.0))
          if pd.notnull(row.get("ยอดยกมา"))
          and str(row.get("ยอดยกมา")).strip() != ""
          else 0.0
      )
      c_kt_real = (
          float(row.get("เงินจริงกรุงไทย", 0.0))
          if pd.notnull(row.get("เงินจริงกรุงไทย"))
          and str(row.get("เงินจริงกรุงไทย")).strip() != ""
          else 0.0
      )

      if c_status == "ACTIVE":
        active_cycle_name = c_name
        active_row_idx = idx + 2
        active_carry_forward = c_carry
        cycle_options.append((
            f"🟢 {c_name} (เริ่ม {c_start[:10]})",
            c_start,
            None,
            c_carry,
            c_kt_real,
            idx + 2,
        ))
      else:
        cycle_options.append((
            f"📅 {c_name} ({c_start[:10]} - {c_end[:10]})",
            c_start,
            c_end,
            c_carry,
            c_kt_real,
            idx + 2,
        ))

    cycle_options.reverse()
    cycle_labels = [opt[0] for opt in cycle_options] + [
        "🌟 แสดงข้อมูลทั้งหมด (All Time)"
    ]

    col_dash_title, col_cycle_select = st.columns([1, 2])
    with col_dash_title:
      st.markdown(
          "<p class='quick-add-text' style='margin-top:5px;'>📊 Overview"
          " (รอบบัญชี)</p>",
          unsafe_allow_html=True,
      )
    with col_cycle_select:
      selected_cycle_label = st.selectbox(
          "⏳ เลือก Circle ในการแสดงผล:",
          cycle_labels,
          index=0,
          label_visibility="collapsed",
      )

    df_cycle = df_chart.copy()
    df_cumulative = df_chart.copy()
    selected_carry = 0.0
    selected_kt_real = 0.0
    selected_row_idx = None

    if selected_cycle_label != "🌟 แสดงข้อมูลทั้งหมด (All Time)":
      for (
          label,
          start_str,
          end_str,
          carry_val,
          kt_val,
          r_idx,
      ) in cycle_options:
        if label == selected_cycle_label:
          selected_carry = carry_val
          selected_kt_real = kt_val
          selected_row_idx = r_idx
          start_dt = parse_clean_datetime(pd.Series([start_str])).iloc[0]
          if end_str and pd.notnull(end_str) and str(end_str).strip() != "":
            end_dt = parse_clean_datetime(pd.Series([end_str])).iloc[0]
            df_cycle = df_cycle[
                (df_cycle["วันเวลา"] >= start_dt)
                & (df_cycle["วันเวลา"] <= end_dt)
            ]
            df_cumulative = df_cumulative[df_cumulative["วันเวลา"] <= end_dt]
          else:
            df_cycle = df_cycle[df_cycle["วันเวลา"] >= start_dt]
          break

    inv_mask = (
        df_cycle["ประเภท"]
        .astype(str)
        .str.contains("ลงทุน|invest", case=False, na=False)
        | df_cycle["หมวดหมู่"]
        .astype(str)
        .str.contains(
            "ลงทุน|invest|หุ้น|กองทุน|crypto|คริปโต|gold|ทอง",
            case=False,
            na=False,
        )
        | df_cycle["รายละเอียด"]
        .astype(str)
        .str.contains(
            "ลงทุน|invest|หุ้น|กองทุน|crypto|คริปโต|gold|ทอง",
            case=False,
            na=False,
        )
    ) & ~df_cycle["ประเภท"].astype(str).str.contains(
        "ถอน|คืน|ปรับยอด", case=False, na=False
    )
    inv = float(df_cycle[inv_mask]["จำนวนเงิน"].sum())

    _, _, _, _, sav_flow, _ = calculate_savings_metrics(df_cycle)

    inc_mask = df_cycle["ประเภท"].astype(str).str.contains(
        "รายรับ|income", case=False, na=False
    ) & ~df_cycle["ประเภท"].astype(str).str.contains(
        "รับคืน|คืน|ปรับยอด", case=False, na=False
    )
    inc = float(df_cycle[inc_mask]["จำนวนเงิน"].sum())

    exp_mask = (
        df_cycle["ประเภท"]
        .astype(str)
        .str.contains("รายจ่าย|expense", case=False, na=False)
        & ~inv_mask
        & ~df_cycle["หมวดหมู่"]
        .astype(str)
        .str.contains(
            "ฝากออม|ออมเงิน|เงินออม|เก็บออม|aomsin|ออมสิน",
            case=False,
            na=False,
        )
        & ~df_cycle["ประเภท"].astype(str).str.contains(
            "ปรับยอด", case=False, na=False
        )
    )
    exp = float(df_cycle[exp_mask]["จำนวนเงิน"].sum())
    expense_df = df_cycle[exp_mask].copy()

    wallet_balances, net_wealth_total = compute_wallet_balances(
        df_cumulative, wallet_list
    )

    # --- 💳 แสดงการ์ดธนาคาร ---
    st.markdown(
        render_wallet_cards_html(wallet_balances, net_wealth_total),
        unsafe_allow_html=True,
    )

    primary_wallet_name = wallet_list[0] if wallet_list else "ธนาคารหลัก"
    primary_wallet_bal = wallet_balances.get(primary_wallet_name, 0.0)

    # 🔥 กล่องคาลิเบรท
    if selected_cycle_label != "🌟 แสดงข้อมูลทั้งหมด (All Time)":
      with st.expander(
          "⚖️ คาลิเบรทเงินจริงทุกกระเป๋า (Multi-Wallet Sync) —"
          " ปรับยอดให้ตรงตามแอปธนาคารทันที",
          expanded=False,
      ):
        st.caption(
            "💡 กรอกตัวเลขเงินจริงที่เหลืออยู่ในแต่ละแอปตอนนี้"
            " แล้วกดปุ่มสีส้มด้านล่าง ระบบจะปรับยอดทุกการ์ดให้ตรงเป๊ะ 100%"
            " ทันทีโดยไม่กระทบสถิติรายจ่าย!"
        )

        with st.form("multi_wallet_calibrate_form", clear_on_submit=False):
          target_balances = {}
          cols_per_row = min(4, len(wallet_list))
          for i in range(0, len(wallet_list), cols_per_row):
            row_wallets = wallet_list[i : i + cols_per_row]
            cols = st.columns(len(row_wallets))
            for j, w in enumerate(row_wallets):
              with cols[j]:
                curr_val = wallet_balances.get(w, 0.0)
                val = st.number_input(
                    f"💳 {w}",
                    value=None,
                    placeholder=f"แอป: ฿{curr_val:,.2f}",
                    step=10.0,
                    format="%.2f",
                    key=f"cal_inp_{i+j}",
                )
                target_balances[w] = val

          sync_btn = st.form_submit_button(
              "⚡ ปรับยอดจริงทุกกระเป๋าให้ตรงทันที (1-Click Sync)",
              use_container_width=True,
          )
          if sync_btn:
            now_str = datetime.datetime.now(TZ_TH).strftime("%Y-%m-%d %H:%M:%S")
            changed = False
            for w, t_val in target_balances.items():
              if t_val is not None:
                curr_b = wallet_balances.get(w, 0.0)
                diff_w = t_val - curr_b
                if abs(diff_w) >= 0.01:
                  changed = True
                  if diff_w > 0:
                    sheet.append_row([
                        now_str,
                        "⚖️ ปรับยอดเพิ่ม",
                        "ปรับยอดบัญชีจริง",
                        float(abs(diff_w)),
                        "คาลิเบรทยอดเงินจริง",
                        w,
                        "",
                    ])
                  else:
                    sheet.append_row([
                        now_str,
                        "⚖️ ปรับยอดลด",
                        "ปรับยอดบัญชีจริง",
                        float(abs(diff_w)),
                        "คาลิเบรทยอดเงินจริง",
                        w,
                        "",
                    ])
            if changed:
              fetch_main_data.clear()
              st.success("🎉 ซิงค์ยอดเงินจริงครบทุกกระเป๋าเรียบร้อยครับ!")
              st.rerun()
            else:
              st.warning(
                  "กรุณากรอกยอดเงินจริงของกระเป๋าที่ต้องการปรับอย่างน้อย 1"
                  " ช่องก่อนกดบันทึกครับ"
              )

    m1, m2, m3, m4, m5 = st.columns(5)
    net_title_class = (
        "metric-title" if net_wealth_total >= 0 else "metric-title-alert"
    )
    m1.markdown(
        f"<div class='metric-card'><div class='{net_title_class}'>Net Wealth"
        " (รวมทั้งหมด)</div><div"
        f" class='metric-value'>฿{net_wealth_total:,.0f}</div><div"
        " class='metric-currency'>THB</div></div>",
        unsafe_allow_html=True,
    )
    m2.markdown(
        "<div class='metric-card'><div class='metric-title'>Income (รอบนี้)"
        " <span style='color:#2a9d8f;'>↗</span></div><div"
        f" class='metric-value'>฿{inc:,.0f}</div><div"
        " class='metric-currency'>THB</div></div>",
        unsafe_allow_html=True,
    )
    m3.markdown(
        "<div class='metric-card'><div class='metric-title'>Expenses <span"
        " style='color:#f9744b;'>↘</span></div><div"
        f" class='metric-value'>฿{exp:,.0f}</div><div"
        " class='metric-currency'>THB</div></div>",
        unsafe_allow_html=True,
    )

    loan_badge = (
        "<div style='font-size:11px;color:#f9744b;font-weight:600;margin-top:2px;'>⚠️"
        f" หนี้ค้าง: ฿{outstanding_loan:,.0f}</div>"
        if outstanding_loan > 0
        else ""
    )
    m4.markdown(
        "<div class='metric-card'><div class='metric-title'>Savings <span"
        " style='color:#457b9d;'>↗</span></div><div"
        f" class='metric-value'>฿{sav_flow:,.0f}</div><div"
        " style='font-size:11px;color:#457b9d;font-weight:600;margin-top:2px;'>🏦"
        f" คลังรวม: ฿{total_sav_now:,.0f}</div>{loan_badge}</div>",
        unsafe_allow_html=True,
    )
    m5.markdown(
        "<div class='metric-card'><div class='metric-title'>Investments <span"
        " style='color:#e9c46a;'>↗</span></div><div"
        f" class='metric-value'>฿{inv:,.0f}</div><div"
        " class='metric-currency'>THB</div></div>",
        unsafe_allow_html=True,
    )

    st.markdown("---")

    # 🔥 🏆 สรุปการจัดสรรเงิน (ออม & ลงทุน) ในแต่ละรอบบัญชี
    st.markdown(
        "<p class='quick-add-text'>🏆 สรุปการจัดสรรเงิน (ออม & ลงทุน)"
        " ในแต่ละรอบบัญชี</p>",
        unsafe_allow_html=True,
    )
    cycle_summary_data = []

    for label, start_str, end_str, _, _, _ in cycle_options:
      c_start_dt = parse_clean_datetime(pd.Series([start_str])).iloc[0]
      if end_str and pd.notnull(end_str) and str(end_str).strip() != "":
        c_end_dt = parse_clean_datetime(pd.Series([end_str])).iloc[0]
        df_c = df_chart[
            (df_chart["วันเวลา"] >= c_start_dt)
            & (df_chart["วันเวลา"] <= c_end_dt)
        ]
      else:
        df_c = df_chart[df_chart["วันเวลา"] >= c_start_dt]

      c_inv_mask = (
          df_c["ประเภท"]
          .astype(str)
          .str.contains("ลงทุน|invest", case=False, na=False)
          | df_c["หมวดหมู่"]
          .astype(str)
          .str.contains(
              "ลงทุน|invest|หุ้น|กองทุน|crypto|คริปโต|gold|ทอง",
              case=False,
              na=False,
          )
          | df_c["รายละเอียด"]
          .astype(str)
          .str.contains(
              "ลงทุน|invest|หุ้น|กองทุน|crypto|คริปโต|gold|ทอง",
              case=False,
              na=False,
          )
      ) & ~df_c["ประเภท"].astype(str).str.contains(
          "ถอน|คืน|ปรับยอด", case=False, na=False
      )
      c_inv = float(df_c[c_inv_mask]["จำนวนเงิน"].sum())

      _, _, _, _, c_sav, _ = calculate_savings_metrics(df_c)

      clean_label = label.replace("🟢 ", "").replace("📅 ", "").split(" (")[0]

      cycle_summary_data.append({
          "รอบบัญชี (Cycle)": clean_label,
          "🐷 เงินออม (Savings)": c_sav,
          "📈 เงินลงทุน (Investments)": c_inv,
      })

    if cycle_summary_data:
      df_cycle_sum = pd.DataFrame(cycle_summary_data[::-1])

      c_cy_chart, c_cy_table = st.columns([1.8, 1])
      with c_cy_chart:
        df_melt = df_cycle_sum.melt(
            id_vars="รอบบัญชี (Cycle)",
            var_name="ประเภท",
            value_name="จำนวนเงิน",
        )
        fig_cy = px.bar(
            df_melt,
            x="รอบบัญชี (Cycle)",
            y="จำนวนเงิน",
            color="ประเภท",
            barmode="group",
            color_discrete_map={
                "🐷 เงินออม (Savings)": "#457b9d",
                "📈 เงินลงทุน (Investments)": "#e9c46a",
            },
            text="จำนวนเงิน",
        )
        fig_cy.update_traces(
            texttemplate="฿%{text:,.0f}", textposition="outside"
        )
        fig_cy.update_layout(
            plot_bgcolor="rgba(0,0,0,0)",
            paper_bgcolor="rgba(0,0,0,0)",
            xaxis=dict(showgrid=False, title=""),
            yaxis=dict(
                showgrid=True,
                gridcolor="rgba(128, 128, 128, 0.08)",
                title="จำนวนเงิน (THB)",
            ),
            legend=dict(
                orientation="h",
                yanchor="bottom",
                y=1.02,
                xanchor="center",
                x=0.5,
                title="",
            ),
            margin=dict(t=30, b=0, l=0, r=0),
            uniformtext_minsize=9,
            uniformtext_mode="hide",
        )
        st.plotly_chart(fig_cy, use_container_width=True, theme="streamlit")

      with c_cy_table:
        st.caption("📋 ตารางสรุปยอดแยกตามรอบบัญชี")
        df_cycle_show = df_cycle_sum.copy().sort_index(ascending=False)
        df_cycle_show["🐷 เงินออม (Savings)"] = df_cycle_show[
            "🐷 เงินออม (Savings)"
        ].apply(lambda x: f"฿ {x:,.2f}")
        df_cycle_show["📈 เงินลงทุน (Investments)"] = df_cycle_show[
            "📈 เงินลงทุน (Investments)"
        ].apply(lambda x: f"฿ {x:,.2f}")
        st.dataframe(df_cycle_show, use_container_width=True, hide_index=True)

    st.markdown("---")

    # 🔥 🛡️ Smart Budget Tracker
    col_b_title, col_b_toggle = st.columns([2.5, 1])
    with col_b_title:
      st.markdown(
          "<p class='quick-add-text'>🛡️ Smart Budget Tracker"
          " (ระบบควบคุมงบประมาณ)</p>",
          unsafe_allow_html=True,
      )
    with col_b_toggle:
      enable_budget = st.toggle("🎯 เปิดโหมด Budget Tracker", value=False)

    if enable_budget:
      st.caption(
          "💡 ติดตามว่าคุณใช้เงินไปเท่าไหร่แล้วในแต่ละหมวดหมู่"
          " (ตั้งงบได้ทั้งหมวดหลักและย่อย) และเหลือโควต้าอีกกี่บาท"
      )

      with st.expander("⚙️ ตั้งค่างบประมาณ (Set Budgets)", expanded=False):
        st.info(
            "คลิกที่ช่อง 'หมวดหมู่เป้าหมาย' เพื่อเลือกหมวดหมู่หลัก หรือ"
            " หมวดหมู่ย่อย ที่ต้องการคุมงบประมาณได้เลยครับ 👇"
        )

        budget_options = []
        if "💸 รายจ่าย" in SUB_CATEGORIES:
          for main_cat, sub_cats in SUB_CATEGORIES["💸 รายจ่าย"].items():
            budget_options.append(main_cat)
            for sub_cat in sub_cats:
              if sub_cat != "ทั่วไป" and sub_cat.strip() != "":
                budget_options.append(f"{main_cat}: {sub_cat}")
        budget_options = sorted(list(set(budget_options)))

        if not budget_options:
          budget_options = ["อาหาร/เครื่องดื่ม", "ค่าเดินทาง", "ของใช้ส่วนตัว"]

        edited_budgets = st.data_editor(
            df_budgets,
            use_container_width=True,
            num_rows="dynamic",
            column_config={
                "หมวดหมู่เป้าหมาย": st.column_config.SelectboxColumn(
                    "หมวดหมู่เป้าหมาย (เลือก)",
                    help="เลือกหมวดหมู่ที่ต้องการจำกัดงบ",
                    options=budget_options,
                    required=True,
                ),
                "งบประมาณ (บาท)": st.column_config.NumberColumn(
                    "งบประมาณ (บาท)", min_value=0.0, format="฿ %.2f"
                ),
            },
            key="budget_editor_v12",
        )
        if st.button("💾 บันทึกงบประมาณ", use_container_width=True):
          clean_b = edited_budgets.fillna("")
          budget_sheet.clear()
          budget_sheet.update(
              range_name="A1",
              values=[clean_b.columns.values.tolist()]
              + clean_b.values.tolist(),
          )
          fetch_budgets.clear()
          st.success("อัปเดตงบประมาณเรียบร้อย!")
          st.rerun()

      exp_summary = expense_df.groupby("หมวดหมู่หลัก", as_index=False)[
          "จำนวนเงิน"
      ].sum()
      exp_sub_summary = expense_df.groupby("หมวดหมู่", as_index=False)[
          "จำนวนเงิน"
      ].sum()

      spent_dict = {}
      for _, r in exp_summary.iterrows():
        spent_dict[str(r["หมวดหมู่หลัก"]).strip()] = float(r["จำนวนเงิน"])
      for _, r in exp_sub_summary.iterrows():
        spent_dict[str(r["หมวดหมู่"]).strip()] = float(r["จำนวนเงิน"])

      all_tracked_cats = [
          str(x).strip()
          for x in df_budgets["หมวดหมู่เป้าหมาย"].tolist()
          if str(x).strip()
      ]

      if not all_tracked_cats:
        st.warning(
            "⚠️ ยังไม่ได้ตั้งค่างบประมาณ กรุณากดเมนู '⚙️ ตั้งค่างบประมาณ'"
            " ด้านบนครับ"
        )
      else:
        selected_trackers = st.multiselect(
            "🔎 เลือกหมวดหมู่ที่ต้องการดูงบประมาณ:",
            all_tracked_cats,
            default=all_tracked_cats,
            key="budget_tracker_select",
        )

        if selected_trackers:
          for cat in selected_trackers:
            try:
              budget_amt = float(
                  df_budgets[df_budgets["หมวดหมู่เป้าหมาย"] == cat][
                      "งบประมาณ (บาท)"
                  ].iloc[0]
              )
            except:
              budget_amt = 0.0

            spent_amt = spent_dict.get(cat, 0.0)
            rem_amt = budget_amt - spent_amt
            pct = (spent_amt / budget_amt) * 100 if budget_amt > 0 else 100

            if pct < 60:
              color, emo, msg = (
                  "#2a9d8f",
                  "🟢",
                  "ดีมาก! คุณยังเหลือโควต้าอีกเยอะ ใช้จ่ายได้สบายๆ",
              )
            elif pct < 85:
              color, emo, msg = (
                  "#e9c46a",
                  "🟡",
                  "เริ่มตึงมือแล้วนะ! ควรระมัดระวังการใช้จ่ายในหมวดหมู่นี้",
              )
            elif pct <= 100:
              color, emo, msg = (
                  "#f9744b",
                  "🟠",
                  "อันตราย! งบหมวดนี้ใกล้จะทะลุแล้ว เลี่ยงการซื้อของที่ไม่จำเป็นด่วน",
              )
            else:
              color, emo, msg = (
                  "#d62828",
                  "🔴",
                  "ทะลุงบ! คุณใช้เงินเกินโควต้าที่ตั้งไว้แล้ว"
                  " ควรประหยัดงบส่วนอื่นมาชดเชย",
              )

            budget_card_html = (
                "<div style='background-color:"
                f" var(--secondary-background-color); border: 1px solid"
                f" {color}50; border-left: 5px solid {color}; padding: 15px;"
                " border-radius: 10px; margin-bottom: 12px;'>"
                "<div style='display: flex; justify-content: space-between;"
                " align-items: center; margin-bottom: 8px;'>"
                f"<span style='font-size: 16px; font-weight: 600;'>{emo}"
                f" {cat}</span>"
                f"<span style='font-size: 14px; font-weight: 600; color:"
                f" {color};'>{pct:.1f}%</span></div>"
                "<div style='width: 100%; background-color:"
                " rgba(128,128,128,0.2); border-radius: 10px; height: 8px;"
                " margin-bottom: 10px;'>"
                f"<div style='width: {min(pct, 100)}%; background-color:"
                f" {color}; border-radius: 10px; height: 100%;'></div></div>"
                "<div style='display: flex; justify-content: space-between;"
                " font-size: 13px; opacity: 0.8;'>"
                f"<span>💸 ใช้ไป: <b>฿{spent_amt:,.2f}</b></span>"
                f"<span>🎯 งบตั้งไว้: <b>฿{budget_amt:,.2f}</b></span>"
                f"<span>💳 คงเหลือ: <b style='color:"
                f" {color};'>฿{rem_amt:,.2f}</b></span></div>"
                f"<div style='margin-top: 8px; font-size: 12px; color:"
                f" {color}; font-weight: 500;'>💡 Smart Insight:"
                f" {msg}</div></div>"
            )
            st.markdown(budget_card_html, unsafe_allow_html=True)
        else:
          st.info("กรุณาเลือกหมวดหมู่ที่ต้องการติดตามครับ")
    st.markdown("---")

    # ==========================================
    # 🔄 Cycle Control
    # ==========================================
    with st.expander(
        "🔄 เปิด Circle ใหม่ & สั่งตัดรอบบัญชี (Cycle Control)", expanded=False
    ):
      st.write(
          f"📌 รอบบัญชีที่กำลังใช้งานอยู่ตอนนี้คือ: **{active_cycle_name}**"
      )
      with st.form("new_cycle_form"):
        new_circle_name = st.text_input(
            "ชื่อ Circle ใหม่ที่จะเปิด (เช่น September 2026)",
            placeholder="ระบุชื่อรอบเดือนใหม่...",
        )
        if st.form_submit_button(
            "⏹️ จบรอบปัจจุบัน & เริ่ม Circle ใหม่ทันที",
            use_container_width=True,
        ):
          now_timestamp = datetime.datetime.now(TZ_TH).strftime(
              "%Y-%m-%d %H:%M:%S"
          )
          if active_row_idx:
            cycle_sheet.update_cell(int(active_row_idx), 3, now_timestamp)
            cycle_sheet.update_cell(int(active_row_idx), 4, "CLOSED")
            cycle_sheet.update_cell(
                int(active_row_idx), 6, float(primary_wallet_bal)
            )

          final_name = (
              new_circle_name
              if new_circle_name.strip()
              else f"Circle {datetime.datetime.now(TZ_TH).strftime('%B %Y')}"
          )
          start_carry = (
              float(selected_kt_real)
              if selected_kt_real > 0
              else float(primary_wallet_bal)
          )
          cycle_sheet.append_row([
              final_name,
              now_timestamp,
              "",
              "ACTIVE",
              start_carry,
              start_carry,
          ])
          fetch_cycles.clear()
          st.success(
              f"จบรอบเดิมและเริ่ม {final_name} พร้อมตั้งต้นด้วยยอดจริง"
              f" ฿{start_carry:,.2f} เรียบร้อยครับ!"
          )
          st.rerun()

    st.markdown("---")

    # ==========================================
    # 🔥 📊 Periodic Bar Analysis
    # ==========================================
    def clean_type_name(t_str):
      t = str(t_str).strip()
      if "รายรับ" in t and "รับคืน" not in t:
        return "รายรับ"
      if "รายจ่าย" in t:
        return "รายจ่าย"
      if "ลงทุน" in t:
        return "เงินลงทุน"
      if "ถอน" in t and "ออม" in t:
        return "ถอนเงินออม"
      if "กู้" in t and "ออม" in t and "คืน" not in t:
        return "กู้เงินออม"
      if "คืน" in t and "กู้" in t:
        return "คืนเงินกู้ออม"
      if "ออม" in t:
        return "เงินออม"
      return t

    col_bar_title, col_bar_filter = st.columns([1.5, 2.5])
    with col_bar_title:
      st.markdown(
          "<p class='quick-add-text' style='margin-top:5px;'>📊 Periodic Bar"
          " Analysis (กราฟแท่งตามช่วงเวลา)</p>",
          unsafe_allow_html=True,
      )
    with col_bar_filter:
      c_bf1, c_bf2 = st.columns([1.2, 2.3])
      bar_timeframe = c_bf1.selectbox(
          "ช่วงเวลา (Timeframe):",
          [
              "รายวัน (Daily)",
              "รายสัปดาห์ (Weekly)",
              "รายเดือน (Monthly)",
              "รายปี (Yearly)",
          ],
          index=0,
          key="bar_tf_select",
      )
      bar_metric_mode = c_bf2.selectbox(
          "เลือกมิติข้อมูลที่ต้องการดู:",
          [
              "💸 รายจ่าย (Expenses)",
              "📥 รายรับ (Income)",
              "🐷 เงินออม (Savings)",
              "📈 เงินลงทุน (Investments)",
              "📊 เปรียบเทียบทุกประเภท (Grouped Bar)",
          ],
          index=0,
          key="bar_metric_select",
      )

    df_bar_raw = (
        df_cycle.copy()
        if selected_cycle_label != "🌟 แสดงข้อมูลทั้งหมด (All Time)"
        else df_chart.copy()
    )
    df_bar_raw = df_bar_raw.dropna(subset=["วันเวลา"])
    df_bar_raw = df_bar_raw.sort_values(by="วันเวลา")

    if not df_bar_raw.empty:
      df_bar_raw["ประเภท_clean"] = df_bar_raw["ประเภท"].apply(clean_type_name)

      if "รายวัน" in bar_timeframe:
        df_bar_raw["ช่วงเวลา_str"] = df_bar_raw["วันเวลา"].dt.strftime(
            "%d %b %Y"
        )
        df_bar_raw["sort_key"] = df_bar_raw["วันเวลา"].dt.date
        time_unit_label = "วัน"
      elif "รายสัปดาห์" in bar_timeframe:
        df_bar_raw["sort_key"] = (
            df_bar_raw["วันเวลา"].dt.to_period("W").dt.start_time
        )
        df_bar_raw["ช่วงเวลา_str"] = df_bar_raw["sort_key"].dt.strftime(
            "W%W (%d %b %Y)"
        )
        time_unit_label = "สัปดาห์"
      elif "รายเดือน" in bar_timeframe:
        df_bar_raw["sort_key"] = (
            df_bar_raw["วันเวลา"].dt.to_period("M").dt.start_time
        )
        df_bar_raw["ช่วงเวลา_str"] = df_bar_raw["sort_key"].dt.strftime("%b %Y")
        time_unit_label = "เดือน"
      else:
        df_bar_raw["sort_key"] = (
            df_bar_raw["วันเวลา"].dt.to_period("Y").dt.start_time
        )
        df_bar_raw["ช่วงเวลา_str"] = df_bar_raw["sort_key"].dt.strftime("%Y")
        time_unit_label = "ปี"

      if "เปรียบเทียบทุกประเภท" in bar_metric_mode:
        target_types = ["รายรับ", "รายจ่าย", "เงินออม", "เงินลงทุน"]
      elif "รายจ่าย" in bar_metric_mode:
        target_types = ["รายจ่าย"]
      elif "รายรับ" in bar_metric_mode:
        target_types = ["รายรับ"]
      elif "เงินออม" in bar_metric_mode:
        target_types = ["เงินออม"]
      else:
        target_types = ["เงินลงทุน"]

      df_bar_metric = df_bar_raw[
          df_bar_raw["ประเภท_clean"].isin(target_types)
      ].copy()

      if not df_bar_metric.empty:
        c_f_main, c_f_sub, c_f_color = st.columns([1.5, 1.5, 1.2])
        with c_f_main:
          available_cats_bar = sorted([
              str(c)
              for c in df_bar_metric["หมวดหมู่หลัก"].unique()
              if pd.notnull(c) and str(c).strip() != ""
          ])
          selected_bar_cats = st.multiselect(
              "🔎 กรองหมวดหมู่หลัก (เว้นว่าง=ทั้งหมด):",
              available_cats_bar,
              default=[],
              key="bar_cat_select",
          )

        if selected_bar_cats:
          df_bar_metric = df_bar_metric[
              df_bar_metric["หมวดหมู่หลัก"].isin(selected_bar_cats)
          ]

        with c_f_sub:
          available_subcats_bar = sorted([
              str(c)
              for c in df_bar_metric["หมวดหมู่ย่อย"].unique()
              if pd.notnull(c) and str(c).strip() != ""
          ])
          selected_bar_subcats = st.multiselect(
              "🔎 กรองหมวดหมู่ย่อย (เว้นว่าง=ทั้งหมด):",
              available_subcats_bar,
              default=[],
              key="bar_subcat_select",
          )

        if selected_bar_subcats:
          df_bar_metric = df_bar_metric[
              df_bar_metric["หมวดหมู่ย่อย"].isin(selected_bar_subcats)
          ]

        with c_f_color:
          bar_color_dim = st.radio(
              "🎨 แยกสีแท่งกราฟตาม:",
              ["หมวดหมู่หลัก", "หมวดหมู่ย่อย"],
              horizontal=True,
              key="bar_color_dim_radio",
          )

        if not df_bar_metric.empty:
          total_amt = df_bar_metric["จำนวนเงิน"].sum()
          unique_periods = df_bar_metric["sort_key"].nunique()
          avg_amt = total_amt / unique_periods if unique_periods > 0 else 0

          st.markdown(
              f"**💡 สรุปยอดรวมที่เลือก:** ทั้งหมด **฿{total_amt:,.2f}** |"
              f" เฉลี่ย **฿{avg_amt:,.2f} / {time_unit_label}** (จาก"
              f" {unique_periods} {time_unit_label})"
          )

          if "เปรียบเทียบทุกประเภท" in bar_metric_mode:
            grouped_bar_data = df_bar_metric.groupby(
                ["sort_key", "ช่วงเวลา_str", "ประเภท_clean"], as_index=False
            )["จำนวนเงิน"].sum()
            grouped_bar_data = grouped_bar_data.sort_values(by="sort_key")

            fig_bar = px.bar(
                grouped_bar_data,
                x="ช่วงเวลา_str",
                y="จำนวนเงิน",
                color="ประเภท_clean",
                color_discrete_map=HONEY_POT_MAP,
                barmode="group",
                text="จำนวนเงิน",
            )
            fig_bar.update_traces(
                texttemplate="฿%{text:,.0f}", textposition="outside"
            )
          else:
            stacked_data = df_bar_metric.groupby(
                [
                    "sort_key",
                    "ช่วงเวลา_str",
                    "หมวดหมู่หลัก",
                    "หมวดหมู่ย่อย",
                    "รายละเอียด",
                ],
                as_index=False,
            )["จำนวนเงิน"].sum()
            stacked_data = stacked_data.sort_values(
                by=["sort_key", "จำนวนเงิน"], ascending=[True, False]
            )

            color_col_bar = (
                "หมวดหมู่ย่อย"
                if bar_color_dim == "หมวดหมู่ย่อย"
                else "หมวดหมู่หลัก"
            )

            fig_bar = px.bar(
                stacked_data,
                x="ช่วงเวลา_str",
                y="จำนวนเงิน",
                color=color_col_bar,
                color_discrete_sequence=SUB_CAT_PALETTE,
                hover_data={
                    "หมวดหมู่หลัก": True,
                    "หมวดหมู่ย่อย": True,
                    "รายละเอียด": True,
                    "sort_key": False,
                },
                text="จำนวนเงิน",
            )
            fig_bar.update_traces(
                texttemplate="฿%{text:,.0f}",
                textposition="inside",
                insidetextanchor="middle",
            )

            total_by_period = stacked_data.groupby(
                ["sort_key", "ช่วงเวลา_str"], as_index=False
            )["จำนวนเงิน"].sum()
            for _, r in total_by_period.iterrows():
              fig_bar.add_annotation(
                  x=r["ช่วงเวลา_str"],
                  y=r["จำนวนเงิน"],
                  text=f"<b>฿{r['จำนวนเงิน']:,.0f}</b>",
                  showarrow=False,
                  yshift=14,
                  font=dict(size=14, color="white"),
              )

          fig_bar.update_layout(
              plot_bgcolor="rgba(0,0,0,0)",
              paper_bgcolor="rgba(0,0,0,0)",
              xaxis=dict(showgrid=False, title=""),
              yaxis=dict(
                  showgrid=True,
                  gridcolor="rgba(128, 128, 128, 0.08)",
                  title="จำนวนเงิน (THB)",
              ),
              legend=dict(
                  orientation="h",
                  yanchor="bottom",
                  y=1.02,
                  xanchor="center",
                  x=0.5,
                  title="",
              ),
              margin=dict(t=30, b=0, l=0, r=0),
              uniformtext_minsize=9,
              uniformtext_mode="hide",
          )
          st.plotly_chart(fig_bar, use_container_width=True, theme="streamlit")

          if "เปรียบเทียบทุกประเภท" not in bar_metric_mode:
            with st.expander(
                "📋 ตารางรายละเอียดแจกแจงรายการ"
                f" ({bar_metric_mode.split(' ')[1]})",
                expanded=False,
            ):
              st.caption(
                  "💡 ดูรายละเอียดและข้อความบันทึกย่อย (Note)"
                  " ว่าใช้จ่าย/รับเงิน จากอะไรบ้างในแต่ละบิลครับ"
              )
              show_exp_table = df_bar_metric[[
                  "วันที่",
                  "หมวดหมู่หลัก",
                  "หมวดหมู่ย่อย",
                  "รายละเอียด",
                  "จำนวนเงิน",
                  "กระเป๋า",
              ]].sort_values(by="วันที่", ascending=False)
              st.dataframe(
                  show_exp_table, use_container_width=True, hide_index=True
              )
        else:
          st.info("ไม่มีข้อมูลหลังจากการกรองหมวดหมู่ครับ")
      else:
        st.info(
            f"ไม่มีข้อมูล '{bar_metric_mode.split(' ')[1]}' ในช่วงเวลานี้ครับ"
        )
    else:
      st.info("ไม่มีข้อมูลการเงินบันทึกไว้ในรอบเดือนนี้ครับ")

    st.markdown("---")

    # ==========================================
    # 🔥 🍩 Expense Analysis
    # ==========================================
    st.markdown(
        "<p class='quick-add-text'>🍩 Expense Analysis"
        " (วิเคราะห์สัดส่วนรายจ่ายองค์รวม & เจาะลึกหมวดหมู่ย่อย)</p>",
        unsafe_allow_html=True,
    )

    if not expense_df.empty:
      raw_cats = expense_df["หมวดหมู่หลัก"].unique()
      all_main_cats = sorted([
          str(c).strip()
          for c in raw_cats
          if pd.notnull(c) and str(c).strip() != ""
      ])

      col_ef1, col_ef2, col_ef3 = st.columns([1.5, 1.5, 1.2])
      with col_ef1:
        selected_main_filter = st.multiselect(
            "🔎 เลือกหมวดหมู่หลัก:",
            all_main_cats,
            default=all_main_cats,
            key="exp_main_filter",
        )

      temp_exp_df = (
          expense_df[expense_df["หมวดหมู่หลัก"].isin(selected_main_filter)]
          if selected_main_filter
          else pd.DataFrame(columns=expense_df.columns)
      )

      with col_ef2:
        raw_subcats = (
            temp_exp_df["หมวดหมู่ย่อย"].unique()
            if not temp_exp_df.empty
            else []
        )
        all_sub_cats = sorted([
            str(c).strip()
            for c in raw_subcats
            if pd.notnull(c) and str(c).strip() != ""
        ])
        selected_sub_filter = st.multiselect(
            "🔎 เลือกหมวดหมู่ย่อย (เว้นว่าง=ดูทั้งหมดในหมวดหลัก):",
            all_sub_cats,
            default=[],
            key="exp_sub_filter",
        )

      with col_ef3:
        pie_view_level = st.radio(
            "🍩 มุมมองกราฟโดนัท:",
            ["หมวดหมู่หลัก", "หมวดหมู่ย่อย"],
            horizontal=True,
            key="pie_view_level_radio",
        )

      filtered_expense_df = temp_exp_df.copy()
      if selected_sub_filter:
        filtered_expense_df = filtered_expense_df[
            filtered_expense_df["หมวดหมู่ย่อย"].isin(selected_sub_filter)
        ]

      all_pie_data = expense_df.groupby("หมวดหมู่หลัก", as_index=False)[
          "จำนวนเงิน"
      ].sum()
      unique_main_cats = all_pie_data["หมวดหมู่หลัก"].tolist()
      cat_color_map = {
          cat: SUB_CAT_PALETTE[i % len(SUB_CAT_PALETTE)]
          for i, cat in enumerate(unique_main_cats)
      }

      col_chart1, col_chart2 = st.columns([1, 1.2])

      with col_chart1:
        if not filtered_expense_df.empty:
          if pie_view_level == "หมวดหมู่หลัก":
            pie_data = filtered_expense_df.groupby(
                "หมวดหมู่หลัก", as_index=False
            )["จำนวนเงิน"].sum()
            pie_data["จำนวนเงิน"] = pie_data["จำนวนเงิน"].abs()
            fig_pie = px.pie(
                pie_data,
                values="จำนวนเงิน",
                names="หมวดหมู่หลัก",
                hole=0.75,
                color="หมวดหมู่หลัก",
                color_discrete_map=cat_color_map,
            )
          else:
            pie_data = filtered_expense_df.groupby(
                ["หมวดหมู่หลัก", "หมวดหมู่ย่อย"], as_index=False
            )["จำนวนเงิน"].sum()
            pie_data["จำนวนเงิน"] = pie_data["จำนวนเงิน"].abs()
            pie_data["ชื่อแสดงผล"] = (
                pie_data["หมวดหมู่ย่อย"]
                + " ("
                + pie_data["หมวดหมู่หลัก"]
                + ")"
            )
            fig_pie = px.pie(
                pie_data,
                values="จำนวนเงิน",
                names="ชื่อแสดงผล",
                hole=0.75,
                color_discrete_sequence=SUB_CAT_PALETTE,
            )

          fig_pie.update_traces(
              textposition="outside",
              textinfo="percent+label",
              marker=dict(line=dict(width=0)),
              textfont=dict(family="Poppins", size=11),
          )
          fig_pie.update_layout(
              plot_bgcolor="rgba(0,0,0,0)",
              paper_bgcolor="rgba(0,0,0,0)",
              showlegend=False,
              margin=dict(t=30, b=30, l=30, r=30),
          )
          st.plotly_chart(fig_pie, use_container_width=True, theme="streamlit")
        else:
          st.info("กรุณาเลือกหมวดหมู่เพื่อแสดงกราฟ")

      with col_chart2:
        if not filtered_expense_df.empty:
          sub_data = filtered_expense_df.groupby(
              ["หมวดหมู่หลัก", "หมวดหมู่ย่อย"], as_index=False
          )["จำนวนเงิน"].sum()
          sub_data["จำนวนเงิน"] = sub_data["จำนวนเงิน"].abs()

          show_all_sub = st.checkbox(
              "แสดงหมวดหมู่ย่อยทั้งหมดในกราฟแท่ง (Show All)",
              value=(len(selected_main_filter) < len(all_main_cats)),
              key="show_all_sub_bar",
          )
          if not show_all_sub:
            sub_data = sub_data.sort_values(
                by="จำนวนเงิน", ascending=False
            ).head(10)
          else:
            sub_data = sub_data.sort_values(by="จำนวนเงิน", ascending=False)

          fig_bar_sub = px.bar(
              sub_data,
              x="จำนวนเงิน",
              y="หมวดหมู่ย่อย",
              color="หมวดหมู่หลัก",
              orientation="h",
              color_discrete_map=cat_color_map,
              hover_data={"หมวดหมู่หลัก": True, "จำนวนเงิน": ":,.2f"},
          )
          fig_bar_sub.update_traces(
              marker_line_width=0,
              opacity=0.9,
              texttemplate="฿%{x:,.0f}",
              textposition="outside",
              textfont=dict(family="Poppins", size=11),
          )
          fig_bar_sub.update_layout(
              plot_bgcolor="rgba(0,0,0,0)",
              paper_bgcolor="rgba(0,0,0,0)",
              xaxis=dict(
                  showgrid=False, title="", zeroline=False, showticklabels=False
              ),
              yaxis=dict(
                  showgrid=False,
                  title="",
                  autorange="reversed",
                  tickfont=dict(family="Poppins", size=12),
              ),
              showlegend=False,
              margin=dict(t=10, b=10, l=0, r=40),
          )
          st.plotly_chart(
              fig_bar_sub, use_container_width=True, theme="streamlit"
          )

      if not filtered_expense_df.empty:
        with st.expander(
            "📊 ตารางสรุปสถิติเจาะลึกแยกตามหมวดหมู่ย่อย (Sub-category"
            " Analytics)",
            expanded=True,
        ):
          total_filtered_exp = float(filtered_expense_df["จำนวนเงิน"].sum())
          sub_stat_df = (
              filtered_expense_df.groupby(
                  ["หมวดหมู่หลัก", "หมวดหมู่ย่อย"], as_index=False
              )["จำนวนเงิน"]
              .agg(
                  tx_count="count",
                  total_amt="sum",
                  avg_amt="mean",
              )
              .sort_values(by="total_amt", ascending=False)
          )

          sub_stat_df["สัดส่วน (%)"] = sub_stat_df["total_amt"].apply(
              lambda x: (
                  f"{(x / total_filtered_exp * 100):.1f}%"
                  if total_filtered_exp > 0
                  else "0.0%"
              )
          )
          sub_stat_df["จำนวนครั้ง"] = sub_stat_df["tx_count"]
          sub_stat_df["ยอดรวม"] = sub_stat_df["total_amt"].apply(
              lambda x: f"฿ {x:,.2f}"
          )
          sub_stat_df["เฉลี่ยต่อครั้ง"] = sub_stat_df["avg_amt"].apply(
              lambda x: f"฿ {x:,.2f}"
          )

          st.dataframe(
              sub_stat_df[[
                  "หมวดหมู่หลัก",
                  "หมวดหมู่ย่อย",
                  "จำนวนครั้ง",
                  "ยอดรวม",
                  "เฉลี่ยต่อครั้ง",
                  "สัดส่วน (%)",
              ]],
              use_container_width=True,
              hide_index=True,
          )

      # 🔥 🪐 Deep Dive Infographic
      st.markdown("---")
      st.markdown(
          "<p class='quick-add-text'>🪐 Deep Dive Infographic"
          " (เจาะลึกรายจ่ายถึงระดับบิล)</p>",
          unsafe_allow_html=True,
      )
      st.caption(
          "💡 แผนภาพโครงสร้างต้นไม้ (Treemap) แสดงสัดส่วนรายจ่ายตั้งแต่"
          " หมวดหมู่หลัก ➜ หมวดหมู่ย่อย ➜ รายละเอียดบิล (Note) ที่ซื้อไป"
      )

      tm_df = filtered_expense_df[filtered_expense_df["จำนวนเงิน"] > 0].copy()
      if not tm_df.empty:
        tm_df["รายละเอียด"] = tm_df["รายละเอียด"].replace(
            r"^\s*$", "ไม่ระบุ Note", regex=True
        )
        tm_grouped = tm_df.groupby(
            ["หมวดหมู่หลัก", "หมวดหมู่ย่อย", "รายละเอียด"], as_index=False
        )["จำนวนเงิน"].sum()

        fig_tree = px.treemap(
            tm_grouped,
            path=[
                px.Constant("💸 รวมรายจ่าย (ที่เลือก)"),
                "หมวดหมู่หลัก",
                "หมวดหมู่ย่อย",
                "รายละเอียด",
            ],
            values="จำนวนเงิน",
            color="หมวดหมู่หลัก",
            color_discrete_map=cat_color_map,
        )
        fig_tree.update_traces(
            textinfo="label+value+percent parent",
            texttemplate=(
                "<b>%{label}</b><br>฿%{value:,.0f}<br>(%{percentParent:.1%})"
            ),
            hovertemplate=(
                "<b>%{label}</b><br>ยอดรวม: ฿%{value:,.2f}<br>สัดส่วนในหมวดนี้:"
                " %{percentParent:.2%}<extra></extra>"
            ),
        )
        fig_tree.update_layout(
            margin=dict(t=30, l=0, r=0, b=0),
            plot_bgcolor="rgba(0,0,0,0)",
            paper_bgcolor="rgba(0,0,0,0)",
        )
        st.plotly_chart(fig_tree, use_container_width=True, theme="streamlit")

    else:
      st.info("ไม่มีข้อมูลรายจ่ายบันทึกไว้ในรอบเดือนนี้ครับ")

  # ==========================================
  # 🤝 Tab 3: ลูกหนี้ & หารบิล
  # ==========================================
  with tab3:
    st.markdown(
        "<p class='quick-add-text' style='font-size: 22px;'>🤝 ระบบหารค่าใช้จ่าย"
        " & คนติดเงิน (Receivables Tracker)</p>",
        unsafe_allow_html=True,
    )
    st.caption(
        "💡 สำหรับจดเวลาหารค่าข้าวหรือซื้อของเข้าบ้าน ระบบจะหักเงินออกจากกระเป๋าไว้ก่อน"
        " เมื่อได้รับคืนให้กดยืนยันรับคืน หรือถ้าเป็นส่วนกลางที่ไม่ต้องคืนสามารถกด 'ยกเลิกไม่ต้องจ่าย' ได้ทันที"
    )

    debt_data = fetch_receivables()
    df_debt = (
        pd.DataFrame(debt_data)
        if debt_data
        else pd.DataFrame(
            columns=[
                "ID",
                "ชื่อคนติดเงิน",
                "รายการ/รายละเอียด",
                "จำนวนเงิน",
                "กระเป๋าที่จ่าย",
                "วันที่สร้าง",
                "สถานะ",
                "วันที่คืน",
            ]
        )
    )

    DEBT_STATUS_PENDING = "⏳ รอคืนเงิน"
    DEBT_STATUS_PAID = "✅ คืนแล้ว"
    DEBT_STATUS_WAIVED = "🚫 ยกเลิก (ไม่ต้องคืน)"

    pending_df = (
        df_debt[df_debt["สถานะ"] == DEBT_STATUS_PENDING]
        if not df_debt.empty
        else pd.DataFrame()
    )
    paid_df = (
        df_debt[df_debt["สถานะ"] == DEBT_STATUS_PAID]
        if not df_debt.empty
        else pd.DataFrame()
    )
    waived_df = (
        df_debt[df_debt["สถานะ"] == DEBT_STATUS_WAIVED]
        if not df_debt.empty
        else pd.DataFrame()
    )

    total_pending = (
        pd.to_numeric(pending_df["จำนวนเงิน"], errors="coerce").sum()
        if not pending_df.empty
        else 0.0
    )
    total_paid = (
        pd.to_numeric(paid_df["จำนวนเงิน"], errors="coerce").sum()
        if not paid_df.empty
        else 0.0
    )
    total_waived = (
        pd.to_numeric(waived_df["จำนวนเงิน"], errors="coerce").sum()
        if not waived_df.empty
        else 0.0
    )

    m_d1, m_d2, m_d3 = st.columns(3)
    m_d1.markdown(
        "<div class='metric-card'><div class='metric-title'>⏳"
        " ยอดเงินที่คนอื่นยังติดอยู่ (รอคืน)</div><div class='metric-value'"
        f" style='color:#f9744b;'>฿{total_pending:,.2f}</div></div>",
        unsafe_allow_html=True,
    )
    m_d2.markdown(
        "<div class='metric-card'><div class='metric-title'>✅"
        " ได้รับคืนมาแล้วทั้งหมด</div><div class='metric-value'"
        f" style='color:#2a9d8f;'>฿{total_paid:,.2f}</div></div>",
        unsafe_allow_html=True,
    )
    m_d3.markdown(
        "<div class='metric-card'><div class='metric-title'>🚫"
        " ยกเลิก / ตัดจบ (ไม่ต้องคืน)</div><div class='metric-value'"
        f" style='color:#8e8e93;'>฿{total_waived:,.2f}</div></div>",
        unsafe_allow_html=True,
    )

    st.markdown("---")

    c_add_debt, c_manage_debt = st.columns([1.1, 1.1])
    with c_add_debt:
      with st.expander(
          "➕ เพิ่มรายการคนติดเงิน / หารค่าใช้จ่าย (Add Receivable)",
          expanded=True,
      ):
        with st.form("add_debt_form", clear_on_submit=True):
          d_who = st.text_input(
              "ชื่อคนติดเงิน (เช่น ฟ้า, เพื่อนร่วมบ้าน)",
              placeholder="ระบุชื่อ...",
          )
          d_desc = st.text_input(
              "รายการ (เช่น หารค่าข้าวเย็น, ซื้อของเข้าบ้าน)",
              placeholder="รายละเอียดบิล...",
          )
          d_amt = st.number_input(
              "จำนวนเงินที่เขาต้องจ่ายคืน (บาท)",
              min_value=1.0,
              step=10.0,
              format="%.2f",
              value=None,
              placeholder="0.00",
          )
          d_wallet = st.selectbox("ทดจ่ายออกจากกระเป๋าไหน?", wallet_list)

          if st.form_submit_button(
              "💾 บันทึกคนติดเงิน (ตัดเงินทดจ่าย)", use_container_width=True
          ):
            if not d_who.strip():
              st.error("กรุณาระบุชื่อคนติดเงินครับ")
            elif d_amt is None or d_amt <= 0:
              st.error("กรุณาระบุจำนวนเงินให้ถูกต้องครับ")
            else:
              if not df_debt.empty and "ID" in df_debt.columns:
                max_id_val = pd.to_numeric(
                    df_debt["ID"], errors="coerce"
                ).max()
                new_id = int(max_id_val) + 1 if pd.notnull(max_id_val) else 1
              else:
                new_id = 1

              now_str = datetime.datetime.now(TZ_TH).strftime(
                  "%Y-%m-%d %H:%M:%S"
              )

              debt_sheet.append_row([
                  new_id,
                  d_who.strip(),
                  d_desc.strip(),
                  float(d_amt),
                  d_wallet,
                  now_str,
                  DEBT_STATUS_PENDING,
                  "",
              ])
              sheet.append_row([
                  now_str,
                  "🤝 เงินทดจ่าย",
                  f"ลูกหนี้: {d_who.strip()}",
                  float(d_amt),
                  f"หารบิล: {d_desc.strip()}",
                  d_wallet,
                  "",
              ])

              fetch_receivables.clear()
              fetch_main_data.clear()
              st.toast("บันทึกรายการหารบิลและหักยอดทดจ่ายเรียบร้อย! ✨")
              st.rerun()

    with c_manage_debt:
      with st.expander(
          "⚡ จัดการรายการค้าง (รับคืนเงิน / ยกเลิกไม่ต้องจ่าย)", expanded=True
      ):
        if not pending_df.empty:
          pending_options = []
          for idx, r in pending_df.iterrows():
            pending_options.append({
                "label": (
                    f"#{r['ID']} - {r['ชื่อคนติดเงิน']}:"
                    f" {r['รายการ/รายละเอียด']} (฿{float(r['จำนวนเงิน']):,.2f})"
                ),
                "row_idx": int(idx) + 2,
                "amt": float(r["จำนวนเงิน"]),
                "name": str(r["ชื่อคนติดเงิน"]).strip(),
                "desc": str(r["รายการ/รายละเอียด"]).strip(),
                "wallet": str(r["กระเป๋าที่จ่าย"]).strip(),
                "created": str(r["วันที่สร้าง"]).strip(),
            })

          selected_debt_label = st.selectbox(
              "เลือกรายการที่ต้องการดำเนินการ:",
              [opt["label"] for opt in pending_options],
              key="manage_debt_select",
          )
          selected_item = next(
              (
                  opt
                  for opt in pending_options
                  if opt["label"] == selected_debt_label
              ),
              None,
          )

          debt_action_mode = st.radio(
              "เลือกรูปแบบการปิดยอด:",
              ["✅ ได้รับเงินคืนแล้ว", "🚫 ยกเลิกไม่ต้องจ่าย (ตัดจบ)"],
              horizontal=True,
              key="debt_action_mode_radio",
          )

          if debt_action_mode == "✅ ได้รับเงินคืนแล้ว":
            return_wallet = st.selectbox(
                "รับเงินคืนเข้ากระเป๋าไหน?",
                wallet_list,
                key="ret_wallet_select",
            )
            if st.button(
                "✅ ยืนยันว่าคืนเงินแล้ว (บวกกลับเข้า Net Balance)",
                use_container_width=True,
            ):
              if selected_item:
                now_str = datetime.datetime.now(TZ_TH).strftime(
                    "%Y-%m-%d %H:%M:%S"
                )
                debt_sheet.update_cell(
                    selected_item["row_idx"], 7, DEBT_STATUS_PAID
                )
                debt_sheet.update_cell(selected_item["row_idx"], 8, now_str)
                sheet.append_row([
                    now_str,
                    "🤝 รับคืนเงินทดจ่าย",
                    f"ลูกหนี้: {selected_item['name']}",
                    selected_item["amt"],
                    f"ได้รับคืนเงินทดจ่าย: {selected_item['desc']}",
                    return_wallet,
                    "",
                ])

                fetch_receivables.clear()
                fetch_main_data.clear()
                st.success(
                    "อัปเดตรับคืนเงินและเพิ่มยอดใน Net Balance เรียบร้อยครับ!"
                )
                st.rerun()
          else:
            st.caption(
                "💡 ยอดเงินถูกหักจากกระเป๋าไปแล้วตั้งแต่ตอนสร้างบิล"
                " การกดยกเลิกจะตัดออกจากรายการรอคืนโดย **ไม่หักเงินในกระเป๋าซ้ำ**"
            )
            convert_to_expense = st.checkbox(
                "📊 แปลงรายการนี้เป็น 'รายจ่ายจริง' ใน Dashboard ด้วย"
                " (เช่น ค่าส่วนกลางบ้าน)",
                value=True,
                key="waive_convert_exp",
            )

            waive_exp_cat = "ค่าส่วนกลางบ้าน"
            if convert_to_expense:
              exp_cat_choices = []
              if "💸 รายจ่าย" in SUB_CATEGORIES:
                for m_c, s_list in SUB_CATEGORIES["💸 รายจ่าย"].items():
                  exp_cat_choices.append(m_c)
                  for s_c in s_list:
                    if s_c and s_c != "ทั่วไป":
                      exp_cat_choices.append(f"{m_c}: {s_c}")
              exp_cat_choices = sorted(list(set(exp_cat_choices)))
              if "ค่าส่วนกลางบ้าน" not in exp_cat_choices:
                exp_cat_choices = ["ค่าส่วนกลางบ้าน"] + exp_cat_choices
              waive_exp_cat = st.selectbox(
                  "เลือกหมวดหมู่รายจ่ายสำหรับ Dashboard:",
                  exp_cat_choices,
                  key="waive_exp_cat_select",
              )

            if st.button(
                "🚫 ยืนยันยกเลิกไม่ต้องจ่าย (ตัดจบรายการนี้)",
                use_container_width=True,
            ):
              if selected_item:
                now_str = datetime.datetime.now(TZ_TH).strftime(
                    "%Y-%m-%d %H:%M:%S"
                )
                debt_sheet.update_cell(
                    selected_item["row_idx"], 7, DEBT_STATUS_WAIVED
                )
                debt_sheet.update_cell(
                    selected_item["row_idx"], 8, f"ยกเลิกเมื่อ {now_str}"
                )

                if convert_to_expense:
                  all_main_rows = sheet.get_all_values()
                  match_row_idx = find_matching_advance_row(
                      all_main_rows,
                      selected_item["created"],
                      selected_item["name"],
                      selected_item["amt"],
                  )
                  if match_row_idx:
                    sheet.update_cell(match_row_idx, 2, "รายจ่าย")
                    sheet.update_cell(match_row_idx, 3, waive_exp_cat)
                    sheet.update_cell(
                        match_row_idx,
                        5,
                        (
                            f"{selected_item['desc']} (ตัดจบไม่รับคืน:"
                            f" {selected_item['name']})"
                        ),
                    )
                    st.toast(
                        "ตัดจบและแปลงเป็นรายจ่ายใน Dashboard เรียบร้อย!"
                        " (ไม่หักเงินซ้ำ) ✨"
                    )
                  else:
                    st.warning(
                        "ปิดยอดลูกหนี้เรียบร้อยแล้ว แต่ไม่พบแถว 'เงินทดจ่าย'"
                        " เดิมในชีตหลัก จึงไม่ได้แปลงเป็นรายจ่าย (เพื่อป้องกันการหักเงินซ้ำ)"
                    )
                else:
                  st.toast("ยกเลิกรายการรอคืนเรียบร้อย! ✨")

                fetch_receivables.clear()
                fetch_main_data.clear()
                st.rerun()
        else:
          st.info("ไม่มีรายการคนติดเงินค้างอยู่ตอนนี้ครับ 🎉")

    st.markdown("---")
    st.markdown(
        "<p class='quick-add-text'>📋"
        " ตารางประวัติหารค่าใช้จ่ายและคนติดเงินทั้งหมด</p>",
        unsafe_allow_html=True,
    )
    st.caption(
        "💡 สามารถคลิกแก้ไขข้อมูล หรือ **เลือกแถวแล้วกดปุ่ม Delete บนคีย์บอร์ด**"
        " เพื่อลบรายการที่บันทึกผิดออกได้ทันทีครับ"
    )

    if not df_debt.empty:
      edited_debt = st.data_editor(
          df_debt,
          use_container_width=True,
          num_rows="dynamic",
          column_config={
              "สถานะ": st.column_config.SelectboxColumn(
                  "สถานะ",
                  options=[
                      DEBT_STATUS_PENDING,
                      DEBT_STATUS_PAID,
                      DEBT_STATUS_WAIVED,
                  ],
                  required=True,
              ),
              "กระเป๋าที่จ่าย": st.column_config.SelectboxColumn(
                  "กระเป๋าที่จ่าย",
                  options=wallet_list,
                  required=True,
              ),
              "จำนวนเงิน": st.column_config.NumberColumn(
                  "จำนวนเงิน (THB)", format="฿ %.2f"
              ),
          },
          key="editor_debt_v80",
      )
      if st.button(
          "💾 บันทึกการแก้ไข/ลบข้อมูลประวัติคนติดเงิน", use_container_width=True
      ):
        clean_debt = edited_debt.fillna("")
        debt_sheet.clear()
        debt_sheet.update(
            range_name="A1",
            values=[clean_debt.columns.values.tolist()]
            + clean_debt.values.tolist(),
        )
        fetch_receivables.clear()
        st.success("อัปเดตข้อมูลคนติดเงินเรียบร้อย! ✨")
        st.rerun()
    else:
      st.info("ยังไม่มีประวัติคนติดเงินในระบบครับ")

  # ==========================================
  # 🎯 Tab 4: Goals
  # ==========================================
  with tab4:
    st.markdown(
        "<p class='quick-add-text' style='font-size: 22px;'>🎯"
        " ระบบจัดสรรเป้าหมายออมเงิน (Dynamic Goals)</p>",
        unsafe_allow_html=True,
    )
    st.caption(
        "💡 สำหรับแบ่งกระเป๋าเงินออมออกเป็นหลายๆ เป้าหมาย เช่น ค่าสอบ GRE,"
        " กองทุนเที่ยว, กองทุนฉุกเฉิน"
    )

    total_allocated_sav = (
        pd.to_numeric(df_goals["สะสมแล้ว (บาท)"], errors="coerce").sum()
        if not df_goals.empty
        else 0.0
    )
    remaining_unallocated_sav = total_sav_now - total_allocated_sav

    g_m1, g_m2, g_m3 = st.columns(3)
    g_m1.markdown(
        "<div class='metric-card'><div class='metric-title'>💰"
        " คลังเงินออมจริง (Savings Total)</div><div class='metric-value'"
        f" style='color:#457b9d;'>฿{total_sav_now:,.2f}</div></div>",
        unsafe_allow_html=True,
    )
    g_m2.markdown(
        "<div class='metric-card'><div class='metric-title'>📦"
        " จัดสรรเข้าเป้าหมายแล้ว</div><div class='metric-value'"
        f" style='color:#2a9d8f;'>฿{total_allocated_sav:,.2f}</div></div>",
        unsafe_allow_html=True,
    )

    rem_color = "#f9744b" if remaining_unallocated_sav < 0 else "#8ab17d"
    g_m3.markdown(
        "<div class='metric-card'><div class='metric-title'>⚖️"
        " เงินออมที่ยังไม่จัดสรร</div><div class='metric-value'"
        f" style='color:{rem_color};'>฿{remaining_unallocated_sav:,.2f}</div></div>",
        unsafe_allow_html=True,
    )

    st.markdown("---")

    if not df_goals.empty:
      df_display_goals = df_goals.copy()
      priority_map = {
          "🚀 ด่วนที่สุด (Critical)": 1,
          "🔥 สูง (High)": 2,
          "⭐ ปานกลาง (Medium)": 3,
          "🟢 ต่ำ (Low)": 4,
          "🧊 เผื่อไว้ (Optional)": 5,
      }
      df_display_goals["pri_score"] = (
          df_display_goals["ความสำคัญ"].map(priority_map).fillna(3)
      )
      df_display_goals = df_display_goals.sort_values(
          by=["pri_score", "ชื่อเป้าหมาย"]
      )

      for idx, row in df_display_goals.iterrows():
        g_icon = str(row.get("ไอคอน", "")).strip()
        g_name = str(row.get("ชื่อเป้าหมาย", "")).strip()
        title_text = f"{g_icon} {g_name}".strip()
        g_target = (
            float(row.get("เป้าหมาย (บาท)", 1.0))
            if pd.notnull(row.get("เป้าหมาย (บาท)", 1.0))
            and float(row.get("เป้าหมาย (บาท)", 1.0)) > 0
            else 1.0
        )
        g_saved = (
            float(row.get("สะสมแล้ว (บาท)", 0.0))
            if pd.notnull(row.get("สะสมแล้ว (บาท)", 0.0))
            else 0.0
        )
        g_pri = str(row.get("ความสำคัญ", "⭐ ปานกลาง (Medium)")).strip()
        if not g_pri or g_pri == "nan":
          g_pri = "⭐ ปานกลาง (Medium)"

        pct = min(g_saved / g_target, 1.0)
        pct_display = (g_saved / g_target) * 100

        if "ด่วนที่สุด" in g_pri:
          pri_color = "#d62828"
        elif "สูง" in g_pri:
          pri_color = "#f9744b"
        elif "ปานกลาง" in g_pri:
          pri_color = "#e9c46a"
        elif "ต่ำ" in g_pri:
          pri_color = "#2a9d8f"
        else:
          pri_color = "#457b9d"

        st.markdown(
            f"**{title_text}** <span style='font-size:12px;"
            f" background-color:{pri_color}20; color:{pri_color}; padding:3px"
            f" 10px; border-radius:12px; margin-left:10px;"
            f" font-weight:600;'>{g_pri}</span><br><span"
            f" style='font-size:14px;'>`฿{g_saved:,.2f} / ฿{g_target:,.2f}"
            f" ({pct_display:.1f}%)`</span>",
            unsafe_allow_html=True,
        )
        st.progress(pct)
        st.markdown(
            "<div style='margin-bottom: 12px;'></div>", unsafe_allow_html=True
        )
    else:
      st.info("ยังไม่มีเป้าหมายการออม ลองเพิ่มเป้าหมายแรกด้านล่างได้เลยครับ! ✨")

    st.markdown("---")

    c_goal_add, c_goal_edit = st.columns([1, 1.5])
    with c_goal_add:
      with st.expander(
          "➕ เพิ่มเป้าหมายออมเงินใหม่ (Add New Goal)", expanded=True
      ):
        with st.form("add_goal_form", clear_on_submit=True):
          new_g_name = st.text_input(
              "ชื่อเป้าหมาย (เช่น ✈️ GRE Fund, 💻 ซื้อ iPad)",
              placeholder="พิมพ์ชื่อเป้าหมายพร้อมไอคอนได้เลย...",
          )
          new_g_target = st.number_input(
              "จำนวนเงินเป้าหมาย (บาท)",
              min_value=100.0,
              step=1000.0,
              format="%.2f",
              value=None,
              placeholder="0.00",
          )
          new_g_saved = st.number_input(
              "เงินออมเริ่มต้นในกระเป๋านี้ (บาท)",
              min_value=0.0,
              step=500.0,
              format="%.2f",
              value=0.0,
          )
          new_g_pri = st.selectbox(
              "ระดับความสำคัญ (Priority)", PRIORITY_LEVELS, index=2
          )

          if st.form_submit_button(
              "💾 เพิ่มเป้าหมายลงระบบ", use_container_width=True
          ):
            if (
                new_g_name.strip()
                and new_g_target is not None
                and new_g_target > 0
            ):
              goal_sheet.append_row([
                  "",
                  new_g_name.strip(),
                  float(new_g_target),
                  float(new_g_saved),
                  new_g_pri,
              ])
              fetch_goals.clear()
              st.success(f"เพิ่มเป้าหมาย '{new_g_name}' สำเร็จ! ✨")
              st.rerun()
            else:
              st.warning("กรุณาระบุชื่อเป้าหมายและจำนวนเงินให้ถูกต้องครับ")

    with c_goal_edit:
      st.markdown("### ✏️ ตารางแก้ไข / ลบเป้าหมายการออม")
      st.caption(
          "💡 สามารถคลิกเปลี่ยนชื่อ ปรับตัวเลข หรือ **'เลือกแถวแล้วกดปุ่ม Delete"
          " บนคีย์บอร์ด'** เพื่อลบเป้าหมายออกได้ทันทีครับ"
      )

      edited_goals = st.data_editor(
          df_goals,
          use_container_width=True,
          num_rows="dynamic",
          column_config={
              "ความสำคัญ": st.column_config.SelectboxColumn(
                  "ความสำคัญ", options=PRIORITY_LEVELS, required=True
              )
          },
          key="editor_goals_v79",
      )

      if st.button(
          "💾 บันทึกการเปลี่ยนแปลงเป้าหมาย (Save Goals)",
          use_container_width=True,
      ):
        clean_goals = edited_goals.fillna("")
        goal_sheet.clear()
        goal_sheet.update(
            range_name="A1",
            values=[clean_goals.columns.values.tolist()]
            + clean_goals.values.tolist(),
        )
        fetch_goals.clear()
        st.success("อัปเดตรายการเป้าหมายออมเงินเรียบร้อย! ✨")
        st.rerun()

  # ==========================================
  # ⚙️ Tab 5: Settings (Wallets, Categories, QuickAdds & Raw Data)
  # ==========================================
  with tab5:
    st.subheader("💳 Wallets Editor (จัดการกระเป๋าเงิน / ธนาคาร)")
    st.caption(
        "💡 สามารถกด **➕ เพิ่มแถวเพื่อเพิ่มธนาคารใหม่** (เช่น 💜 SCB, 💚"
        " KBank, 💵 เงินสด) หรือเลือกแถวแล้วกด Delete เพื่อลบออกได้เลยครับ"
    )

    c_w_edit, c_w_add = st.columns([1.5, 1])
    with c_w_edit:
      edited_wallets = st.data_editor(
          df_wallets,
          use_container_width=True,
          num_rows="dynamic",
          key="editor_wallets_v79",
      )
      if st.button(
          "💾 บันทึกรายชื่อกระเป๋าเงิน (Save Wallets)", use_container_width=True
      ):
        clean_w = edited_wallets.fillna("")
        wallet_sheet.clear()
        wallet_sheet.update(
            range_name="A1",
            values=[["ชื่อกระเป๋า"]] + clean_w.values.tolist(),
        )
        fetch_wallets.clear()
        st.success("อัปเดตรายชื่อธนาคารและกระเป๋าเงินเรียบร้อย! ✨")
        st.rerun()

    with c_w_add:
      with st.form("add_wallet_quick_form", clear_on_submit=True):
        st.markdown("**➕ เพิ่มธนาคารด่วน**")
        new_w_name = st.text_input(
            "ชื่อธนาคาร / กระเป๋าเงิน",
            placeholder="เช่น 💚 KBank กสิกร, 💵 เงินสด",
        )
        if st.form_submit_button("เพิ่มเข้าแอปทันที", use_container_width=True):
          if new_w_name.strip():
            wallet_sheet.append_row([new_w_name.strip()])
            fetch_wallets.clear()
            st.toast(f"เพิ่ม '{new_w_name}' เรียบร้อย! ✨")
            st.rerun()

    st.markdown("---")
    st.subheader("📁 Categories Editor")
    edited_cat = st.data_editor(
        cat_raw_df,
        use_container_width=True,
        num_rows="dynamic",
        key="editor_cat_v79",
    )
    if st.button("💾 Save Categories", use_container_width=True):
      clean_cat = edited_cat.fillna("")
      cat_sheet.clear()
      cat_sheet.update(
          range_name="A1",
          values=[clean_cat.columns.values.tolist()]
          + clean_cat.values.tolist(),
      )
      fetch_categories.clear()
      st.success("Categories updated! ✨")
      st.rerun()

    st.markdown("---")
    st.subheader("⚡ Quick Adds Editor")
    edited_qa = st.data_editor(
        qa_df, use_container_width=True, num_rows="dynamic", key="editor_qa_v79"
    )
    if st.button("💾 Save Quick Adds", use_container_width=True):
      clean_qa = edited_qa.fillna("")
      qa_sheet.clear()
      qa_sheet.update(
          range_name="A1",
          values=[clean_qa.columns.values.tolist()] + clean_qa.values.tolist(),
      )
      fetch_quick_adds.clear()
      st.success("Quick adds updated!")
      st.rerun()

    st.markdown("---")
    st.subheader("✏️ Raw Data Editor & Explorer (จัดการและค้นหาข้อมูลดิบ)")

    if not df.empty:
      with st.expander(
          "🔍 โหมดค้นหาและกรองดูข้อมูล (Smart Data Explorer - เช็คยอดธนาคารง่าย)",
          expanded=True,
      ):
        s_col1, s_col2, s_col3 = st.columns([1.5, 1, 1])
        with s_col1:
          search_txt = st.text_input(
              "🔎 ค้นหาคำในรายละเอียด / หมวดหมู่ / ชื่อร้าน:",
              placeholder="เช่น 7-11, ชาบู, ค่าไฟ...",
          )
        with s_col2:
          filter_type = st.selectbox(
              "📌 กรองประเภท:",
              ["ทั้งหมด"] + sorted(list(df["ประเภท"].unique())),
          )
        with s_col3:
          filter_wallet = st.selectbox(
              "💳 กรองกระเป๋า:", ["ทั้งหมด"] + wallet_list
          )

        explorer_view_mode = st.radio(
            "มุมมองการตรวจสอบ:",
            [
                "🧾 รวมตามบิล (เทียบยอดธนาคารทีละก้อน)",
                "📋 แยกรายการย่อย (ดูทุกแถว)",
            ],
            horizontal=True,
            key="explorer_view_mode_radio",
        )

        df_explored = df.copy()
        if search_txt.strip():
          df_explored = df_explored[
              df_explored["รายละเอียด"]
              .astype(str)
              .str.contains(search_txt, case=False, na=False)
              | df_explored["หมวดหมู่"]
              .astype(str)
              .str.contains(search_txt, case=False, na=False)
              | df_explored["ร้านค้าบิล"]
              .astype(str)
              .str.contains(search_txt, case=False, na=False)
          ]
        if filter_type != "ทั้งหมด":
          df_explored = df_explored[df_explored["ประเภท"] == filter_type]
        if filter_wallet != "ทั้งหมด":
          df_explored = df_explored[df_explored["กระเป๋า"] == filter_wallet]

        df_explored = df_explored.sort_values(by="วันที่", ascending=False)
        total_rows_exp = len(df_explored)
        total_sum_exp = df_explored["จำนวนเงิน"].sum()

        if "รวมตามบิล" in explorer_view_mode:
          grouped_exp = build_grouped_history(df_explored, max_entries=None)
          summary_rows = []
          for g_it in grouped_exp:
            if g_it["is_bill"]:
              item_desc = " + ".join(
                  [
                      f"{x['note'] if x['note'] else x['sub_cat']} ({x['net']:,.2f})"
                      for x in g_it["items"]
                  ]
              )
              shop_lbl = f"[{g_it['shop']}] " if g_it["shop"] else ""
              summary_rows.append({
                  "วันที่": g_it["date"],
                  "ประเภท": f"🧾 {g_it['type']} ({len(g_it['items'])} รายการ)",
                  "ยอดจ่ายจริง (เทียบธนาคาร)": g_it["net_total"],
                  "ส่วนลด": g_it["discount"],
                  "รายละเอียดรายการย่อยในบิล": f"{shop_lbl}{item_desc}",
                  "กระเป๋า": g_it["wallet"],
              })
            else:
              summary_rows.append({
                  "วันที่": g_it["date"],
                  "ประเภท": g_it["type"],
                  "ยอดจ่ายจริง (เทียบธนาคาร)": g_it["net_total"],
                  "ส่วนลด": 0.0,
                  "รายละเอียดรายการย่อยในบิล": (
                      f"{g_it['cat']} — {g_it['note']}"
                      if g_it["note"]
                      else g_it["cat"]
                  ),
                  "กระเป๋า": g_it["wallet"],
              })
          st.markdown(
              f"**💡 พบทั้งหมด `{len(summary_rows)}` บิล/รายการ (จาก"
              f" `{total_rows_exp}` แถวย่อย) | รวมเป็นเงิน"
              f" `฿{total_sum_exp:,.2f}`**"
          )
          if summary_rows:
            st.dataframe(
                pd.DataFrame(summary_rows),
                use_container_width=True,
                hide_index=True,
                column_config={
                    "ยอดจ่ายจริง (เทียบธนาคาร)": st.column_config.NumberColumn(
                        format="฿ %.2f"
                    ),
                    "ส่วนลด": st.column_config.NumberColumn(format="฿ %.2f"),
                },
            )
        else:
          st.markdown(
              f"**💡 พบข้อมูลทั้งหมด `{total_rows_exp}` รายการ | รวมเป็นเงิน"
              f" `฿{total_sum_exp:,.2f}`**"
          )
          st.dataframe(
              df_explored[[
                  "วันที่",
                  "ประเภท",
                  "หมวดหมู่",
                  "จำนวนเงิน",
                  "รายละเอียด",
                  "กระเป๋า",
                  "บิล_ID",
              ]],
              use_container_width=True,
              hide_index=True,
          )

      st.markdown("#### 🛠️ ตารางแก้ไขข้อมูลดิบ (Full Editor - บันทึกลงคลาวด์)")
      st.caption(
          "💡 รายการล่าสุดอยู่แถวบนสุดเสมอ | คอลัมน์ 'รหัสบิล' ใช้เชื่อมรายการย่อยในบิลเดียวกัน (ไม่ต้องแก้ไขหากไม่จำเป็น)"
      )

      clean_df_edit = df[[
          "วันที่",
          "ประเภท",
          "หมวดหมู่",
          "จำนวนเงิน",
          "รายละเอียด",
          "กระเป๋า",
          "รหัสบิล",
      ]].copy()
      clean_df_edit["วันที่"] = clean_df_edit["วันที่"].astype(str)
      clean_df_edit = clean_df_edit.sort_values(by="วันที่", ascending=False)

      type_options_all = [
          "รายรับ",
          "รายจ่าย",
          "เงินออม",
          "ถอนเงินออม",
          "กู้เงินออม",
          "คืนเงินกู้ออม",
          "เงินลงทุน",
          "🔄 โอนย้ายกระเป๋า",
          "🤝 เงินทดจ่าย",
          "🤝 รับคืนเงินทดจ่าย",
          "⚖️ ปรับยอดเพิ่ม",
          "⚖️ ปรับยอดลด",
      ]

      edited_df = st.data_editor(
          clean_df_edit,
          use_container_width=True,
          num_rows="dynamic",
          column_config={
              "จำนวนเงิน": st.column_config.NumberColumn(
                  "จำนวนเงิน (THB)", format="฿ %.2f", step=10.0
              ),
              "ประเภท": st.column_config.SelectboxColumn(
                  "ประเภท", options=type_options_all, required=True
              ),
              "กระเป๋า": st.column_config.SelectboxColumn(
                  "กระเป๋าเงิน", options=wallet_list, required=True
              ),
              "วันที่": st.column_config.TextColumn(
                  "วันที่และเวลา (YYYY-MM-DD HH:MM:SS)"
              ),
              "รหัสบิล": st.column_config.TextColumn("รหัสบิล (System Tag)"),
          },
          key="editor_finance_v81",
      )
      if st.button("💾 Save Data to Cloud", use_container_width=True):
        clean_save_df = edited_df.fillna("")
        clean_save_df["วันที่"] = clean_save_df["วันที่"].astype(str)
        sheet.clear()
        sheet.update(
            range_name="A1",
            values=[clean_save_df.columns.values.tolist()]
            + clean_save_df.values.tolist(),
        )
        fetch_main_data.clear()
        st.success("Data updated!")
        st.rerun()

  # ==========================================
  # 🏦 Tab 6: Multi-Loan Simulator (รองรับหลายสัญญา + ผูกยอด Goal อัตโนมัติ)
  # ==========================================
  with tab6:
    st.markdown(
        "<p class='quick-add-text' style='font-size: 22px;'>🏦"
        " เครื่องจำลองสินเชื่อระบบคลาวด์ถาวร (Multi-Loan & Goal Sync)</p>",
        unsafe_allow_html=True,
    )
    st.caption(
        "💡 รองรับการกู้หลายสัญญาพร้อมกัน เลือกหักยอดจาก Goal ที่ต้องการ"
        " (เช่น Emergency Fund เพื่อกันงบเที่ยวไว้) และทยอยคืนเงินต้นกลับเข้า Goal"
        " เดิมอัตโนมัติทุกครั้งที่จ่ายค่างวด"
    )

    active_loans_count = 0
    total_monthly_emi = 0.0
    total_rem_principal = 0.0

    if not df_loans.empty:
      for _, l_row in df_loans.iterrows():
        l_p = float(l_row["เงินต้น"])
        l_r = float(l_row["อัตราดอกเบี้ยปี"])
        l_m = int(l_row["ระยะเวลาเดือน"])
        l_paid = int(l_row["งวดที่จ่ายแล้ว"])
        l_emi, l_sched = calculate_emi_schedule(l_p, l_r, l_m)

        if l_paid < l_m:
          active_loans_count += 1
          total_monthly_emi += l_emi
          if l_paid == 0:
            total_rem_principal += l_p
          elif not l_sched.empty and l_paid <= len(l_sched):
            total_rem_principal += float(
                l_sched.iloc[l_paid - 1]["เงินต้นคงเหลือ"]
            )

    ov1, ov2, ov3, ov4 = st.columns(4)
    ov1.markdown(
        "<div class='metric-card'><div class='metric-title'>📄"
        " สัญญาที่กำลังผ่อน</div><div class='metric-value'"
        f" style='color:#457b9d;'>{active_loans_count} สัญญา</div></div>",
        unsafe_allow_html=True,
    )
    ov2.markdown(
        "<div class='metric-card'><div class='metric-title'>💸"
        " ยอดผ่อนรวมต่อเดือน</div><div class='metric-value'"
        f" style='color:#f9744b;'>฿{total_monthly_emi:,.2f}</div></div>",
        unsafe_allow_html=True,
    )
    ov3.markdown(
        "<div class='metric-card'><div class='metric-title'>⚖️"
        " เงินต้นคงเหลือรวม</div><div class='metric-value'"
        f" style='color:#e9c46a;'>฿{total_rem_principal:,.2f}</div></div>",
        unsafe_allow_html=True,
    )
    ov4.markdown(
        "<div class='metric-card'><div class='metric-title'>🏦"
        " คลังออมคงเหลือจริง</div><div class='metric-value'"
        f" style='color:#2a9d8f;'>฿{total_sav_now:,.2f}</div></div>",
        unsafe_allow_html=True,
    )

    with st.expander("➕ เปิดสัญญาเงินกู้ก้อนใหม่ (Add New Loan Contract)"):
      loan_goal_options = get_dynamic_goal_options(is_withdraw=True)
      with st.form("loan_add_new_form", clear_on_submit=True):
        lc1, lc2 = st.columns(2)
        with lc1:
          inp_title = st.text_input(
              "ชื่อสัญญาเงินกู้",
              placeholder="เช่น หมุนค่าใช้จ่ายเดือนนี้, ซื้ออุปกรณ์...",
          )
          inp_principal = st.number_input(
              "วงเงินกู้ที่ต้องการ (บาท)",
              min_value=100.0,
              value=None,
              placeholder="0.00",
              step=500.0,
          )
          inp_source_goal = st.selectbox(
              "🎯 แหล่งเงินออมที่จะยืม (หักจาก Goal นี้):",
              loan_goal_options,
          )
        with lc2:
          inp_rate = st.number_input(
              "อัตราดอกเบี้ยต่อปี (% — ใส่ 0 หากไม่คิดดอกเบี้ย)",
              min_value=0.0,
              value=0.0,
              step=0.5,
          )
          inp_months = st.number_input(
              "ระยะเวลาสัญญาผ่อน (เดือน)",
              min_value=1,
              value=6,
              step=1,
          )
          inp_target_wallet = st.selectbox(
              "💳 โอนเงินที่กู้เข้ากระเป๋าไหน?",
              wallet_list,
          )

        if st.form_submit_button(
            "💾 เปิดสัญญาเงินกู้ใหม่ & หักยอดจาก Goal ทันที",
            use_container_width=True,
        ):
          if inp_principal is None or inp_principal <= 0:
            st.error("กรุณาระบุวงเงินกู้ที่ต้องการครับ")
          else:
            raw_goal_name = inp_source_goal.split(" (")[0]
            avail_in_goal = get_goal_limit(
                inp_source_goal, df_goals, is_withdraw=True
            )

            if (
                raw_goal_name != "📦 คลังออมทั่วไป"
                and float(inp_principal) > avail_in_goal + 0.01
            ):
              st.error(
                  f"❌ ยอดเงินใน '{raw_goal_name}' มีอยู่"
                  f" ฿{avail_in_goal:,.2f} ไม่พอสำหรับกู้"
                  f" ฿{float(inp_principal):,.2f} กรุณาลดวงเงินหรือเลือก"
                  " '📦 คลังออมทั่วไป' ครับ"
              )
            elif float(inp_principal) > total_sav_now + 0.01:
              st.error(
                  f"❌ ยอดเงินสดในคลังออมรวมมีอยู่ ฿{total_sav_now:,.2f}"
                  " ไม่พอสำหรับเปิดสัญญานี้ครับ"
              )
            else:
              final_title = (
                  inp_title.strip()
                  if inp_title.strip()
                  else f"สัญญาเงินกู้ #{len(df_loans) + 1}"
              )
              now_str = datetime.datetime.now(TZ_TH).strftime(
                  "%Y-%m-%d %H:%M:%S"
              )

              loan_sheet.append_row([
                  float(inp_principal),
                  float(inp_rate),
                  int(inp_months),
                  0,
                  "",
                  final_title,
                  raw_goal_name,
                  inp_target_wallet,
                  "🟢 กำลังผ่อน",
              ])

              update_goal_saved_delta(raw_goal_name, -float(inp_principal))

              loan_cat = (
                  f"บริหารเงินออม: กู้เงินออม [{raw_goal_name}]"
                  if raw_goal_name != "📦 คลังออมทั่วไป"
                  else "บริหารเงินออม: กู้เงินออม"
              )
              sheet.append_row([
                  now_str,
                  "กู้เงินออม",
                  loan_cat,
                  float(inp_principal),
                  f"เปิดสัญญาเงินกู้: {final_title}",
                  inp_target_wallet,
                  "",
              ])

              fetch_loans.clear()
              fetch_main_data.clear()
              st.success(
                  f"🎉 เปิดสัญญา '{final_title}' วงเงิน"
                  f" ฿{float(inp_principal):,.2f} (หักจาก {raw_goal_name})"
                  " เรียบร้อยแล้ว!"
              )
              st.rerun()

    st.markdown("---")

    if df_loans.empty:
      st.info("ยังไม่มีสัญญาเงินกู้ในระบบ กดปุ่มด้านบนเพื่อเปิดสัญญาแรกได้เลยครับ")
    else:
      loan_select_labels = []
      for idx, r in df_loans.iterrows():
        l_paid_i = int(r["งวดที่จ่ายแล้ว"])
        l_m_i = int(r["ระยะเวลาเดือน"])
        badge_i = "✅" if l_paid_i >= l_m_i else "🟢"
        loan_select_labels.append(
            f"{badge_i} {r['ชื่อสัญญา']} | ฿{float(r['เงินต้น']):,.0f}"
            f" ({l_paid_i}/{l_m_i} งวด) • ยืมจาก: {r['แหล่งเงิน (Goal)']}"
        )

      default_loan_idx = 0
      for idx, r in df_loans.iterrows():
        if int(r["งวดที่จ่ายแล้ว"]) < int(r["ระยะเวลาเดือน"]):
          default_loan_idx = idx
          break

      chosen_loan_label = st.selectbox(
          "📑 เลือกสัญญาที่ต้องการดูรายละเอียด / ชำระค่างวด:",
          loan_select_labels,
          index=default_loan_idx,
          key="multi_loan_selector",
      )
      sel_idx = loan_select_labels.index(chosen_loan_label)
      sel_loan = df_loans.iloc[sel_idx]

      db_principal = float(sel_loan["เงินต้น"])
      db_rate = float(sel_loan["อัตราดอกเบี้ยปี"])
      db_months = int(sel_loan["ระยะเวลาเดือน"])
      current_month_paid = int(sel_loan["งวดที่จ่ายแล้ว"])
      db_last_paid_month = str(sel_loan["เดือนปีที่จ่ายล่าสุด"]).strip()
      loan_title = str(sel_loan["ชื่อสัญญา"]).strip()
      loan_source_goal = str(sel_loan["แหล่งเงิน (Goal)"]).strip()
      loan_recv_wallet = str(sel_loan["กระเป๋าที่รับเงิน"]).strip()
      loan_sheet_row = int(sel_loan["sheet_row"])

      emi_amount, df_schedule = calculate_emi_schedule(
          db_principal, db_rate, db_months
      )
      total_interest = (
          float(df_schedule["จ่ายดอกเบี้ย"].sum())
          if not df_schedule.empty
          else 0.0
      )
      total_payment = db_principal + total_interest
      rem_principal_this = (
          db_principal
          if current_month_paid == 0
          else (
              0.0
              if current_month_paid >= db_months
              else float(
                  df_schedule.iloc[current_month_paid - 1]["เงินต้นคงเหลือ"]
              )
          )
      )

      st.markdown(
          "<div style='background-color: rgba(69, 123, 157, 0.1);"
          " border-left: 4px solid #457b9d; padding: 10px 16px;"
          " border-radius: 8px; margin-bottom: 14px;'>"
          f"<b>📌 สัญญา:</b> {loan_title} &nbsp;|&nbsp; <b>🎯 แหล่งเงินที่ยืม:</b>"
          f" {loan_source_goal} &nbsp;|&nbsp; <b>ดอกเบี้ย:</b> {db_rate:.2f}%/ปี"
          "</div>",
          unsafe_allow_html=True,
      )

      m1, m2, m3, m4 = st.columns(4)
      m1.markdown(
          "<div class='metric-card'><div class='metric-title'>ยอดผ่อนต่อเดือน"
          f" (EMI)</div><div class='metric-value'"
          f" style='color:#f9744b;'>฿{emi_amount:,.2f}</div></div>",
          unsafe_allow_html=True,
      )
      m2.markdown(
          "<div class='metric-card'><div"
          " class='metric-title'>เงินต้นคงเหลือสัญญานี้</div><div"
          f" class='metric-value'>฿{rem_principal_this:,.2f}</div></div>",
          unsafe_allow_html=True,
      )
      m3.markdown(
          "<div class='metric-card'><div"
          " class='metric-title'>ดอกเบี้ยทั้งสัญญา</div><div class='metric-value'"
          f" style='color:#e9c46a;'>฿{total_interest:,.2f}</div></div>",
          unsafe_allow_html=True,
      )
      m4.markdown(
          "<div class='metric-card'><div"
          " class='metric-title'>รวมชำระตลอดสัญญา</div><div class='metric-value'"
          f" style='color:#f9744b;'>฿{total_payment:,.2f}</div></div>",
          unsafe_allow_html=True,
      )

      st.markdown(
          "<p class='quick-add-text'>🔄 ชำระค่างวดประจำเดือน</p>",
          unsafe_allow_html=True,
      )

      current_real_month = datetime.datetime.now(TZ_TH).strftime("%Y-%m")
      is_paid_this_month = db_last_paid_month == current_real_month

      next_paid_count = current_month_paid + 1
      next_principal = 0.0
      next_interest = 0.0
      if current_month_paid < db_months and not df_schedule.empty:
        next_row = df_schedule.iloc[current_month_paid]
        next_principal = float(next_row["ตัดเงินต้น"])
        next_interest = float(next_row["จ่ายดอกเบี้ย"])

      col_pay_opt1, col_pay_opt2 = st.columns([1.2, 1.8])
      with col_pay_opt1:
        default_pay_w_idx = (
            wallet_list.index(loan_recv_wallet)
            if loan_recv_wallet in wallet_list
            else 0
        )
        pay_wallet = st.selectbox(
            "💳 หักเงินชำระจากกระเป๋า:",
            wallet_list,
            index=default_pay_w_idx,
            key=f"loan_pay_wallet_{loan_sheet_row}",
        )
      with col_pay_opt2:
        add_interest_to_goal = st.checkbox(
            f"🎁 ทบดอกเบี้ย (฿{next_interest:,.2f}) เข้า '{loan_source_goal}'"
            " ด้วย (ถ้าไม่ติ๊ก จะคืนเฉพาะเงินต้น ส่วนดอกเบี้ยเข้าคลังออมทั่วไป)",
            value=False,
            key=f"loan_int_goal_{loan_sheet_row}",
        )
        allow_early_pay = st.checkbox(
            "🔓 ปลดล็อกจ่ายล่วงหน้า (โปะงวดถัดไปในเดือนเดียวกัน)",
            value=False,
            key=f"loan_early_{loan_sheet_row}",
        )

      col_pay, col_info_lock = st.columns([1.6, 3.4])

      with col_pay:
        if current_month_paid >= db_months:
          st.button(
              "🎉 ผ่อนชำระครบสัญญาแล้ว",
              disabled=True,
              use_container_width=True,
              key=f"btn_done_{loan_sheet_row}",
          )
        elif is_paid_this_month and not allow_early_pay:
          st.button(
              "🔒 ล็อก! จ่ายงวดของเดือนนี้แล้ว",
              disabled=True,
              use_container_width=True,
              key=f"btn_lock_{loan_sheet_row}",
          )
        else:
          if st.button(
              f"💸 จ่ายงวดที่ {next_paid_count}/{db_months}"
              f" (฿{emi_amount:,.2f})",
              use_container_width=True,
              key=f"btn_pay_{loan_sheet_row}",
          ):
            loan_sheet.update_cell(loan_sheet_row, 4, next_paid_count)
            loan_sheet.update_cell(loan_sheet_row, 5, current_real_month)
            if next_paid_count >= db_months:
              loan_sheet.update_cell(loan_sheet_row, 9, "✅ ปิดสัญญาแล้ว")

            goal_return_amt = (
                emi_amount if add_interest_to_goal else next_principal
            )
            update_goal_saved_delta(loan_source_goal, goal_return_amt)

            now_str = datetime.datetime.now(TZ_TH).strftime("%Y-%m-%d %H:%M:%S")
            repay_cat = (
                f"บริหารเงินออม: คืนเงินกู้ออม [{loan_source_goal}]"
                if loan_source_goal != "📦 คลังออมทั่วไป"
                else "บริหารเงินออม: คืนเงินกู้ออม"
            )
            sheet.append_row([
                now_str,
                "คืนเงินกู้ออม",
                repay_cat,
                round(emi_amount, 2),
                (
                    f"ชำระค่างวด [{loan_title}] งวดที่"
                    f" {next_paid_count}/{db_months} (ต้น"
                    f" ฿{next_principal:,.2f} + ดอก ฿{next_interest:,.2f})"
                ),
                pay_wallet,
                "",
            ])

            fetch_loans.clear()
            fetch_main_data.clear()
            st.toast(
                f"ชำระงวดที่ {next_paid_count} สำเร็จ! คืนเงิน"
                f" ฿{goal_return_amt:,.2f} กลับเข้า '{loan_source_goal}'"
                " เรียบร้อย ✨"
            )
            st.rerun()

      with col_info_lock:
        if current_month_paid >= db_months:
          st.success(
              f"สัญญา '{loan_title}' ผ่อนชำระครบและคืนเงินต้นเข้า"
              f" '{loan_source_goal}' ครบถ้วนแล้ว!"
          )
        elif is_paid_this_month and not allow_early_pay:
          st.info(
              f"งวดที่ {current_month_paid} ของสัญญานี้ถูกชำระไปแล้วเมื่อเดือน"
              f" {db_last_paid_month} (ติ๊ก 'ปลดล็อกจ่ายล่วงหน้า'"
              " ด้านบนหากต้องการโปะเพิ่ม)"
          )
        else:
          st.info(
              f"งวดถัดไป (#{next_paid_count}): ตัดเงินต้นคืนเข้า"
              f" '{loan_source_goal}' จำนวน **฿{next_principal:,.2f}** +"
              f" ดอกเบี้ย **฿{next_interest:,.2f}**"
          )

      progress_pct = current_month_paid / db_months if db_months > 0 else 0
      st.progress(min(progress_pct, 1.0))
      st.caption(
          f"ชำระไปแล้ว {current_month_paid} งวด จากทั้งหมด {db_months} งวด"
          f" ({progress_pct*100:.1f}%)"
      )

      st.markdown("---")
      st.markdown(
          f"<p class='quick-add-text'>📋 ตารางแจกแจงการผ่อนชำระ ({loan_title})</p>",
          unsafe_allow_html=True,
      )

      if not df_schedule.empty:
        df_display = df_schedule.copy()
        for col in [
            "ยอดชำระ (EMI)",
            "ตัดเงินต้น",
            "จ่ายดอกเบี้ย",
            "เงินต้นคงเหลือ",
        ]:
          df_display[col] = df_display[col].apply(lambda x: f"฿ {x:,.2f}")

        def highlight_paid(row):
          if row.name < current_month_paid:
            return [
                "background-color: rgba(42, 157, 143, 0.1); color: #2a9d8f;"
                " font-weight: bold"
            ] * len(row)
          return [""] * len(row)

        st.dataframe(
            df_display.style.apply(highlight_paid, axis=1),
            use_container_width=True,
            hide_index=True,
        )

      with st.expander("🛠️ จัดการสัญญาเงินกู้ทั้งหมด (แก้ไข / ลบสัญญา)"):
        st.caption(
            "💡 สามารถแก้ชื่อสัญญา เปลี่ยนแหล่งเงิน (Goal) ที่ผูกไว้"
            " หรือเลือกแถวแล้วกด Delete เพื่อลบสัญญาออกได้ครับ"
        )
        loan_edit_df = df_loans[LOAN_HEADERS].copy()
        goal_choices_clean = ["📦 คลังออมทั่วไป"] + (
            df_goals["ชื่อเป้าหมาย"].tolist() if not df_goals.empty else []
        )
        edited_loans = st.data_editor(
            loan_edit_df,
            use_container_width=True,
            num_rows="dynamic",
            column_config={
                "เงินต้น": st.column_config.NumberColumn(
                    "เงินต้น (บาท)", format="฿ %.2f"
                ),
                "อัตราดอกเบี้ยปี": st.column_config.NumberColumn(
                    "ดอกเบี้ย (%/ปี)", format="%.2f"
                ),
                "แหล่งเงิน (Goal)": st.column_config.SelectboxColumn(
                    "แหล่งเงิน (Goal)", options=goal_choices_clean
                ),
                "กระเป๋าที่รับเงิน": st.column_config.SelectboxColumn(
                    "กระเป๋าที่รับเงิน", options=wallet_list
                ),
                "สถานะ": st.column_config.SelectboxColumn(
                    "สถานะ", options=["🟢 กำลังผ่อน", "✅ ปิดสัญญาแล้ว"]
                ),
            },
            key="editor_loans_multi_v1",
        )
        if st.button(
            "💾 บันทึกการเปลี่ยนแปลงรายการสัญญาเงินกู้",
            use_container_width=True,
        ):
          clean_loans = edited_loans.fillna("")
          loan_sheet.clear()
          loan_sheet.update(
              range_name="A1",
              values=[LOAN_HEADERS] + clean_loans.values.tolist(),
          )
          fetch_loans.clear()
          st.success("อัปเดตรายการสัญญาเงินกู้เรียบร้อย! ✨")
          st.rerun()
