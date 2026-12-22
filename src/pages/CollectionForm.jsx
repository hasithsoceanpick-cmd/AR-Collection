import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import { supabase, rpc, db } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { fetchAll } from '../lib/bcimport';
import { ref, lkr, fmtDateTime, personName } from '../lib/format';
import MapPicker from '../components/MapPicker';
import CustomerPicker from '../components/CustomerPicker';
import InvoicePicker from '../components/InvoicePicker';

const EMPTY = {
  customer: null, settlement_docs: [], settlement_instructions: '', expected_amount: '',
  contact_person: '', contact_phone: '', location_text: '', lat: null, lng: null, notes: '',
};

export default function CollectionForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const nav = useNavigate();
  const { role } = useAuth();
  const [params] = useSearchParams();
  const replaces = !editing && params.get('replaces') ? Number(params.get('replaces')) : null;
  // from a promise to pay on the follow-up: ?customer=&invoices=&amount=&promise=
  const fromPromise = !editing && !replaces && params.get('customer') ? {
    customer: params.get('customer'), invoices: (params.get('invoices') || '').split(',').filter(Boolean),
    amount: params.get('amount'), promise: Number(params.get('promise')) || null,
  } : null;
  const [prefilled, setPrefilled] = useState(false);
  const [f, setF] = useState(editing || replaces ? null : EMPTY);
  const [snapshot, setSnapshot] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [ledgerInfo, setLedgerInfo] = useState(null);
  const [invoiceTotal, setInvoiceTotal] = useState(null);
  const [amountTouched, setAmountTouched] = useState(editing);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // New collection: Sales can send a driver straight away (otherwise finance assigns one)
  const [drivers, setDrivers] = useState([]);
  const [send, setSend] = useState({ driver: '', date: new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10), instructions: '' });
  useEffect(() => {
    if (editing) return;
    db.from('profiles').select('id, full_name, email, role').or('role.eq.driver,extra_roles.cs.{driver}').eq('active', true)
      .order('full_name').then(({ data }) => setDrivers(data ?? []));
  }, [editing]);

  useEffect(() => {
    fetchAll(() => db.from('customers')
      .select('customer_no,name,address,city,phone,contact,location_text,lat,lng')
      .eq('in_latest_list', true).order('name'))
      .then(setCustomers).catch(() => setCustomers([]));
    db.from('imports').select('done_at, by:profiles(full_name,email)').eq('kind', 'ledger')
      .order('done_at', { ascending: false }).limit(1).maybeSingle()
      .then(({ data }) => setLedgerInfo(data ?? false));
  }, []);

  useEffect(() => {
    if (!editing) return;
    db.from('collections').select('*').eq('id', id).single().then(({ data, error }) => {
      if (error) { setError('Collection not found'); return; }
      setSnapshot(data.settlement ?? []);
      setF({
        customer: { customer_no: data.customer_no, name: data.customer_name },
        settlement_docs: (data.settlement ?? []).map((s) => s.document_no),
        settlement_instructions: data.settlement_instructions ?? '',
        expected_amount: String(data.expected_amount),
        contact_person: data.contact_person ?? '', contact_phone: data.contact_phone ?? '',
        location_text: data.location_text ?? '', lat: data.lat, lng: data.lng, notes: data.notes ?? '',
      });
    });
  }, [editing, id]);

  // Replacement for a returned cheque: copy the customer, invoices, amount and place.
  useEffect(() => {
    if (!replaces) return;
    Promise.all([
      db.from('collections').select('*').eq('id', replaces).single(),
      db.from('cheques').select('*').eq('collection_id', replaces),
    ]).then(([{ data, error }, q]) => {
      if (error || data.status !== 'returned') { setError('That collection is not a returned cheque.'); return; }
      const bounced = (q.data ?? []).find((x) => x.id === data.returned_cheque_id);
      setSnapshot(data.settlement ?? []);
      setF({
        customer: { customer_no: data.customer_no, name: data.customer_name },
        settlement_docs: (data.settlement ?? []).map((s) => s.document_no),
        settlement_instructions: data.settlement_instructions ?? '',
        expected_amount: String(bounced?.amount ?? data.collected_amount ?? data.expected_amount),
        contact_person: data.contact_person ?? '', contact_phone: data.contact_phone ?? '',
        location_text: data.location_text ?? '', lat: data.lat, lng: data.lng,
        notes: `Replacement for returned cheque ${bounced?.cheque_no ?? ''} (${ref(replaces)}).`,
      });
      setAmountTouched(true);
    });
  }, [replaces]);

  useEffect(() => {
    if (!fromPromise || prefilled || !customers.length) return;
    setPrefilled(true);
    const c = customers.find((x) => x.customer_no === fromPromise.customer);
    if (!c) { setError(`Customer ${fromPromise.customer} isn't in the customer list. Choose the customer.`); return; }
    pickCustomer(c);
    setF((s) => ({ ...s, settlement_docs: fromPromise.invoices, expected_amount: fromPromise.amount || s.expected_amount,
      notes: s.notes || 'Cheque pickup promised to finance on the follow-up.' }));
    if (fromPromise.amount) setAmountTouched(true);
  }, [customers]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  function pickCustomer(c) {
    setInvoiceTotal(null);
    setSnapshot([]);
    if (!editing) setAmountTouched(false);
    setF((s) => {
      if (!c) return { ...s, customer: null, settlement_docs: [] };
      const address = c.location_text || [c.address, c.city].filter(Boolean).join(', ');
      return {
        ...s, customer: { customer_no: c.customer_no, name: c.name }, settlement_docs: [],
        contact_person: c.contact || '', contact_phone: c.phone || '',
        location_text: address || '', lat: c.lat ?? null, lng: c.lng ?? null,
      };
    });
  }

  function pickInvoices(docs, total) {
    setInvoiceTotal(docs.length ? total : null);
    setF((s) => ({
      ...s, settlement_docs: docs,
      expected_amount: !amountTouched && docs.length ? total.toFixed(2) : s.expected_amount,
    }));
  }

  async function save(e) {
    e.preventDefault();
    if (!f.customer) { setError('Choose the customer.'); return; }
    setBusy(true); setError('');
    const payload = {
      customer_no: f.customer.customer_no, customer_name: f.customer.name,
      settlement_docs: f.settlement_docs, settlement_instructions: f.settlement_instructions,
      expected_amount: String(f.expected_amount).replace(/,/g, ''),
      contact_person: f.contact_person, contact_phone: f.contact_phone,
      location_text: f.location_text, lat: f.lat, lng: f.lng, notes: f.notes,
      replaces_id: replaces,
    };
    try {
      if (editing) {
        await rpc('cc_update_request', { p_id: Number(id), p: payload });
        nav(`/c/${id}`);
      } else {
        const newId = await rpc('cc_create', { p: payload });
        if (fromPromise?.promise) await rpc('cc_ar_promise_link', { p_id: fromPromise.promise, p_collection_id: newId }).catch(() => {});
        if (send.driver) {
          // the receipt is saved either way; if the driver can't be set, it stays with finance and the page says so
          try { await rpc('cc_assign', { p_id: newId, p_driver: send.driver, p_date: send.date, p_instructions: send.instructions }); }
          catch (err) { nav(`/c/${newId}`, { state: { notice: `Saved, but the driver couldn't be set: ${err.message}. Finance will assign one.` } }); return; }
        }
        nav(`/c/${newId}`);
      }
    } catch (err) { setError(err.message); setBusy(false); }
  }

  if (!f) return error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>;

  const amountNum = Number(String(f.expected_amount).replace(/,/g, '')) || 0;
  const differs = invoiceTotal != null && Math.abs(amountNum - invoiceTotal) >= 0.005;

  return (
    <section className="narrow">
      <div className="page-head"><h1>{editing ? `Edit ${ref(id)}` : replaces ? `Replacement for ${ref(replaces)}` : 'New collection'}</h1></div>
      {!editing && !replaces && <p className="lede">{fromPromise ? 'From a promise to pay: the customer and the promised invoices are filled in. Check them and add where to collect.' : 'The customer has a cheque ready. Record it here, and send a driver yourself or leave it for finance to assign one.'}</p>}

      {customers.length === 0 && (
        <div className="notice">
          No customer list has been uploaded yet, so you'll need to type the name.{' '}
          {(role === 'sales' || role === 'finance') && <Link to="/customers">Upload customer data</Link>}
        </div>
      )}

      <form onSubmit={save} className="stack">
        <div className="field">
          <span className="flabel">Customer</span>
          <CustomerPicker customers={customers} selected={f.customer} onSelect={pickCustomer} />
        </div>

        {f.customer?.customer_no && (
          <div className="field">
            <span className="flabel">Invoices being settled</span>
            {ledgerInfo && <span className="hint">Open invoices as uploaded {fmtDateTime(ledgerInfo.done_at)} by {personName(ledgerInfo.by)}.</span>}
            {ledgerInfo === false && <span className="hint">Open invoices haven't been uploaded yet. <Link to="/customers">Upload them</Link> or type instructions below.</span>}
            <InvoicePicker key={f.customer.customer_no} customerNo={f.customer.customer_no}
              selected={f.settlement_docs} onChange={pickInvoices} snapshot={snapshot}
              collectionId={editing ? Number(id) : replaces} />
          </div>
        )}

        {f.customer && (
          <>
            <label className="field">
              <span className="flabel">Settlement instructions{f.settlement_docs.length ? ' (optional)' : ''}</span>
              <textarea rows="2" value={f.settlement_instructions} onChange={set('settlement_instructions')}
                placeholder="E.g. settle the oldest invoices first, or advance against next order" />
            </label>

            <label className="field"><span className="flabel">Cheque amount (LKR)</span>
              <input required inputMode="decimal" value={f.expected_amount}
                onChange={(e) => { setAmountTouched(true); set('expected_amount')(e); }} placeholder="250000.00" />
              {differs && (
                <span className="hint">
                  Selected invoices total LKR {lkr(invoiceTotal)}.{' '}
                  <button type="button" className="link" onClick={() => { setAmountTouched(false); setF((s) => ({ ...s, expected_amount: invoiceTotal.toFixed(2) })); }}>
                    Use that amount
                  </button>
                </span>
              )}
            </label>

            <div className="grid2">
              <label className="field"><span className="flabel">Contact person</span>
                <input value={f.contact_person} onChange={set('contact_person')} />
              </label>
              <label className="field"><span className="flabel">Contact phone</span>
                <input type="tel" value={f.contact_phone} onChange={set('contact_phone')} />
              </label>
            </div>
            <label className="field"><span className="flabel">Address or directions</span>
              <input value={f.location_text} onChange={set('location_text')} placeholder="No. 12, Galle Road, Wellawatte, 2nd floor office" />
            </label>
            <div className="field">
              <span className="flabel">Pin on the map</span>
              <MapPicker lat={f.lat} lng={f.lng} onChange={(lat, lng) => setF((s) => ({ ...s, lat, lng }))} />
            </div>
            <label className="field"><span className="flabel">Notes for finance</span>
              <textarea rows="3" value={f.notes} onChange={set('notes')} />
            </label>

            {!editing && (
              <fieldset className="send-driver">
                <legend>Send a driver <span className="muted small">(optional)</span></legend>
                <p className="hint">Pick the driver and it goes straight to them to collect. Leave it empty and finance assigns a driver.</p>
                <div className="grid2">
                  <label className="field"><span className="flabel">Driver</span>
                    <select value={send.driver} onChange={(e) => setSend((x) => ({ ...x, driver: e.target.value }))}>
                      <option value="">Finance to assign</option>
                      {drivers.map((d) => <option key={d.id} value={d.id}>{d.full_name || d.email}{d.role !== 'driver' ? ' (also drives)' : ''}</option>)}
                    </select>
                  </label>
                  <label className="field"><span className="flabel">Collection date</span>
                    <input type="date" required={Boolean(send.driver)} disabled={!send.driver} value={send.date} onChange={(e) => setSend((x) => ({ ...x, date: e.target.value }))} />
                  </label>
                </div>
                <label className="field"><span className="flabel">Collection instructions for the driver</span>
                  <textarea rows="2" disabled={!send.driver} value={send.instructions} onChange={(e) => setSend((x) => ({ ...x, instructions: e.target.value }))}
                    placeholder="E.g. collect from the accounts office after 2 pm, ask for Mr. Perera; two cheques" />
                </label>
              </fieldset>
            )}
          </>
        )}

        {error && <p className="error">{error}</p>}
        <div className="row">
          <button className="btn primary" disabled={busy || !f.customer}>{editing ? 'Save changes' : send.driver ? 'Send to the driver' : 'Send to finance'}</button>
          <Link className="btn ghost" to={editing ? `/c/${id}` : '/'}>Cancel</Link>
        </div>
      </form>
    </section>
  );
}
