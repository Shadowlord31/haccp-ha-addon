import { h, fmtDate, fmtTime } from './dom.js';

export function drawExport(view) {
  view.append(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'PDF-Export folgt in einer späteren Phase.')));
}

export async function drawCorrections(view, ctx) {
  const rows = await ctx.api('GET', 'admin/corrections');
  view.append(h('div', { class: 'card' },
    h('h3', {}, 'Korrekturen'),
    h('p', { class: 'muted' }, 'Korrigiert wird in der Tagesliste eines abgeschlossenen Tages (Schaltfläche "Korrigieren", nur mit Admin-Anmeldung). Hier stehen alle bisherigen Korrekturen.'),
    rows.length ? h('table', {},
      h('thead', {}, h('tr', {}, ['Tag', 'Liste', 'Feld', 'Alt', 'Neu', 'Von', 'Zeit', 'Grund'].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, [fmtDate(r.date), r.list, [r.field, r.row, r.col].filter(Boolean).join(' / '), r.old ?? '', r.new ?? '', r.by, fmtTime(r.ts), r.reason].map((t) => h('td', {}, t)))))) : h('p', { class: 'muted' }, 'Noch keine Korrekturen.')));
}
