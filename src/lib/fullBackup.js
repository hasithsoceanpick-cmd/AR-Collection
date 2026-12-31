// Full backup (088): every table of the app, every row exactly as the database has it, and every stored file, in one ZIP.
// The database lists its own tables (cc_backup_tables), so tables added later are taken without changing this.
//  <name>/README.txt                — what is inside, when, by whom, the counts and any warnings
//  <name>/manifest.json             — the same for a program: tables, columns, keys, counts, files
//  <name>/data/<table>.json         — every row as the database gave it (exact; what a restore would use)
//  <name>/<name>.xlsx               — the same tables, one sheet each, to read in Excel
//  <name>/files/<bucket>/<path>     — every photo, slip and attachment still in storage
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { supabase, rpc, IS_DEMO, BUCKET } from './supabase';

const PAGE = 2000;             // rows a call to start; up to PAGE_MAX while calls are quick; a page that fails is asked for again in smaller pieces
const PAGE_MAX = 4000;
const CELL_MAX = 32000;        // Excel holds at most 32,767 characters in a cell
const SHEET_MAX = 1048575;     // and 1,048,576 rows on a sheet
const pad = (x) => String(x).padStart(2, '0');
const stamp = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const fmtN = (x) => Number(x ?? 0).toLocaleString('en-US');
const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;

// a value as Excel shows it: text, number or true/false; objects and lists as JSON; very long text cut (the JSON has it all)
function cell(v, table) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') v = JSON.stringify(v);
  if (typeof v === 'string' && v.length > CELL_MAX) return `${v.slice(0, CELL_MAX)} …[cut here: ${fmtN(v.length)} characters, all of it in data/${table}.json]`;
  return v;
}

// the files of the section in use: Live takes every bucket but the demo ones, Demo only the demo ones
const ours = (bucket) => (IS_DEMO ? /-demo$/.test(bucket) : !/-demo$/.test(bucket));

// when the database can't list storage: list the app's own bucket through the storage API, folder by folder
async function listBucket(bucket, prefix = '') {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw error;
    for (const o of data ?? []) {
      const path = prefix ? `${prefix}/${o.name}` : o.name;
      if (o.id == null) out.push(...await listBucket(bucket, path));
      else out.push({ bucket, path, size: o.metadata?.size ?? null, type: o.metadata?.mimetype ?? null, created_at: o.created_at ?? null });
    }
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

export function backupName(now = new Date()) {
  return `AR Collections full backup ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}${IS_DEMO ? ' (DEMO)' : ''}`;
}

// progress({ text, done, total }) is called as it goes. Returns { file, blob, summary, counts }.
export async function takeFullBackup(progress = () => {}, { who = '', withFiles = true } = {}) {
  const started = new Date();
  const name = backupName(started);
  const zip = new JSZip();
  const root = zip.folder(name);
  progress({ text: 'Listing the tables…' });
  const info = await rpc('cc_backup_tables');
  const tables = info?.tables ?? [];
  const totalRows = tables.reduce((a, t) => a + Number(t.rows), 0);
  let doneRows = 0;

  // ---- the data, table by table --------------------------------------------------------------------------------
  const wb = XLSX.utils.book_new();
  const contents = [];
  const sheetNames = new Set(['contents', 'stored files']);
  const sheetName = (t) => {
    let s = t.slice(0, 31); let i = 2;
    while (sheetNames.has(s.toLowerCase())) { const tail = ` (${i++})`; s = t.slice(0, 31 - tail.length) + tail; }
    sheetNames.add(s.toLowerCase()); return s;
  };
  const sheets = [];
  for (const t of tables) {
    const pages = []; const rows = [];
    let offset = 0; let size = PAGE;
    for (;;) {
      let text; const t0 = Date.now();
      try { text = await rpc('cc_backup_rows', { p_table: t.table, p_offset: offset, p_limit: size }); } catch (e) {
        if (size > 1) { size = Math.max(1, Math.floor(size / 4)); continue; }
        throw new Error(`Could not read ${t.table} at row ${fmtN(offset + 1)}: ${e.message}`);
      }
      const page = JSON.parse(text || '[]');
      if (!page.length) break;
      pages.push(text.slice(1, -1));
      for (const r of page) rows.push(r);
      offset += page.length; doneRows += page.length;
      progress({ text: `Reading ${t.table}: ${fmtN(rows.length)} of ${fmtN(t.rows)} rows`, done: doneRows, total: totalRows });
      if (page.length < size) break;
      if (Date.now() - t0 < 2500) size = Math.min(PAGE_MAX, size * 2);
    }
    root.file(`data/${t.table}.json`, pages.length ? `[\n${pages.join(',\n')}\n]\n` : '[]\n');
    const cols = (t.columns ?? []).map((c) => c.name);
    for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
    const cut = rows.some((r) => cols.some((c) => (typeof r[c] === 'string' && r[c].length > CELL_MAX)
      || (r[c] && typeof r[c] === 'object' && JSON.stringify(r[c]).length > CELL_MAX)));
    const chunks = Math.max(1, Math.ceil(rows.length / SHEET_MAX));
    const names = [];
    for (let k = 0; k < chunks; k++) {
      const part = rows.slice(k * SHEET_MAX, (k + 1) * SHEET_MAX);
      const ws = XLSX.utils.aoa_to_sheet([cols, ...part.map((r) => cols.map((c) => cell(r[c], t.table)))]);
      ws['!cols'] = cols.map((c) => ({ wch: Math.min(40, Math.max(10, c.length + 2)) }));
      if (part.length) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: part.length, c: Math.max(0, cols.length - 1) } }) };
      const sn = sheetName(chunks > 1 ? `${t.table} ${k + 1}` : t.table);
      names.push(sn); sheets.push([sn, ws]);
    }
    contents.push({ table: t.table, at_start: Number(t.rows), in_backup: rows.length, columns: cols.length, key: (t.key ?? []).join(', '),
      sheet: names.join(', '), cut, columns_list: t.columns ?? [] });
  }

  // ---- the stored files -----------------------------------------------------------------------------------------
  let files = []; let listNote = '';
  if (withFiles) {
    if (Array.isArray(info?.files)) files = info.files.filter((f) => ours(f.bucket));
    else {
      listNote = `The database could not list the stored files (${info?.files_error ?? 'no reason given'}), so the ${BUCKET} storage was listed folder by folder instead.`;
      try { files = await listBucket(BUCKET); } catch (e) { listNote += ` That failed too: ${e.message}. No files are in this backup.`; files = []; }
    }
  }
  const fileRows = []; let fileBytes = 0; let doneFiles = 0;
  const queue = files.slice();
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const { data, error } = await supabase.storage.from(f.bucket).download(f.path);
      if (error || !data) fileRows.push({ ...f, in_backup: false, problem: error?.message ?? 'not downloaded' });
      else { root.file(`files/${f.bucket}/${f.path}`, data, { compression: 'STORE', binary: true }); fileBytes += data.size ?? 0; fileRows.push({ ...f, in_backup: true }); }
      doneFiles += 1;
      progress({ text: `Downloading the photos and files: ${fmtN(doneFiles)} of ${fmtN(files.length)}`, done: doneFiles, total: files.length });
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  fileRows.sort((a, b) => `${a.bucket}/${a.path}`.localeCompare(`${b.bucket}/${b.path}`));
  const missing = fileRows.filter((f) => !f.in_backup);

  // ---- counted again at the end: anything that changed while the backup ran ----------------------------------
  progress({ text: 'Checking the counts…' });
  const after = await rpc('cc_backup_tables');
  const endCount = Object.fromEntries((after?.tables ?? []).map((t) => [t.table, Number(t.rows)]));
  for (const c of contents) c.at_end = endCount[c.table] ?? null;
  const changed = contents.filter((c) => c.in_backup !== c.at_start || (c.at_end != null && c.at_end !== c.at_start));
  const added = (after?.tables ?? []).filter((t) => !contents.some((c) => c.table === t.table)).map((t) => t.table);
  const finished = new Date();

  // ---- the Excel: a contents sheet, then a sheet per table --------------------------------------------------------
  const head = [['AR Collections full backup'], ['Section', IS_DEMO ? 'Demo' : 'Live'], ['Taken', `${stamp(started)} to ${stamp(finished)}`], ['By', who],
    ['Tables', tables.length], ['Rows', doneRows], ['Files', `${fileRows.length - missing.length} in the backup${missing.length ? `, ${missing.length} could not be downloaded` : ''}`], [],
    ['Table', 'Rows at the start', 'Rows in this backup', 'Rows at the end', 'Columns', 'Key', 'Sheet', 'Note']];
  const contentsWs = XLSX.utils.aoa_to_sheet([...head, ...contents.map((c) => [c.table, c.at_start, c.in_backup, c.at_end, c.columns, c.key || '(none)', c.sheet,
    [c.in_backup !== c.at_start || (c.at_end != null && c.at_end !== c.at_start) ? 'Changed while the backup ran' : '', c.cut ? 'Some long values cut in Excel; the JSON has them in full' : ''].filter(Boolean).join('. ')])]);
  contentsWs['!cols'] = [{ wch: 30 }, { wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 9 }, { wch: 28 }, { wch: 30 }, { wch: 50 }];
  XLSX.utils.book_append_sheet(wb, contentsWs, 'Contents');
  if (fileRows.length) {
    const fws = XLSX.utils.aoa_to_sheet([['Bucket', 'Path', 'Size (bytes)', 'Type', 'Stored', 'In this backup', 'Problem'],
      ...fileRows.map((f) => [f.bucket, f.path, f.size, f.type, f.created_at, f.in_backup ? 'Yes' : 'No', f.problem ?? ''])]);
    fws['!cols'] = [{ wch: 14 }, { wch: 60 }, { wch: 12 }, { wch: 18 }, { wch: 26 }, { wch: 14 }, { wch: 40 }];
    XLSX.utils.book_append_sheet(wb, fws, 'Stored files');
  }
  for (const [sn, ws] of sheets) XLSX.utils.book_append_sheet(wb, ws, sn);
  progress({ text: 'Writing the Excel…' });
  root.file(`${name}.xlsx`, XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true }), { compression: 'STORE' });

  // ---- manifest and README ------------------------------------------------------------------------------------
  const manifest = {
    app: 'AR Collections', section: IS_DEMO ? 'Demo' : 'Live', schema: info?.schema, taken_from: started.toISOString(), taken_to: finished.toISOString(),
    database_time: info?.taken_at, by: who,
    tables: contents.map((c) => ({ table: c.table, file: `data/${c.table}.json`, rows_at_start: c.at_start, rows_in_backup: c.in_backup, rows_at_end: c.at_end,
      key: c.key ? c.key.split(', ') : [], columns: c.columns_list })),
    files: { listed: files.length, in_backup: fileRows.length - missing.length, bytes: fileBytes, note: listNote || undefined,
      list: fileRows.map((f) => ({ bucket: f.bucket, path: f.path, size: f.size, type: f.type, created_at: f.created_at, in_backup: f.in_backup, problem: f.problem })) },
    warnings: { changed_while_running: changed.map((c) => c.table), tables_added_while_running: added, files_not_downloaded: missing.length },
  };
  root.file('manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
  const L = [];
  L.push('AR Collections - full backup', '============================', '');
  L.push(`Section:  ${IS_DEMO ? 'Demo' : 'Live'}`, `Taken:    ${stamp(started)} to ${stamp(finished)} (your computer's time)`, `By:       ${who}`, '');
  L.push(`Tables:   ${tables.length}   Rows: ${fmtN(doneRows)}`);
  L.push(`Files:    ${fmtN(fileRows.length - missing.length)} photos, slips and attachments (${mb(fileBytes)})${missing.length ? `; ${missing.length} could not be downloaded (listed in manifest.json and the Excel's "Stored files" sheet)` : ''}`);
  if (listNote) L.push(`          ${listNote}`);
  L.push('', 'What is in this folder', '----------------------');
  L.push('data/<table>.json   Every row of every table, exactly as the database holds it (one row a line). This is the complete copy.');
  L.push(`${name}.xlsx   The same tables to read in Excel: a Contents sheet, the stored files, then one sheet per table.`);
  L.push('                    Dates and times are as stored (ISO, UTC for times). Lists and details are shown as JSON text.');
  L.push('                    A value longer than an Excel cell holds is cut there and marked; the JSON file has it in full.');
  L.push('files/<bucket>/...  Every photo, slip and attachment in storage, in its original folders and names.');
  L.push('manifest.json       The tables, their columns and keys, the counts and the file list, for a program or a restore.');
  L.push('', 'Checks', '------');
  L.push(changed.length ? `These tables changed while the backup was running, so they may be a moment apart from the rest: ${changed.map((c) => c.table).join(', ')}. Take another backup when nobody is working for an exact copy.`
    : 'Every table has exactly the rows it had when the backup started, and nothing changed while it ran.');
  if (added.length) L.push(`Tables added while the backup ran (not in it): ${added.join(', ')}.`);
  L.push('', 'Not in the backup: login passwords (kept by Supabase, not the app) and Supabase\'s own project settings.', '');
  L.push('Rows per table', '--------------');
  for (const c of contents) L.push(`${c.table.padEnd(34)} ${String(fmtN(c.in_backup)).padStart(10)}${c.in_backup !== c.at_start || (c.at_end != null && c.at_end !== c.at_start) ? `   (start ${fmtN(c.at_start)}, end ${fmtN(c.at_end)})` : ''}`);
  root.file('README.txt', `${L.join('\r\n')}\r\n`);

  progress({ text: 'Building the zip file…' });
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 }, streamFiles: true });
  return {
    file: `${name}.zip`, blob,
    summary: { tables: tables.length, rows: doneRows, files: fileRows.length - missing.length, filesMissing: missing.length, bytes: blob.size, changed: changed.map((c) => c.table), added, listNote },
    counts: { full: true, Tables: tables.length, Rows: doneRows, Files: fileRows.length - missing.length, 'Files not downloaded': missing.length, Changed: changed.map((c) => c.table) },
  };
}

export function saveBlob(blob, file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = file;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
