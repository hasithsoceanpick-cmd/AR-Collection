// 085: My week's email to the team — the figures, the body (HTML + text), and an Outlook draft (.eml) with the
// My week Excel attached. Opening the .eml in Outlook gives a new email ready to address and send.
import { owedOf } from './brokenPromises';

const n = (x) => Number(x ?? 0);
const dmy = (iso) => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };

// 8.69 Million LKR · 383K LKR
export function amt(x) {
  const v = n(x); const a = Math.abs(v);
  if (a >= 999500) return `${(v / 1e6).toFixed(2).replace(/\.?0+$/, '')} Million LKR`;
  if (a >= 1000) return `${Math.round(v / 1000)}K LKR`;
  return `${Math.round(v)} LKR`;
}

export function emailFigures(w, e) {
  const sum = (l, f) => (l ?? []).reduce((a, r) => a + n(f(r)), 0);
  const avg = n(e?.avg_month_sale);
  const pct = (x) => (avg > 0 ? Math.round((100 * x) / avg) : null);
  const overdue = n(w.overdue?.amount); const owed = n(e?.owed);
  return {
    overdue, overduePct: pct(overdue), owed, owedPct: pct(owed), avg, unid: n(e?.unidentified),
    due: sum(w.due_week, (r) => r.amount), prom: sum(w.promises_week, (r) => r.amount), broken: sum(w.broken, owedOf),
  };
}

const RED = 'color:#C00000;font-weight:bold'; const BLUE = 'color:#0070C0'; const GREEN = 'color:#70AD47';
export function emailBody(w, e, { thisWeek = true } = {}) {
  const f = emailFigures(w, e);
  const of = (p) => (p != null ? ` (${p}% of the average monthly sale)` : '');
  const lines = [
    ['Total overdue', `${amt(f.overdue)}${of(f.overduePct)}`, RED],
    ['Total owed by Customers', `${amt(f.owed)}${of(f.owedPct)}`, RED],
    ['Unidentified Deposits in total', amt(f.unid), BLUE],
    ['Falling Due this week', amt(f.due), GREEN],
    ['Promises Due this week', amt(f.prom), GREEN],
    ['Broken Promises', amt(f.broken), RED],
  ];
  const when = thisWeek ? 'the current week' : `the week of ${dmy(w.week_start)}`;
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt;color:#000">
<p>Dear Team,</p>
<p>Kindly see the below stats for ${esc(when)}.</p>
<p>${lines.map(([l, v, s]) => `${esc(l)} - <span style="${s}">${esc(v)}</span>`).join('<br>\n')}</p>
<p>Kindly see the attached report for your reference.</p>
</div>`;
  const text = ['Dear Team,', '', `Kindly see the below stats for ${when}.`, '', ...lines.map(([l, v]) => `${l} - ${v}`), '',
    'Kindly see the attached report for your reference.'].join('\r\n');
  return { html, text, subject: `AR weekly stats – week of ${dmy(w.week_start)}`, figures: f };
}

// base64 of UTF-8 text or of bytes, in 76-character lines
const b64 = (bytes) => {
  let s = ''; const ch = 0x8000;
  for (let i = 0; i < bytes.length; i += ch) s += String.fromCharCode(...bytes.subarray(i, i + ch));
  return btoa(s).replace(/(.{76})/g, '$1\r\n');
};
const b64text = (t) => b64(new TextEncoder().encode(t));
const word = (t) => `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(t)))}?=`;

export async function emlFile({ subject, html, text, attachment }) {
  const mix = `mix_${Math.random().toString(36).slice(2)}`; const alt = `alt_${Math.random().toString(36).slice(2)}`;
  const parts = [
    'X-Unsent: 1', 'To: ', `Subject: ${word(subject)}`, 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${mix}"`, '',
    `--${mix}`, `Content-Type: multipart/alternative; boundary="${alt}"`, '',
    `--${alt}`, 'Content-Type: text/plain; charset="utf-8"', 'Content-Transfer-Encoding: base64', '', b64text(text),
    `--${alt}`, 'Content-Type: text/html; charset="utf-8"', 'Content-Transfer-Encoding: base64', '', b64text(`<html><body>${html}</body></html>`),
    `--${alt}--`,
  ];
  if (attachment) {
    const bytes = new Uint8Array(await attachment.blob.arrayBuffer());
    parts.push(`--${mix}`, `Content-Type: ${attachment.type}; name="${attachment.name}"`, `Content-Disposition: attachment; filename="${attachment.name}"`,
      'Content-Transfer-Encoding: base64', '', b64(bytes));
  }
  parts.push(`--${mix}--`, '');
  return new Blob([parts.join('\r\n')], { type: 'message/rfc822' });
}

export function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export async function copyEmail({ html, text }) {
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
  } else {
    await navigator.clipboard.writeText(text);
  }
}
