// Finance's menu: seven sections, each with its own tabs over the existing pages.
// `also`: other paths that belong to a tab (detail pages, forms). `count`: which Today figures its badge adds up.

export function financeSections(isAdmin = false) {
  return [
    ...(isAdmin ? [{ key: 'dashboard', label: 'Dashboard', short: 'Dashboard', to: '/dashboard', icon: 'gauge', tabs: [{ to: '/dashboard', label: 'Dashboard', exact: true }] }] : []),
    { key: 'today', label: 'Today', short: 'Today', to: '/', icon: 'today', count: ['today'], tabs: [{ to: '/', label: 'Today', exact: true }] },
    { key: 'receipts', label: 'Receipts', short: 'Receipts', to: '/collections', icon: 'receipt', count: ['receipts'],
      tabs: [
        { to: '/collections', label: 'Receipts', also: ['/c/', '/new', '/transfer', '/card'], count: ['assign', 'receive_cheques', 'review'] },
        { to: '/cash', label: 'Cash handovers', also: ['/cash/'], count: ['cash_count'] },
        { to: '/deposits', label: 'Deposit slips' },
      ],
      actions: [
        { to: '/new', label: 'New cheque collection' },
        { to: '/transfer', label: 'Record a transfer' },
        { to: '/card', label: 'Record a card payment' },
      ] },
    { key: 'money', label: 'Money in', short: 'Money in', to: '/bank', icon: 'bank',
      tabs: [
        { to: '/bank', label: 'Statements' },
        { to: '/merchant', label: 'Card batches (HNB)', also: ['/merchant/'] },
        { to: '/payhere', label: 'PayHere' },
      ] },
    { key: 'bc', label: 'Business Central', short: 'BC', to: '/bc-export', icon: 'bc', count: ['bc'],
      tabs: [
        { to: '/bc-export', label: '1 Export', count: ['ready'] },
        { to: '/bc-check', label: '2 Check', also: ['/not-in-bc'], count: ['not_posted', 'differs', 'reversals'] },
      ] },
    { key: 'customers', label: 'Customers', short: 'Customers', to: '/customer-list', icon: 'people',
      tabs: [
        { to: '/customer-list', label: 'Customers', also: ['/customer/'] },
        { to: '/aging', label: 'Aging' },
        ...(isAdmin ? [{ to: '/credit-limits', label: 'Credit limits' }] : []),
        { to: '/customers', label: 'BC customer files' },
      ] },
    { key: 'followup', label: 'AR follow-up', short: 'Follow-up', to: '/followup', icon: 'phone', count: ['ar_due', 'notes_due'],
      tabs: [
        { to: '/followup', label: 'Worklist', exact: true, count: ['ar_due'] },
        { to: '/followup/review', label: 'Weekly review' },
        { to: '/followup/week', label: 'My week' },
        { to: '/followup/promises', label: 'Promises' },
        { to: '/followup/notes', label: 'Notes', count: ['notes_due'] },
        { to: '/followup/staff', label: 'Staff' },
        { to: '/followup/owners', label: 'Owners' },
      ] },
    { key: 'reports', label: 'Reports', short: 'Reports', to: '/reports', icon: 'chart',
      tabs: [
        { to: '/overview', label: 'Overview' },
        ...(isAdmin ? [{ to: '/admin', label: 'Bank balances' }] : []),
        { to: '/reports', label: 'Reports' },
      ] },
  ];
}

// Sales: the Customers and AR follow-up sections, as finance has them, with their tabs above the page.
// Sales see their own and unassigned customers on the worklist; owners are set by a Finance Admin.
export function salesSections() {
  return [
    { key: 'customers', label: 'Customers', to: '/customer-list',
      tabs: [
        { to: '/customer-list', label: 'Customers', also: ['/customer/'] },
        { to: '/aging', label: 'Aging' },
        { to: '/customers', label: 'BC customer files' },
      ] },
    { key: 'followup', label: 'AR follow-up', to: '/followup', count: ['ar_due', 'notes_due'],
      tabs: [
        { to: '/followup/week', label: 'My week' },
        { to: '/followup', label: 'Worklist', exact: true, count: ['ar_due'] },
        { to: '/followup/review', label: 'Weekly review' },
        { to: '/followup/promises', label: 'Promises' },
        { to: '/followup/notes', label: 'Notes', count: ['notes_due'] },
      ] },
  ];
}

// Management: AR follow-up, read only, with the weekly review first; Customers as Sales have it.
export function executiveSections() {
  return [
    { key: 'customers', label: 'Customers', to: '/customer-list',
      tabs: [
        { to: '/customer-list', label: 'Customers', also: ['/customer/'] },
        { to: '/aging', label: 'Aging' },
      ] },
    { key: 'followup', label: 'AR follow-up', to: '/followup/review',
      tabs: [
        { to: '/followup/review', label: 'Weekly review' },
        { to: '/followup/week', label: 'My week' },
        { to: '/followup', label: 'Worklist', exact: true },
        { to: '/followup/promises', label: 'Promises' },
        { to: '/followup/notes', label: 'Notes' },
      ] },
  ];
}

export const SETTINGS_PATHS = ['/settings', '/users', '/photos', '/backup', '/account', '/chat'];

const onTab = (t, path) => (t.exact ? path === t.to : path === t.to || path.startsWith(`${t.to}/`) || (t.also ?? []).some((a) => (a.endsWith('/') ? path.startsWith(a) : path === a)));

// The section and tab a path belongs to.
export function sectionFor(path, sections) {
  for (const s of sections) {
    const tab = s.tabs.find((t) => onTab(t, path));
    if (tab) return { section: s, tab };
  }
  return null;
}

// The badge for a section or tab: the sum of its Today figures.
export function countOf(keys, today) {
  if (!keys || !today) return 0;
  return keys.reduce((n, k) => {
    if (k === 'today') return n + Object.values(today.sections ?? {}).reduce((a, b) => a + Number(b || 0), 0);
    if (today.sections && k in today.sections) return n + Number(today.sections[k] || 0);
    return n + Number(today.queue?.[k]?.count || 0);
  }, 0);
}
