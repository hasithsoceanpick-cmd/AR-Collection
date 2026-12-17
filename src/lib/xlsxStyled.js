// A small Excel (.xlsx) writer with formatting, for board-ready reports: fonts, fills, borders, number formats,
// merged title bands, column widths, frozen headers, no gridlines, A4 landscape fit to width, page numbers.
// (The xlsx package the app uses for other downloads can't write formatting.)

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const colName = (i) => { let s = ''; let n = i + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
export const ref = (r, c) => `${colName(c)}${r + 1}`;
const serial = (iso) => {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000;
};

// Styles: { font: { b, i, sz, color, name }, fill: 'RRGGBB', border: { top, bottom, left, right } ('thin'|'medium'|'double'|'hair'),
//           borderColor, align: { h, v, wrap, indent }, fmt: number format code }
class Styles {
  constructor() {
    this.fonts = ['<font><sz val="10"/><name val="Calibri"/><family val="2"/></font>'];
    this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    this.borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
    this.fmts = [];
    this.xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
    this.keys = new Map([['{}', 0]]);
    this.dxfs = [];
  }
  // a conditional-format look: { color: 'RRGGBB', fill: 'RRGGBB', b }
  dxf(d) {
    const xml = `<dxf><font>${d.b ? '<b/>' : ''}${d.color ? `<color rgb="FF${d.color}"/>` : ''}</font>${d.fill ? `<fill><patternFill><bgColor rgb="FF${d.fill}"/></patternFill></fill>` : ''}</dxf>`;
    let i = this.dxfs.indexOf(xml); if (i < 0) { this.dxfs.push(xml); i = this.dxfs.length - 1; } return i;
  }
  idx(list, xml) { let i = list.indexOf(xml); if (i < 0) { list.push(xml); i = list.length - 1; } return i; }
  get(st = {}) {
    const key = JSON.stringify(st);
    if (this.keys.has(key)) return this.keys.get(key);
    const f = st.font ?? {};
    const font = `<font>${f.b ? '<b/>' : ''}${f.i ? '<i/>' : ''}${f.u ? '<u/>' : ''}<sz val="${f.sz ?? 10}"/>${f.color ? `<color rgb="FF${f.color}"/>` : ''}<name val="${f.name ?? 'Calibri'}"/><family val="2"/></font>`;
    const fontId = this.idx(this.fonts, font);
    const fillId = st.fill ? this.idx(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${st.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const b = st.border ?? {};
    const side = (n) => (b[n] ? `<${n} style="${b[n]}"><color rgb="FF${st.borderColor ?? 'B7BFCC'}"/></${n}>` : `<${n}/>`);
    const borderId = Object.keys(b).length ? this.idx(this.borders, `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`) : 0;
    let numFmtId = 0;
    if (st.fmt) {
      const builtin = { '0': 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '@': 49 }[st.fmt];
      if (builtin) numFmtId = builtin;
      else { let i = this.fmts.indexOf(st.fmt); if (i < 0) { this.fmts.push(st.fmt); i = this.fmts.length - 1; } numFmtId = 164 + i; }
    }
    const a = st.align;
    const align = a ? `<alignment${a.h ? ` horizontal="${a.h}"` : ''}${a.v ? ` vertical="${a.v}"` : ' vertical="top"'}${a.wrap ? ' wrapText="1"' : ''}${a.indent ? ` indent="${a.indent}"` : ''}/>` : '';
    const xf = `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"${numFmtId ? ' applyNumberFormat="1"' : ''}${fontId ? ' applyFont="1"' : ''}${fillId ? ' applyFill="1"' : ''}${borderId ? ' applyBorder="1"' : ''}${align ? ` applyAlignment="1">${align}</xf>` : '/>'}`;
    this.xfs.push(xf);
    const id = this.xfs.length - 1;
    this.keys.set(key, id);
    return id;
  }
  xml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="${this.fmts.length}">${this.fmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`).join('')}</numFmts>
<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts>
<fills count="${this.fills.length}">${this.fills.join('')}</fills>
<borders count="${this.borders.length}">${this.borders.join('')}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
${this.dxfs.length ? `<dxfs count="${this.dxfs.length}">${this.dxfs.join('')}</dxfs>` : ''}
</styleSheet>`;
  }
}

// sheet: { name, widths: [n], rows: [{ cells: [{ v, t: 's'|'n'|'d', s: styleObj }], h }], merges: ['A1:F1'], freeze: rowCount,
//          printTitles: rowCount, footer: text, landscape: true,
//          autoFilter: 'A6:M40', links: [{ ref: 'H7', location: "'Sheet'!A7" }], cf: [{ sqref, formula, dxf: { color, fill } }] }
// A cell with f is a formula; v is the value Excel shows until it recalculates (it does on opening).
function formulaCell(at, s, c) {
  const f = `<f>${esc(String(c.f).replace(/^=/, ''))}</f>`;
  const v = c.v;
  if (v == null || v === '') return `<c r="${at}" s="${s}">${f}</c>`;
  if (c.t === 'd') return `<c r="${at}" s="${s}">${f}<v>${serial(v)}</v></c>`;
  if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${at}" s="${s}">${f}<v>${v}</v></c>` : `<c r="${at}" s="${s}">${f}</c>`;
  return `<c r="${at}" s="${s}" t="str">${f}<v>${esc(v)}</v></c>`;
}
function sheetXml(sh, styles) {
  const rows = sh.rows.map((row, r) => {
    const cells = (row.cells ?? []).map((c, ci) => {
      if (c == null) return '';
      const s = styles.get(c.s ?? {});
      const at = ref(r, ci);
      if (c.f) return formulaCell(at, s, c);
      const v = c.v;
      if (v == null || v === '') return s ? `<c r="${at}" s="${s}"/>` : '';
      if (c.t === 'n' || (c.t == null && typeof v === 'number')) {
        const n = Number(v);
        return Number.isFinite(n) ? `<c r="${at}" s="${s}"><v>${n}</v></c>` : `<c r="${at}" s="${s}"/>`;
      }
      if (c.t === 'd') return `<c r="${at}" s="${s}"><v>${serial(v)}</v></c>`;
      return `<c r="${at}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    }).join('');
    return `<row r="${r + 1}"${row.h ? ` ht="${row.h}" customHeight="1"` : ''}>${cells}</row>`;
  }).join('');
  const cols = (sh.widths ?? []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const lastCol = colName(Math.max(0, (sh.widths?.length ?? 1) - 1));
  const pane = sh.freeze ? `<pane ySplit="${sh.freeze}" topLeftCell="A${sh.freeze + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${sh.freeze + 1}" sqref="A${sh.freeze + 1}"/>` : '';
  const footer = `&amp;L&amp;8${esc(sh.footer ?? '')}&amp;R&amp;8Page &amp;P of &amp;N`;
  return {
    xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<dimension ref="A1:${lastCol}${Math.max(1, sh.rows.length)}"/>
<sheetViews><sheetView workbookViewId="0" showGridLines="0"${sh.tabSelected ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
${cols ? `<cols>${cols}</cols>` : ''}
<sheetData>${rows}</sheetData>
${sh.autoFilter ? `<autoFilter ref="${sh.autoFilter}"/>` : ''}
${sh.merges?.length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}
${(sh.cf ?? []).map((x, i) => `<conditionalFormatting sqref="${x.sqref}"><cfRule type="expression" dxfId="${styles.dxf(x.dxf)}" priority="${i + 1}"><formula>${esc(x.formula)}</formula></cfRule></conditionalFormatting>`).join('')}
${sh.links?.length ? `<hyperlinks>${sh.links.map((l) => `<hyperlink ref="${l.ref}" location="${esc(l.location)}" display="${esc(l.display ?? '')}"/>`).join('')}</hyperlinks>` : ''}
<printOptions horizontalCentered="1"/>
<pageMargins left="0.4" right="0.4" top="0.55" bottom="0.6" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="${sh.landscape === false ? 'portrait' : 'landscape'}" fitToWidth="1" fitToHeight="0"/>
<headerFooter><oddFooter>${footer}</oddFooter></headerFooter>
${sh.charts?.length ? '<drawing r:id="rId1"/>' : ''}
</worksheet>`,
    lastCol,
  };
}

// ---------- charts: a clustered bar or column chart of one series --------------------------------------------
// { title, cat: "'Sheet'!$B$2:$B$7", val: "'Sheet'!$E$2:$E$7", cats: [...], vals: [...], dir: 'col'|'bar', color: '1F4E78',
//   from: [col, row], to: [col, row] (zero-based cells), fmt: '#,##0,"K"' }
function drawingXml(charts) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${charts.map((c, j) => `<xdr:twoCellAnchor><xdr:from><xdr:col>${c.from[0]}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.from[1]}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c.to[0]}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.to[1]}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${j + 2}" name="Chart ${j + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId${j + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`).join('')}</xdr:wsDr>`;
}
function chartXml(c) {
  const txt = (sz, color = '595959') => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
  const strCache = `<c:strCache><c:ptCount val="${c.cats.length}"/>${c.cats.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache>`;
  const numCache = `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${c.vals.length}"/>${c.vals.map((v, i) => `<c:pt idx="${i}"><c:v>${Number(v) || 0}</c:v></c:pt>`).join('')}</c:numCache>`;
  const ax = (id, cross, pos, kind) => (kind === 'cat'
    ? `<c:catAx><c:axId val="${id}"/><c:scaling><c:orientation val="${c.dir === 'bar' ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr>${txt(900)}<c:crossAx val="${cross}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`
    : `<c:valAx><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/><c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="EDEDED"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="#,##0,&quot;K&quot;" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${txt(900)}<c:crossAx val="${cross}"/><c:crosses val="${c.dir === 'bar' ? 'max' : 'autoZero'}"/><c:crossBetween val="between"/></c:valAx>`);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:date1904 val="0"/><c:lang val="en-US"/><c:roundedCorners val="0"/>
<c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1300" b="1"><a:solidFill><a:srgbClr val="404040"/></a:solidFill></a:defRPr></a:pPr><a:r><a:rPr lang="en-US" sz="1300" b="1"><a:solidFill><a:srgbClr val="404040"/></a:solidFill></a:rPr><a:t>${esc(c.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>
<c:plotArea><c:layout/><c:barChart><c:barDir val="${c.dir ?? 'col'}"/><c:grouping val="clustered"/><c:varyColors val="0"/>
<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>${esc(c.series ?? 'LKR')}</c:v></c:tx><c:spPr><a:solidFill><a:srgbClr val="${c.color ?? '1F4E78'}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>
<c:dLbls><c:numFmt formatCode="${esc(c.fmt ?? '#,##0,"K"')}" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${txt(900, '404040')}<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>
<c:cat><c:strRef><c:f>${esc(c.cat)}</c:f>${strCache}</c:strRef></c:cat><c:val><c:numRef><c:f>${esc(c.val)}</c:f>${numCache}</c:numRef></c:val></c:ser>
<c:gapWidth val="60"/><c:axId val="5001"/><c:axId val="5002"/></c:barChart>
${ax(5001, 5002, c.dir === 'bar' ? 'l' : 'b', 'cat')}${ax(5002, 5001, c.dir === 'bar' ? 't' : 'l', 'val')}
<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>
<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr>
</c:chartSpace>`;
}

export async function writeXlsx(filename, sheets, meta = {}) {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  const styles = new Styles();
  const names = [];
  const parts = sheets.map((sh, i) => {
    let n = sh.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);
    while (names.includes(n)) n = `${n.slice(0, 28)} ${names.length}`;
    names.push(n);
    return { ...sheetXml({ ...sh, tabSelected: i === 0 }, styles), name: n, printTitles: sh.printTitles, autoFilter: sh.autoFilter,
      formulas: sh.rows.some((row) => (row.cells ?? []).some((c) => c && c.f)), charts: sh.charts ?? [] };
  });
  // charts: one drawing per sheet that has them, one chart part each
  let nChart = 0;
  const drawings = [];
  parts.forEach((p, i) => { if (p.charts.length) { drawings.push({ sheet: i + 1, n: drawings.length + 1, charts: p.charts.map((c) => ({ ...c, id: ++nChart })) }); } });
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${parts.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
${drawings.map((d) => `<Override PartName="/xl/drawings/drawing${d.n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>${d.charts.map((c) => `<Override PartName="/xl/charts/chart${c.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join('')}`).join('\n')}
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`);
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  zip.file('docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${esc(meta.title ?? filename)}</dc:title><dc:creator>${esc(meta.company ?? '')}</dc:creator>
<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>
</cp:coreProperties>`);
  zip.file('docProps/app.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Collections</Application><Company>${esc(meta.company ?? '')}</Company></Properties>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<bookViews><workbookView activeTab="0"/></bookViews>
<sheets>${parts.map((p, i) => `<sheet name="${esc(p.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
<definedNames>${parts.map((p, i) => (p.printTitles ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${esc(p.name).replace(/'/g, "''")}'!$1:$${p.printTitles}</definedName>` : '')).join('')}${parts.map((p, i) => (p.autoFilter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(p.name).replace(/'/g, "''")}'!${p.autoFilter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}</definedName>` : '')).join('')}</definedNames>
${parts.some((p) => p.formulas) ? '<calcPr calcId="191029" fullCalcOnLoad="1"/>' : ''}
</workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${parts.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
<Relationship Id="rId${parts.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`);
  parts.forEach((p, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, p.xml));
  drawings.forEach((d) => {
    zip.file(`xl/worksheets/_rels/sheet${d.sheet}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${d.n}.xml"/></Relationships>`);
    zip.file(`xl/drawings/_rels/drawing${d.n}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${d.charts.map((c, j) => `<Relationship Id="rId${j + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${c.id}.xml"/>`).join('')}</Relationships>`);
    zip.file(`xl/drawings/drawing${d.n}.xml`, drawingXml(d.charts));
    d.charts.forEach((c) => zip.file(`xl/charts/chart${c.id}.xml`, chartXml(c)));
  });
  zip.file('xl/styles.xml', styles.xml());
  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' });
  if (meta.noDownload) return blob;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return blob;
}

// ---------- the board look ----------------------------------------------------------------------------
export const COMPANY = 'Oceanpick (Pvt) Ltd';
export const NAVY = '1D2A5B'; export const INK = '1F2937'; export const MUTED = '6B7280'; export const RULE = 'D5DAE3'; export const BAND = 'F3F5F9'; const ACCENT = 'E8EDF7';
export const FMT = { money: '#,##0.00;(#,##0.00);"–"', int: '#,##0;(#,##0);"–"', pct: '0.0"%";(0.0"%");"–"', date: 'dd/mm/yyyy', text: '@' };
const base = (k, extra = {}) => ({
  font: { sz: 10, color: INK, ...(extra.font ?? {}) }, fmt: FMT[k] === '@' ? undefined : FMT[k],
  align: { h: ['money', 'int', 'pct'].includes(k) ? 'right' : k === 'date' ? 'center' : 'left', v: 'top', wrap: k === 'text', ...(extra.align ?? {}) },
  border: extra.border ?? { bottom: 'hair' }, borderColor: RULE, ...(extra.fill ? { fill: extra.fill } : {}),
});
const cellOf = (k, v, extra) => ({ v: v ?? null, t: k === 'date' ? (v ? 'd' : 's') : ['money', 'int', 'pct'].includes(k) ? 'n' : 's', s: base(k, extra) });

// The title band every board sheet starts with: company, report, period and as-at line, a blank row.
function band(title, sub, width) {
  return {
    rows: [
      { h: 24, cells: [{ v: COMPANY, s: { font: { b: true, sz: 15, color: NAVY }, align: { v: 'center' } } }] },
      { h: 20, cells: [{ v: title, s: { font: { b: true, sz: 12, color: INK }, align: { v: 'center' } } }] },
      { h: 16, cells: [{ v: sub, s: { font: { i: true, sz: 9, color: MUTED }, align: { v: 'center' } } }] },
      { h: 6, cells: Array.from({ length: width }, () => ({ v: null, s: { border: { bottom: 'medium' }, borderColor: NAVY } })) },
      { h: 8, cells: [] },
    ],
    merges: [`A1:${ref(0, width - 1)}`, `A2:${ref(1, width - 1)}`, `A3:${ref(2, width - 1)}`],
  };
}
const headStyle = (k) => ({ font: { b: true, sz: 10, color: 'FFFFFF' }, fill: NAVY, align: { h: ['money', 'int', 'pct'].includes(k) ? 'right' : 'left', v: 'center', wrap: true },
  border: { bottom: 'thin', top: 'thin' }, borderColor: NAVY });

// A board table sheet. cols: [[label, kind, width]]; rows: arrays of values, or { group: 'text' } for a group heading,
// or { sub: 'label', values: [...] } for a subtotal. total: values for the total row (null to leave out), or 'auto'.
export function boardTable({ name, title, sub, cols, rows, total = 'auto', totalLabel = 'Total', note }) {
  const w = cols.length;
  const b = band(title, sub, w);
  const out = [...b.rows];
  out.push({ h: 30, cells: cols.map(([l, k]) => ({ v: l, s: headStyle(k) })) });
  const head = out.length;
  let zebra = false;
  for (const r of rows) {
    if (r && r.group != null) {
      out.push({ h: 18, cells: cols.map((_, i) => ({ v: i === 0 ? r.group : null, s: { font: { b: true, sz: 10, color: NAVY }, fill: ACCENT, align: { v: 'center' }, border: { top: 'thin' }, borderColor: RULE } })) });
      zebra = false;
      continue;
    }
    if (r && r.sub != null) {
      out.push({ cells: cols.map(([, k], i) => (i === 0 ? { v: r.sub, s: base('text', { font: { b: true }, border: { top: 'thin', bottom: 'thin' } }) }
        : cellOf(k, r.values[i] ?? null, { font: { b: true }, border: { top: 'thin', bottom: 'thin' } }))) });
      continue;
    }
    zebra = !zebra;
    out.push({ cells: cols.map(([, k], i) => cellOf(k, r[i], zebra ? { fill: BAND } : {})) });
  }
  let totalRow = null;
  if (total === 'auto') {
    totalRow = cols.map(([, k], i) => (i === 0 ? totalLabel : ['money'].includes(k)
      ? rows.filter((r) => Array.isArray(r)).reduce((a, r) => a + (Number(r[i]) || 0), 0) : null));
  } else if (Array.isArray(total)) totalRow = [totalLabel, ...total.slice(1)];
  if (totalRow) {
    out.push({ h: 18, cells: cols.map(([, k], i) => (i === 0 ? { v: totalRow[0], s: base('text', { font: { b: true }, border: { top: 'thin', bottom: 'double' } }) }
      : cellOf(k, totalRow[i], { font: { b: true }, border: { top: 'thin', bottom: 'double' } }))) });
  }
  if (note) {
    out.push({ h: 8, cells: [] });
    out.push({ cells: [{ v: note, s: { font: { i: true, sz: 9, color: MUTED }, align: { wrap: true } } }] });
    b.merges.push(`A${out.length}:${ref(out.length - 1, w - 1)}`);
    out[out.length - 1].h = Math.min(120, 14 * Math.ceil(String(note).length / (cols.reduce((a, c) => a + c[2], 0) * 1.1)));
  }
  return { name, widths: cols.map((c) => c[2]), rows: out, merges: b.merges, freeze: head, printTitles: head, footer: `${COMPANY} · ${title}` };
}

// A board summary sheet: sections of [description, amount, %, basis] lines, like a board pack page.
// sections: [{ title, lines: [{ label, amount, pct, basis, strong, indent }] }]
export function boardSummary({ name, title, sub, sections, cols = [['Description', 'text', 52], ['LKR', 'money', 18], ['%', 'pct', 9], ['Basis', 'text', 46]] }) {
  const w = cols.length;
  const b = band(title, sub, w);
  const out = [...b.rows];
  for (const sec of sections) {
    out.push({ h: 20, cells: cols.map(([l, k], i) => ({ v: i === 0 ? sec.title : l === 'Description' ? null : l,
      s: i === 3 ? { ...headStyle(k), align: { h: 'left', v: 'center', indent: 1 } } : headStyle(k) })) });
    for (const l of sec.lines) {
      const strong = !!l.strong;
      const bd = strong ? { top: 'thin', bottom: 'double' } : { bottom: 'hair' };
      out.push({ h: 17, cells: [
        { v: l.label, s: base('text', { font: { b: strong }, align: { indent: l.indent ? 2 : 0, wrap: true }, border: bd }) },
        cellOf('money', l.amount, { font: { b: strong }, border: bd }),
        cellOf('pct', l.pct, { font: { b: strong }, border: bd }),
        { v: l.basis ?? null, s: base('text', { font: { sz: 9, color: MUTED }, border: bd, align: { indent: 1, wrap: true } }) },
      ] });
    }
    out.push({ h: 10, cells: [] });
  }
  return { name, widths: cols.map((c) => c[2]), rows: out, merges: b.merges, printTitles: 5, footer: `${COMPANY} · ${title}`, landscape: true };
}
