// Writes exported documents in the exact column order of the Business Central
// Cash Receipt Journal (Cash_Receipt_Journals.xlsx), so a paste lines up.
export const JOURNAL_COLUMNS = [
  'Batch Name', 'Posting Date', 'Document Type', 'Document No.', 'External Document No.', 'Account Type', 'Account No.',
  'Account Name', 'Description', 'Amount', 'Amount (LCY)', 'Debit Amount', 'Credit Amount', 'Bal. Account Type',
  'Bal. Account No.', 'Bal. Account Name', 'Applied (Yes/No)', 'Applies-to Doc. Type', 'Applies-to Doc. No.', 'Correction',
  'Comment', 'Batch Code', 'Class Code', 'Cage Code', 'Capitalwip Code', 'Country Code', 'Staff-loan Code', 'Division Code',
  'Reqwor Code', 'NumberOfJournalRecords', 'Balance', 'Total Balance',
];

// Business Central reads the Posting Date month first: 12/14/2026.
const mmddyyyy = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${m}/${d}/${y}`; };
const r2 = (n) => Math.round(Number(n) * 100) / 100;

// Lines in another currency (invoices in USD etc. paid in LKR) carry currency_code and fcy_amount: the file then gets a
// Currency Code column just before Amount, Amount is in that currency and Amount (LCY) is the LKR received.
export const hasCurrency = (docs) => (docs ?? []).some((d) => (d.lines ?? []).some((l) => l.currency_code && l.currency_code !== 'LKR'));
export const journalColumns = (docs) => (hasCurrency(docs)
  ? [...JOURNAL_COLUMNS.slice(0, 9), 'Currency Code', ...JOURNAL_COLUMNS.slice(9)] : JOURNAL_COLUMNS);

// One row per journal line. Amount is negative (credit to the customer);
// Debit Amount is left blank, Credit Amount is the positive value (both in the line's currency).
export function journalRows(docs) {
  const withCur = hasCurrency(docs);
  const out = [];
  for (const d of docs) {
    for (const l of d.lines ?? []) {
      const lcy = r2(l.amount);
      const foreign = l.currency_code && l.currency_code !== 'LKR' && l.fcy_amount != null;
      const amt = foreign ? r2(l.fcy_amount) : lcy;
      const row = [
        '', mmddyyyy(d.posting_date), 'Payment', d.doc_no, l.ext_doc_no ?? '', l.account_type, l.account_no, l.account_name ?? '',
        l.description, amt, lcy, amt > 0 ? amt : '', amt < 0 ? -amt : '', d.bal_type ?? 'Bank Account', d.bc_code ?? '', d.bc_name ?? '',
        l.applied ? 'Yes' : 'No', l.applied ? 'Invoice' : '', l.applies_doc_no ?? '', 'No', l.comment ?? '',
        '', '', '', '', '', '', '', '', '', '', '',
      ];
      if (withCur) row.splice(9, 0, foreign ? l.currency_code : '');
      out.push(row);
    }
  }
  return out;
}

export async function downloadJournal(docs, fileName) {
  const XLSX = await import('xlsx');
  const rows = journalRows(docs);
  const cols = journalColumns(docs);
  const shift = cols.length - JOURNAL_COLUMNS.length;   // 1 when there's a Currency Code column
  const ws = XLSX.utils.aoa_to_sheet([cols, ...rows]);
  // Text stays text (cheque numbers keep their leading zeros; dates stay mm/dd/yyyy).
  for (let r = 1; r <= rows.length; r++) {
    for (const c of [1, 3, 4, 6, 18 + shift]) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (ws[ref]) { ws[ref].t = 's'; ws[ref].v = String(ws[ref].v); }
    }
  }
  ws['!cols'] = cols.map((h) => ({ wch: ['Posting Date', 'Document No.', 'External Document No.', 'Account No.', 'Amount', 'Amount (LCY)', 'Debit Amount', 'Credit Amount'].includes(h) ? 14
    : ['Account Name', 'Description', 'Bal. Account Name', 'Comment'].includes(h) ? 32 : 12 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Cash Receipt Journals');
  XLSX.writeFile(wb, fileName);
}

// Tab-separated lines (no header) for pasting straight into the BC journal page.
export const journalText = (docs) => journalRows(docs).map((r) => r.join('\t')).join('\r\n');
