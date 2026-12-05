const PDFDocument = require('pdfkit');
const { isDeviation, belowTarget } = require('./rules');
const { dateRange } = require('./time');

const de = (date) => date.split('-').reverse().join('.');
const stamp = (iso) => (iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }) : '');

function entryLine(f, e, rowLabel) {
  const parts = [];
  const value = e.status === 'ausfall' ? 'Ausfall' : `${e.value ?? ''}${(f.type.startsWith('temp') || f.type === 'number') && e.value && f.config.unit ? ` ${f.config.unit}` : ''}`;
  parts.push(`${rowLabel ? `${rowLabel}: ` : ''}${value}`);
  parts.push([e.by, stamp(e.ts)].filter(Boolean).join(', '));
  if (e.late) parts.push('NACHTRAG');
  if (e.source === 'ha') parts.push('automatisch');
  if (isDeviation(f, e)) parts.push('ABWEICHUNG');
  if (belowTarget(f, e)) parts.push('UNTER SOLL');
  let line = parts.join(' | ');
  if (e.action) line += `\n    Maßnahme: ${e.action}`;
  if (e.comment) line += `\n    Kommentar: ${e.comment}`;
  return line;
}

function collect(store, db, areaId, from, to) {
  const out = [];
  const settings = store.getSettings();
  for (const date of dateRange(from, to)) {
    const days = db.prepare(`SELECT d.* FROM days d JOIN lists l ON l.id = d.list_id WHERE l.area_id = ? AND d.date = ? ORDER BY l.sort, l.id`).all(areaId, date);
    out.push({
      date,
      rest: store.isRestDay(date, settings),
      days: days.map((d) => ({
        ...d,
        template: JSON.parse(d.template),
        entries: db.prepare('SELECT * FROM entries WHERE day_id = ? ORDER BY id').all(d.id),
        corrections: db.prepare('SELECT * FROM corrections WHERE day_id = ? ORDER BY id').all(d.id),
      })),
    });
  }
  return out;
}

function buildPdf({ area, from, to, data, version, generatedAt }) {
  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `HACCP ${area.name} ${from} bis ${to}`, Producer: `HACCP Add-on ${version}` } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  doc.fontSize(20).text(`HACCP-Dokumentation: ${area.name}`);
  doc.fontSize(11).fillColor('#444').text(`Zeitraum ${de(from)} bis ${de(to)}`).text(`Erstellt ${stamp(generatedAt)} · Add-on ${version}`).fillColor('#000').moveDown();

  const missing = data.filter((d) => !d.rest && !d.days.length).map((d) => de(d.date));
  const open = data.filter((d) => d.days.some((x) => x.status === 'open')).map((d) => de(d.date));
  const below = data.reduce((n, d) => n + d.days.reduce((m, day) => m + day.entries.filter((e) => { const f = day.template.fields.find((x) => x.id === e.field_id); return f && belowTarget(f, e); }).length, 0), 0);
  doc.fontSize(12).text('Übersicht', { underline: true });
  doc.fontSize(10)
    .text(`Tage mit Eintrag: ${data.filter((d) => d.days.length).length} · Ruhetage: ${data.filter((d) => d.rest).length}`)
    .text(`Nicht abgeschlossene Tage: ${open.length ? open.join(', ') : 'keine'}`)
    .text(`Tage ohne Dokumentation: ${missing.length ? missing.join(', ') : 'keine'}`)
    .text(`Werte unter Soll: ${below}`).moveDown();

  for (const d of data) {
    if (!d.days.length) continue;
    if (doc.y > 700) doc.addPage();
    const closed = d.days.every((x) => x.status === 'closed');
    doc.fontSize(13).text(`${de(d.date)}${d.rest ? ' (Ruhetag)' : ''}`, { underline: true });
    const first = d.days[0];
    doc.fontSize(9).fillColor(closed ? '#1b5e20' : '#b71c1c').text(closed ? `Abgeschlossen von ${first.closed_by} am ${stamp(first.closed_at)}` : 'NICHT ABGESCHLOSSEN').fillColor('#000');
    for (const day of d.days) {
      doc.moveDown(0.3).fontSize(11).text(day.template.list.name, { continued: false });
      for (const f of day.template.fields) {
        const es = day.entries.filter((e) => e.field_id === f.id);
        const soll = f.type === 'number' && f.config.target !== null && f.config.target !== undefined ? ` (Soll ${f.config.target}${f.config.unit ? ` ${f.config.unit}` : ''})` : '';
        doc.fontSize(9).fillColor('#444').text(f.label + soll).fillColor('#000');
        if (!es.length) { doc.text('    – kein Eintrag', { oblique: true }); continue; }
        const label = (e) => {
          if (f.type === 'checklist') return f.config.rows.find((r) => r.id === e.row_key)?.label || e.row_key;
          if (f.type === 'table') return `Zeile ${e.row_key.slice(-4)} / ${f.config.columns.find((c) => c.key === e.col)?.label || e.col}`;
          return e.row_key;
        };
        for (const e of es) doc.text(`    ${entryLine(f, e, label(e))}`);
      }
      if (day.corrections.length) {
        doc.moveDown(0.2).fontSize(10).fillColor('#b71c1c').text('Korrekturen');
        doc.fontSize(9).fillColor('#000');
        for (const c of day.corrections) {
          const f = day.template.fields.find((x) => x.id === c.field_id);
          doc.text(`    ${f?.label || c.field_id}${c.row_key ? ` / ${c.row_key}` : ''}: "${c.old_value ?? ''}" -> "${c.new_value ?? ''}" von ${c.by} am ${stamp(c.ts)}. Grund: ${c.reason}`);
        }
      }
    }
    doc.moveDown();
  }

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    doc.fontSize(8).fillColor('#777').text(`Seite ${i + 1} von ${range.count}`, 40, 800, { align: 'center', width: 515, lineBreak: false });
  }
  doc.end();
  return done;
}

module.exports = { buildPdf, collect, entryLine };
