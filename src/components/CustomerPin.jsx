import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { rpc } from '../lib/supabase';
import { fmtDateTime } from '../lib/format';

const MapView = lazy(() => import('./MapView'));
const MapPicker = lazy(() => import('./MapPicker'));
const directions = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
const same = (a, b) => a && b && Math.abs(Number(a.lat) - Number(b.lat)) < 0.00002 && Math.abs(Number(a.lng) - Number(b.lng)) < 0.00002;

// The customer's one map pin: where they are, who set it, Directions; finance, Sales and drivers drop or move it.
// from: a collection's own pin, offered as the customer's pin ({ lat, lng, id, ref }).
export default function CustomerPin({ customerNo, from = null, title = 'Location', onSaved = null }) {
  const [p, setP] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [pos, setPos] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => rpc('cc_customer_pin', { p_customer_no: customerNo }).then((d) => { setP(d); setError(''); })
    .catch((e) => { setP(false); setError(e.message); }), [customerNo]);
  useEffect(() => { if (customerNo) load(); }, [customerNo, load]);
  if (!customerNo || p === false || p === null) return null;
  const has = p.lat != null && p.lng != null;

  async function save(lat, lng, collectionId = null) {
    setBusy(true); setError('');
    try { setP(await rpc('cc_customer_pin_set', { p_customer_no: customerNo, p_lat: lat, p_lng: lng, p_collection_id: collectionId, p_note: null })); setEditing(false); onSaved?.(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function clear() {
    if (!window.confirm(`Remove ${p.name}'s pin?`)) return;
    setBusy(true); setError('');
    try { setP(await rpc('cc_customer_pin_clear', { p_customer_no: customerNo, p_note: null })); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const how = p.source === 'collection' ? `from ${p.collection ?? 'a collection'}` : 'on the customer page';
  const offer = from && from.lat != null && p.can_set && !same(p, from) && !editing;

  return (
    <div className="facts cust-pin" id="location">
      <div className="cust-pin-head">
        <h2>{title}</h2>
        {p.can_set && !editing && <button type="button" className="btn small" onClick={() => { setPos(has ? { lat: Number(p.lat), lng: Number(p.lng) } : null); setEditing(true); }}>
          {has ? 'Move the pin' : 'Drop a pin'}</button>}
      </div>
      {p.address && <p className="small">{p.address}</p>}
      {editing ? (
        <div className="cust-pin-edit">
          <p className="hint small">Search the place, paste a Google Maps location, use your location, or tap the map. This is the one pin for {p.name}: collections start from it.</p>
          <Suspense fallback={<p className="muted">Loading the map…</p>}>
            <MapPicker lat={pos?.lat ?? null} lng={pos?.lng ?? null} onChange={(lat, lng) => setPos({ lat, lng })} />
          </Suspense>
          <div className="btn-row">
            <button type="button" className="btn primary" disabled={busy || !pos} onClick={() => save(pos.lat, pos.lng)}>{busy ? 'Saving…' : 'Save the pin'}</button>
            <button type="button" className="btn" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      ) : has ? (
        <>
          <Suspense fallback={<p className="muted">Loading the map…</p>}><MapView lat={Number(p.lat)} lng={Number(p.lng)} /></Suspense>
          <div className="btn-row cust-pin-act">
            <a className="btn" href={directions(p.lat, p.lng)} target="_blank" rel="noreferrer">Directions in Google Maps</a>
            {p.can_clear && <button type="button" className="link small" onClick={clear} disabled={busy}>Remove the pin</button>}
          </div>
          <p className="muted small">Pinned {how}{p.set_by ? ` by ${p.set_by}` : ''}{p.set_at ? `, ${fmtDateTime(p.set_at)}` : ''}.</p>
        </>
      ) : <p className="muted">No pin yet{p.can_set ? ': drop one so drivers can find the customer.' : '.'}</p>}
      {offer && (
        <p className="cust-pin-offer small">{has ? 'This collection was pinned somewhere else.' : 'This collection has a pin.'}{' '}
          <button type="button" className="link" disabled={busy} onClick={() => save(from.lat, from.lng, from.id)}>
            {has ? `Move the customer's pin here` : `Use it as the customer's pin`}</button></p>
      )}
      {error && <p className="error small">{error}</p>}
    </div>
  );
}
