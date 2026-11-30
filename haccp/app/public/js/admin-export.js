import { h, fmtDate, fmtTime } from './dom.js';

export async function drawExport(view, ctx) {
  const { S, api, download, notify } = ctx;
  const redraw = () => { view.replaceChildren(); drawExport(view, ctx); };
  const today = S.today;
  const areaSel = h('select', {}, S.areas.map((a) => h('option', { value: a.id }, a.name)));
  const from = h('input', { type: 'date', value: `${today.slice(0, 8)}01` });
  const to = h('input', { type: 'date', value: today });
  const msg = h('div');
  const make = h('button', { class: 'pri', onClick: async () => {
    msg.replaceChildren(h('div', { class: 'msg' }, 'PDF wird erstellt …'));
    try { await api('POST', 'admin/exports', { areaId: Number(areaSel.value), from: from.value, to: to.value }); redraw(); } catch (e) { msg.replaceChildren(h('div', { class: 'msg err' }, e.message)); }
  } }, 'PDF erstellen');

  const nas = h('input', { type: 'checkbox', checked: Boolean(S.settings.nasEnabled) });
  nas.addEventListener('change', async () => {
    try { S.settings = await api('PATCH', 'admin/settings', { nasEnabled: nas.checked }); } catch (e) { notify(e.message); }
  });
  const nasMsg = h('span', { class: 'muted' });
  const check = h('button', { class: 'small', onClick: async () => {
    const r = await api('GET', 'admin/nas/check');
    nasMsg.textContent = r.message;
    nasMsg.className = r.ok ? 'badge ok' : 'badge bad';
  } }, 'Ziel prüfen');

  view.append(
    h('div', { class: 'card' }, h('h3', {}, 'Zwischenexport'),
      h('div', { class: 'row' }, areaSel, from, to, make), msg,
      h('p', { class: 'muted' }, 'Am Monatsersten wird der Vormonat je Bereich automatisch exportiert (auch nachgeholt, wenn das Add-on gestoppt war).')),
    h('div', { class: 'card' }, h('h3', {}, 'NAS-Export (optional)'),
      h('label', { class: 'row' }, nas, ' Exporte zusätzlich nach /share/haccp/JJJJ/MM/ kopieren'),
      h('p', { class: 'muted' }, 'Der Zielordner braucht eine leere Datei namens .haccp-ziel. Vorhandene Dateien werden nie überschrieben (es entsteht _v2). Fehlgeschlagene Kopien werden stündlich erneut versucht; die PDFs bleiben immer hier herunterladbar.'),
      h('div', { class: 'row' }, check, nasMsg)));

  let rows = [];
  try { rows = await api('GET', 'admin/exports'); } catch (e) { view.append(h('div', { class: 'msg err' }, e.message)); }
  view.append(h('div', { class: 'card' }, h('h3', {}, 'Erstellte Exporte'),
    rows.length ? h('table', {},
      h('thead', {}, h('tr', {}, ['Bereich', 'Zeitraum', 'Art', 'Erstellt', 'NAS', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.map((r) => h('tr', {},
        h('td', {}, r.area || ''), h('td', {}, `${fmtDate(r.date_from)} bis ${fmtDate(r.date_to)}`), h('td', {}, r.kind === 'monat' ? 'Monat' : 'Zwischen'), h('td', {}, fmtTime(r.created_at)),
        h('td', {}, r.nas_status === 'ok' ? h('span', { class: 'badge ok' }, r.nas_path) : r.nas_status === 'fehler' ? h('span', { class: 'badge bad', title: r.error || '' }, 'Fehler') : h('span', { class: 'muted' }, 'aus')),
        h('td', {}, h('button', { class: 'small', onClick: () => download(`admin/exports/${r.id}/download`, r.file).catch((e) => notify(e.message)) }, 'Download'),
          r.nas_status !== 'ok' && S.settings.nasEnabled ? h('button', { class: 'small', onClick: async () => { await api('POST', `admin/exports/${r.id}/nas`); redraw(); } }, 'Zum NAS') : null))))) : h('p', { class: 'muted' }, 'Noch keine Exporte.')));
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
