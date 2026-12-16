/**
 * AI Finance Assistant Component (`js/components/aiAssistant.js`)
 * Privacy-first: builds ONLY aggregated cycle totals, category sums, budget status,
 * and spending ratios — never sends names, account numbers, or raw personal identifiers.
 */

import { sheetsClient } from '../api/sheetsClient.js';
import { escapeHtml, round2 } from '../services/formatters.js';

export const AI_QUICK_PROMPTS = [
  {
    label: '🩺 สรุปสุขภาพการเงินรอบนี้',
    prompt:
      'ช่วยสรุปสุขภาพการเงินของรอบนี้ให้หน่อย แบ่งเป็น 3 หัวข้อสั้นๆ: (1) สิ่งที่ทำได้ดี (2) จุดที่เงินรั่วไหลหรือควรระวัง (3) คำแนะนำที่ทำได้จริงในสัปดาห์หน้า',
  },
  {
    label: '🔍 หมวดไหนใช้เงินเยอะสุด?',
    prompt: 'วิเคราะห์ให้หน่อยว่าหมวดไหนและพฤติกรรมอะไรทำให้เงินออกมากที่สุดในรอบนี้ พร้อมวิธีลดที่ทำได้ทันที',
  },
  {
    label: '🎯 อยากออมเพิ่มเดือนละ ฿2,000',
    prompt: 'ถ้าอยากเก็บเงินออมเพิ่มอีก 2,000 บาทต่อเดือน จากตัวเลขจริงตอนนี้ควรตัดหรือลดหมวดไหนก่อนดี?',
  },
  {
    label: '⚖️ เทียบกับรอบก่อนเป็นยังไง?',
    prompt: 'ช่วยเปรียบเทียบการใช้จ่ายรอบนี้กับรอบก่อนหน้า ว่าดีขึ้นหรือแย่ลงตรงไหน และหมวดไหนที่ต้องระวังเป็นพิเศษ',
  },
];

/**
 * Build an anonymized, compact financial summary payload for Gemini.
 */
export function buildAnonymizedFinanceContext({
  selectedCycle,
  metrics,
  insights,
  dowPattern,
  budgetCards,
  categoryDelta,
}) {
  const totalExp = Number(metrics?.expenses) || 0;
  const catMap = new Map();
  for (const tx of metrics?.expenseRows || []) {
    catMap.set(tx.mainCat, round2((catMap.get(tx.mainCat) || 0) + (Number(tx.amount) || 0)));
  }
  const topCategories = [...catMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([category, total]) => ({
      category,
      total,
      sharePct: totalExp > 0 ? round2((total / totalExp) * 100) : 0,
    }));

  return {
    cycleName: selectedCycle?.name || 'All Time',
    spanDays: insights?.spanDays || 1,
    income: round2(metrics?.income || 0),
    expenses: totalExp,
    savingsFlow: round2(metrics?.savingsFlow || 0),
    investments: round2(metrics?.investments || 0),
    savingsRatePct: insights?.savingsRate || 0,
    investmentRatePct: insights?.investmentRate || 0,
    wealthRatePct: insights?.wealthRate || 0,
    dailyBurnRate: insights?.dailyBurnRate || 0,
    projectedMonthlySpend: insights?.projectedMonthlySpend || 0,
    noSpendDays: insights?.noSpendDays || 0,
    weekdayAvgSpend: dowPattern?.weekdayAvg || 0,
    weekendAvgSpend: dowPattern?.weekendAvg || 0,
    peakDayOfWeek: dowPattern?.peakDay?.label || '-',
    topCategories,
    topHabits: (insights?.topHabits || []).slice(0, 5).map((h) => ({
      label: h.label,
      category: h.category,
      count: h.count,
      total: h.total,
      avg: h.avg,
    })),
    topExpenses: (insights?.topExpenses || []).slice(0, 5).map((e) => ({
      category: e.category,
      note: e.note,
      amount: e.amount,
    })),
    budgets: (budgetCards || []).map((b) => ({
      category: b.targetCategory,
      budget: b.budgetAmount,
      spent: b.spent,
      remaining: b.remaining,
      pct: b.pct,
      status: b.status,
    })),
    vsPrevCycle: categoryDelta?.hasPrevCycle
      ? {
          prevCycleName: categoryDelta.prevCycleName,
          prevTotalExpenses: categoryDelta.prevTotal,
          currentTotalExpenses: categoryDelta.currentTotal,
          delta: categoryDelta.totalDelta,
          deltaPct: categoryDelta.totalDeltaPct,
          biggestChanges: categoryDelta.categories.slice(0, 5).map((c) => ({
            category: c.mainCat,
            prev: c.previous,
            current: c.current,
            delta: c.delta,
          })),
        }
      : null,
  };
}

/**
 * Lightweight safe Markdown-to-HTML renderer for AI responses.
 */
function formatAiText(raw) {
  const safe = escapeHtml(raw || '');
  return safe
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\n/g, '<br/>');
}

export function renderAiAssistantPanel(
  container,
  { aiState, summaryContext, onStateChange, onClose }
) {
  if (!container) return;

  const messages = aiState.messages || [];

  container.innerHTML = `
    <section class="advisor-panel" aria-label="AI Finance Assistant">
      <div class="row-between" style="flex-wrap:wrap; gap:8px;">
        <div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <h2 class="card-title" style="font-size:15.5px;">🤖 AI ผู้ช่วยวิเคราะห์การเงิน (Gemini)</h2>
            <span class="badge badge-savings">${escapeHtml(summaryContext.cycleName)}</span>
          </div>
          <p class="form-hint" style="margin-top:2px;">🔒 ส่งเฉพาะตัวเลขสรุปและชื่อหมวดหมู่ผ่าน Apps Script ของคุณเอง (ไม่ส่งเลขบัญชีหรือชื่อจริง)</p>
        </div>
        <div style="display:flex; gap:6px; align-items:center;">
          ${
            messages.length > 0
              ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-ai-clear">ล้างแชต</button>`
              : ''
          }
          <button type="button" class="btn btn-ghost btn-sm" id="btn-ai-close">ปิด ✕</button>
        </div>
      </div>

      <div class="chip-list" id="ai-quick-chips">
        ${AI_QUICK_PROMPTS.map(
          (qp, idx) =>
            `<button type="button" class="chip" data-ai-q="${idx}" ${aiState.loading ? 'disabled' : ''}>${escapeHtml(qp.label)}</button>`
        ).join('')}
      </div>

      ${
        messages.length > 0
          ? `
        <div style="display:flex; flex-direction:column; gap:10px; max-height:360px; overflow-y:auto; padding:4px 2px;">
          ${messages
            .map((m) =>
              m.role === 'user'
                ? `<div style="align-self:flex-end; max-width:85%; background:var(--accent-primary); color:#fff; padding:8px 12px; border-radius:12px 12px 2px 12px; font-size:13px;">${escapeHtml(m.text)}</div>`
                : `<div style="align-self:flex-start; max-width:95%; background:var(--bg-surface); border:1px solid var(--border-subtle); padding:10px 14px; border-radius:12px 12px 12px 2px; font-size:13.2px; line-height:1.55;">${formatAiText(m.text)}${m.model ? `<div class="form-hint" style="margin-top:6px; font-size:11px;">✨ ${escapeHtml(m.model)}</div>` : ''}</div>`
            )
            .join('')}
          ${
            aiState.loading
              ? `<div style="align-self:flex-start; background:var(--bg-surface); border:1px solid var(--border-subtle); padding:9px 14px; border-radius:12px; font-size:13px; color:var(--text-muted);">⏳ กำลังวิเคราะห์ตัวเลขรอบ ${escapeHtml(summaryContext.cycleName)}...</div>`
              : ''
          }
        </div>
      `
          : aiState.loading
          ? `<div style="background:var(--bg-surface); border:1px solid var(--border-subtle); padding:10px 14px; border-radius:12px; font-size:13px; color:var(--text-muted);">⏳ กำลังวิเคราะห์ตัวเลขรอบ ${escapeHtml(summaryContext.cycleName)}...</div>`
          : ''
      }

      ${
        aiState.error
          ? `<div class="callout callout-danger" style="font-size:12.5px;">⚠️ ${escapeHtml(aiState.error)}</div>`
          : ''
      }

      <form id="ai-chat-form" style="display:flex; gap:8px;">
        <input
          id="ai-chat-input"
          type="text"
          class="input"
          placeholder="ถามอะไรก็ได้เกี่ยวกับการเงินรอบนี้ เช่น เดือนนี้กาแฟหมดไปเท่าไหร่?"
          value="${escapeHtml(aiState.draft || '')}"
          ${aiState.loading ? 'disabled' : ''}
        />
        <button type="submit" class="btn btn-primary" ${aiState.loading ? 'disabled' : ''}>
          ${aiState.loading ? '...' : 'ส่ง'}
        </button>
      </form>
    </section>
  `;

  async function sendQuestion(questionText, displayLabel = null) {
    const q = String(questionText || '').trim();
    if (!q || aiState.loading) return;
    aiState.error = null;
    aiState.draft = '';
    aiState.loading = true;
    aiState.messages = [...(aiState.messages || []), { role: 'user', text: displayLabel || q }];
    onStateChange();

    try {
      const res = await sheetsClient.askAI({ prompt: q, summaryContext });
      aiState.messages = [
        ...aiState.messages,
        { role: 'ai', text: res.answer || 'ไม่มีคำตอบจาก AI', model: res.model || '' },
      ];
    } catch (err) {
      aiState.error = err.message || 'เรียกใช้งาน AI ไม่สำเร็จ';
    } finally {
      aiState.loading = false;
      onStateChange();
    }
  }

  container.querySelector('#btn-ai-close')?.addEventListener('click', () => onClose?.());
  container.querySelector('#btn-ai-clear')?.addEventListener('click', () => {
    aiState.messages = [];
    aiState.error = null;
    onStateChange();
  });

  container.querySelector('#ai-quick-chips')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ai-q]');
    if (!btn) return;
    const qp = AI_QUICK_PROMPTS[Number(btn.dataset.aiQ)];
    if (qp) sendQuestion(qp.prompt, qp.label);
  });

  container.querySelector('#ai-chat-input')?.addEventListener('input', (e) => {
    aiState.draft = e.target.value;
  });

  container.querySelector('#ai-chat-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = container.querySelector('#ai-chat-input');
    sendQuestion(inp?.value || aiState.draft);
  });
}
