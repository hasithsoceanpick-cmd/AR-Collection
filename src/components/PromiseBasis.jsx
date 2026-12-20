import { useState } from 'react';

// Promises are judged either by their own date (paid in full on or before the promised date, no grace days)
// or as of today (paid in full by now, however late). The choice is remembered on this device and shared by
// the dashboard and the Promises to pay page.
const KEY = 'cc.promise.basis';
export const BASIS = {
  date: { label: 'By the promised date', paid: 'Paid on or before the promised date', notPaid: 'Not paid by the promised date (or not due yet)', kept: 'kept on time' },
  today: { label: 'As of today', paid: 'Paid in full by today', notPaid: 'Not paid in full yet', kept: 'paid by today' },
};

export function usePromiseBasis() {
  const [basis, setB] = useState(() => { try { return localStorage.getItem(KEY) === 'today' ? 'today' : 'date'; } catch { return 'date'; } });
  const setBasis = (b) => { setB(b); try { localStorage.setItem(KEY, b); } catch { /* ignore */ } };
  return [basis, setBasis];
}

export function BasisSwitch({ basis, onChange }) {
  return (
    <div className="basis-switch" role="group" aria-label="Judge the promises">
      {Object.entries(BASIS).map(([k, v]) => (
        <button key={k} type="button" className={basis === k ? 'on' : ''} aria-pressed={basis === k} onClick={() => onChange(k)}>{v.label}</button>
      ))}
    </div>
  );
}
