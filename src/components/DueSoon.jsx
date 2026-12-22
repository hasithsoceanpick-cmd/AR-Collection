import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { rpc } from '../lib/supabase';
import { lkr, fmtDay } from '../lib/format';

// Sales: invoices falling due soon on their own (and unassigned) customers, so they can remind the customer before
// it's overdue. The same invoices send a notification N days before and on the day (AR follow-up → Settings).
const daysTo = (d, today) => Math.round((new Date(`${d}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000);
const whenLabel = (n) => (n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`);

export default function DueSoon() {
  const [data, setData] = useState(null);
  useEffect(() => { rpc('cc_ar_due_soon').then(setData).catch(() => setData(null)); }, []);
  const list = data?.invoices ?? [];
  if (!list.length) return null;
  // by due date, then customer
  const days = [...new Set(list.map((x) => x.due_date))];
  const total = list.reduce((a, x) => a + Number(x.remaining), 0);
  const today = list.filter((x) => daysTo(x.due_date, data.today) <= 0);
  return (
    <details className="notice due-soon" open={today.length > 0}>
      <summary>
        <strong>{list.length} invoice{list.length === 1 ? '' : 's'} falling due in the next {data.window ?? 7} days</strong>, LKR {lkr(total)}
        {today.length > 0 && <span className="due-today"> · {today.length} due today</span>}
      </summary>
      <p className="muted small">Remind these customers before the invoices become overdue. You also get a notification {data.days} day{data.days === 1 ? '' : 's'} before and on the due date.</p>
      {days.map((d) => {
        const rows = list.filter((x) => x.due_date === d);
        const byCust = [...new Set(rows.map((x) => x.customer_no))];
        const n = daysTo(d, data.today);
        return (
          <div key={d} className="due-day">
            <h3>{whenLabel(n)} <span className="muted small">· {fmtDay(d)} · LKR {lkr(rows.reduce((a, x) => a + Number(x.remaining), 0))}</span></h3>
            <ul>{byCust.map((c) => {
              const inv = rows.filter((x) => x.customer_no === c);
              return (
                <li key={c}>
                  <Link to={`/customer/${encodeURIComponent(c)}#follow-up`}>{inv[0].name}</Link>
                  <span className="muted small"> {inv.map((x) => x.document_no).join(', ')}{inv[0].owner ? '' : ' · unassigned'}</span>
                  <span className="num">{lkr(inv.reduce((a, x) => a + Number(x.remaining), 0))}</span>
                </li>
              );
            })}</ul>
          </div>
        );
      })}
    </details>
  );
}
