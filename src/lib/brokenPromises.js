// 084: My week's broken promises, one line per customer. Days late count from the customer's oldest broken
// promise; the invoices are the distinct invoices across those promises (as given when the promise was made).
const n = (x) => Number(x ?? 0);
export const owedOf = (r) => Math.max(0, n(r.amount) - n(r.paid));
export const invoicesOf = (r) => (Array.isArray(r.invoices) ? r.invoices : String(r.invoices ?? '').split(',')).map((s) => String(s).trim()).filter(Boolean);

export function groupBroken(broken) {
  const m = new Map();
  for (const r of broken ?? []) {
    const k = r.customer_no ?? '';
    const g = m.get(k) ?? { customer_no: r.customer_no, name: r.name ?? r.customer_no, promises: [], docs: new Set(), known: true,
      amount: 0, paid: 0, owed: 0, oldest: null, days_late: 0 };
    g.promises.push(r);
    if (r.invoices == null) g.known = false;
    invoicesOf(r).forEach((d) => g.docs.add(d));
    g.amount += n(r.amount); g.paid += n(r.paid); g.owed += owedOf(r);
    if (!g.oldest || String(r.promised_on) < String(g.oldest)) g.oldest = r.promised_on;
    g.days_late = Math.max(g.days_late, n(r.days_late));
    m.set(k, g);
  }
  return [...m.values()].map((g) => ({
    ...g,
    invoices: g.known ? g.docs.size : null,          // null: the database hasn't the 084 update yet
    promises: [...g.promises].sort((a, b) => String(a.promised_on).localeCompare(String(b.promised_on))),
  })).sort((a, b) => (b.owed - a.owed) || String(a.name).localeCompare(String(b.name)));
}
