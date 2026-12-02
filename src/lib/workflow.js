import { fmtDay } from './format';
// Mirrors the status flow enforced in the database.
export const STATUS = {
  submitted: { label: 'With finance', tone: 'amber' },
  assigned:  { label: 'To collect',   tone: 'blue' },
  collected: { label: 'With driver',  tone: 'violet' },
  received:  { label: 'To deposit',   tone: 'blue' },
  deposited: { label: 'In bank?',     tone: 'teal' },
  review:    { label: 'To review',    tone: 'amber' },
  relink:    { label: 'Needs relink', tone: 'red' },
  parked:    { label: 'Parked',       tone: 'grey' },
  rejected:  { label: 'Sent back',    tone: 'red' },
  not_ready: { label: 'Cheque not ready', tone: 'amber' },
  closed:    { label: 'Closed',       tone: 'green' },
  returned:  { label: 'Returned',     tone: 'red' },
  cancelled: { label: 'Cancelled',    tone: 'grey' },
};

export const CHEQUE_STEPS = [
  { status: 'submitted', label: 'Recorded' },
  { status: 'assigned',  label: 'Driver assigned' },
  { status: 'collected', label: 'Collected' },
  { status: 'received',  label: 'Finance received' },
  { status: 'deposited', label: 'Deposited' },
  { status: 'closed',    label: 'In bank, closed' },
];
export const TRANSFER_STEPS = [
  { status: 'review', label: 'Recorded and linked' },
  { status: 'closed', label: 'Reviewed, closed' },
];
export const CARD_STEPS = [
  { status: 'parked', label: 'Recorded' },
  { status: 'review', label: 'Set off on the merchant statement' },
  { status: 'closed', label: 'Reviewed, closed' },
];

// A collection the driver sent back because the cheque isn't ready shows as "Cheque not ready".
export const notReady = (c) => c?.status === 'rejected' && c?.reject_kind === 'not_ready';
export const shownStatus = (c) => (notReady(c) ? 'not_ready' : c.status);

export const isOpen = (c) => !['closed', 'cancelled', 'returned'].includes(c.status);
export const KIND_LABEL = { cheque: 'Cheque', transfer: 'Transfer', cash: 'Cash', card: 'Card' };

// Is the next move on this item the current user's?
export function waitingOnMe(c, role, userId, isAdmin = false) {
  if (role === 'finance') return ['submitted', 'deposited', 'review'].includes(c.status) || (c.status === 'collected' && !(c.split_needed && !c.split_at));
  if (role === 'driver') return (c.driver_id === userId || (isAdmin && c.driver_id)) && ['assigned', 'received'].includes(c.status);
  if (role === 'sales') return (c.created_by === userId || isAdmin) && (c.status === 'relink' || c.status === 'parked' || c.status === 'rejected' || (c.split_needed && !c.split_at && ['collected', 'received', 'deposited', 'closed'].includes(c.status)));
  return false;
}

export function nextStepText(c) {
  switch (c.status) {
    case 'submitted': return c.cheque_ready_on ? `Cheque ready from ${fmtDay(c.cheque_ready_on)}: finance to assign a driver` : 'Finance to assign a driver';
    case 'assigned':  return 'Driver to collect';
    case 'collected': return c.split_needed && !c.split_at ? "Sales to say which invoices each cheque pays" : 'Driver to hand cheques to finance';
    case 'received':  return 'Cheques to be deposited';
    case 'deposited': return 'Finance to match the slip to the bank';
    case 'parked':    return c.kind === 'card' ? 'Parked: set it off when the merchant statement shows' : 'Parked: link the bank line when it shows';
    case 'review':    return c.kind === 'card' ? 'Finance to review the card payment' : c.pay_method === 'cheque' ? 'Finance to review the cheque deposit' : 'Finance to review';
    case 'relink':    return 'Link to the right bank line';
    case 'rejected':  return notReady(c) ? `Cheque not ready${c.cheque_ready_on ? ` (ready ${fmtDay(c.cheque_ready_on)})` : ''}: Sales to say when it's ready` : 'Sent back: Sales to correct it and send it back';
    default: return '';
  }
}

export const TAGS = { cash_deposit: 'Cash deposit', internal: 'Internal transfer', other: 'Other' };
