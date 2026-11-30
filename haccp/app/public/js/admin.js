import { h, clear } from './dom.js';
import { api, auth, setAdminToken, download } from './api.js';
import { fmtTime } from './dom.js';

const TYPE_LABEL = {
  temp_manual: 'Temperatur manuell',
  temp_ha: 'Temperatur aus HA',
  choice: 'Auswahl',
  checklist: 'Checkliste (Matrix)',
  text: 'Freitext',
  table: 'Tabelle',
};
const COL_TYPES = { text: 'Text', number: 'Zahl', date: 'Datum', time: 'Uhrzeit', choice: 'Auswahl' };
const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const lines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);

let root;
let S = null;
let sub = 'listen';
let sel = { areaId: null, listId: null, editField: undefined };
let message = null;

export async function renderAdmin(el) {
  root = el;
  await draw();
}

async function draw() {
  clear(root);
  let a;
  try { a = await api('GET', 'admin/auth'); } catch (e) { root.append(h('div', { class: 'msg err' }, e.message)); return; }
  if (!a.loggedIn) return drawLogin(a.pinSet);
  try { S = await api('GET', 'admin/state'); } catch (e) {
    if (e.status === 401) { setAdminToken(''); return draw(); }
    root.append(h('div', { class: 'msg err' }, e.message));
    return;
  }
  if (!S.areas.find((x) => x.id === sel.areaId)) sel.areaId = S.areas[0]?.id ?? null;
  const areaLists = S.lists.filter((l) => l.area_id === sel.areaId);
  if (!areaLists.find((l) => l.id === sel.listId)) sel.listId = areaLists[0]?.id ?? null;

  const tabs = [['listen', 'Listen und Felder'], ['staff', 'Mitarbeiter'], ['settings', 'Einstellungen'], ['export', 'PDF und Export'], ['korr', 'Korrekturen']];
  root.append(
    h('div', { class: 'row' },
      tabs.map(([k, t]) => h('button', { class: `tab ${sub === k ? 'on' : ''}`, onClick: () => { sub = k; message = null; draw(); } }, t)),
      h('span', { class: 'grow' }),
      h('button', { onClick: async () => { await api('POST', 'admin/logout'); setAdminToken(''); draw(); } }, 'Abmelden')),
    message && h('div', { class: `msg ${message.err ? 'err' : ''}` }, message.text),
  );
  const view = h('div');
  root.append(view);
  if (sub === 'listen') drawLists(view);
  else if (sub === 'staff') drawStaff(view);
  else if (sub === 'settings') drawSettings(view);
  else if (sub === 'export') (await import('./admin-export.js')).drawExport(view, { S, api, download, notify });
  else if (sub === 'korr') (await import('./admin-export.js')).drawCorrections(view, { S, api, notify });
}

function notify(text, err = false) { message = { text, err }; draw(); }

async function act(fn, okText) {
  try { await fn(); message = okText ? { text: okText } : null; } catch (e) { message = { text: e.message, err: true }; }
  draw();
}

function drawLogin(pinSet) {
  const pin = h('input', { type: 'password', inputmode: 'numeric', placeholder: pinSet ? 'Admin-PIN' : 'Neue PIN (4 bis 12 Ziffern)', autocomplete: 'off' });
  const err = h('div', { class: 'msg err', hidden: true });
  const go = async () => {
    try {
      const r = await api('POST', pinSet ? 'admin/login' : 'admin/setup', { pin: pin.value });
      setAdminToken(r.token);
      draw();
    } catch (e) { err.hidden = false; err.textContent = e.message; }
  };
  pin.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  root.append(h('div', { class: 'card' },
    h('h2', null, pinSet ? 'Admin-Anmeldung' : 'Admin-PIN festlegen'),
    !pinSet && h('p', { class: 'muted' }, 'Es ist noch keine PIN gesetzt. Wer sie zuerst setzt, wird Admin.'),
    pin, err, h('div', { class: 'row' }, h('button', { class: 'pri', onClick: go }, pinSet ? 'Anmelden' : 'PIN speichern'))));
}

function textPrompt(label, value = '') {
  const v = window.prompt(label, value);
  return v === null ? null : v.trim();
}

function drawLists(view) {
  const areaLists = S.lists.filter((l) => l.area_id === sel.areaId);
  const list = S.lists.find((l) => l.id === sel.listId);

  view.append(h('div', { class: 'card' },
    h('h3', null, 'Bereiche'),
    h('div', { class: 'row' },
      S.areas.map((a) => h('button', { class: `tab ${a.id === sel.areaId ? 'on' : ''}`, onClick: () => { sel.areaId = a.id; sel.listId = null; sel.editField = undefined; draw(); } }, a.name + (a.active ? '' : ' (inaktiv)'))),
      h('button', { onClick: () => { const n = textPrompt('Name des neuen Bereichs'); if (n) act(() => api('POST', 'admin/areas', { name: n })); } }, '+ Bereich')),
    sel.areaId && h('div', { class: 'row' },
      h('button', { class: 'small', onClick: () => { const a = S.areas.find((x) => x.id === sel.areaId); const n = textPrompt('Neuer Name', a.name); if (n) act(() => api('PATCH', `admin/areas/${a.id}`, { name: n })); } }, 'Umbenennen'),
      h('button', { class: 'small', onClick: () => { const a = S.areas.find((x) => x.id === sel.areaId); act(() => api('PATCH', `admin/areas/${a.id}`, { active: !a.active })); } }, S.areas.find((x) => x.id === sel.areaId)?.active ? 'Deaktivieren' : 'Aktivieren'),
      h('button', { class: 'small', onClick: () => moveArea(-1) }, '↑'), h('button', { class: 'small', onClick: () => moveArea(1) }, '↓'))));

  if (!sel.areaId) { view.append(h('div', { class: 'msg' }, 'Lege zuerst einen Bereich an.')); return; }

  view.append(h('div', { class: 'card' },
    h('h3', null, 'Listen'),
    areaLists.map((l) => h('div', { class: 'row' },
      h('button', { class: `tab grow ${l.id === sel.listId ? 'on' : ''}`, onClick: () => { sel.listId = l.id; sel.editField = undefined; draw(); } }, l.name + (l.active ? '' : ' (inaktiv)')),
      h('button', { class: 'small', onClick: () => { const n = textPrompt('Neuer Name', l.name); if (n) act(() => api('PATCH', `admin/lists/${l.id}`, { name: n })); } }, 'Umbenennen'),
      h('button', { class: 'small', onClick: () => act(() => api('POST', `admin/lists/${l.id}/copy`), 'Liste kopiert') }, 'Kopieren'),
      h('button', { class: 'small', onClick: () => act(() => api('PATCH', `admin/lists/${l.id}`, { active: !l.active })) }, l.active ? 'Deaktivieren' : 'Aktivieren'),
      h('button', { class: 'small', onClick: () => moveList(l.id, -1) }, '↑'), h('button', { class: 'small', onClick: () => moveList(l.id, 1) }, '↓'))),
    h('button', { onClick: () => { const n = textPrompt('Name der neuen Liste'); if (n) act(() => api('POST', 'admin/lists', { areaId: sel.areaId, name: n })); } }, '+ Liste'),
    h('p', { class: 'muted' }, 'Änderungen an Listen und Feldern gelten ab dem nächsten Tag. Heute läuft mit dem bisherigen Stand (außer "Heute neu aufbauen" in der Tagesliste).')));

  if (!list) return;
  view.append(h('div', { class: 'card' },
    h('h3', null, `Felder in "${list.name}"`),
    list.fields.length === 0 && h('p', { class: 'muted' }, 'Noch keine Felder.'),
    list.fields.map((f) => h('div', { class: 'row' },
      h('div', { class: 'grow' }, h('strong', null, f.label), ' ', h('span', { class: 'badge' }, TYPE_LABEL[f.type]), f.required ? h('span', { class: 'badge ok' }, 'Pflicht') : null, f.active ? null : h('span', { class: 'badge warn' }, 'inaktiv')),
      h('button', { class: 'small', onClick: () => { sel.editField = f; draw(); } }, 'Bearbeiten'),
      h('button', { class: 'small', onClick: () => act(() => api('PATCH', `admin/fields/${f.id}`, { active: !f.active })) }, f.active ? 'Deaktivieren' : 'Aktivieren'),
      h('button', { class: 'small', onClick: () => moveField(list, f.id, -1) }, '↑'), h('button', { class: 'small', onClick: () => moveField(list, f.id, 1) }, '↓'))),
    h('button', { class: 'pri', onClick: () => { sel.editField = null; draw(); } }, '+ Feld')));

  if (sel.editField !== undefined) view.append(fieldForm(list, sel.editField));
}

function swap(ids, id, dir) {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  return ids;
}
function moveArea(dir) { const ids = swap(S.areas.map((a) => a.id), sel.areaId, dir); if (ids) act(() => api('POST', 'admin/areas/order', { ids })); }
function moveList(id, dir) { const ids = swap(S.lists.filter((l) => l.area_id === sel.areaId).map((l) => l.id), id, dir); if (ids) act(() => api('POST', 'admin/lists/order', { areaId: sel.areaId, ids })); }
function moveField(list, id, dir) { const ids = swap(list.fields.map((f) => f.id), id, dir); if (ids) act(() => api('POST', 'admin/fields/order', { listId: list.id, ids })); }

function fieldForm(list, field) {
  const editing = Boolean(field);
  const c = field?.config || {};
  const type = h('select', { disabled: editing }, Object.entries(TYPE_LABEL).map(([k, t]) => h('option', { value: k, selected: field?.type === k }, t)));
  const label = h('input', { value: field?.label || '' });
  const required = h('input', { type: 'checkbox', checked: field ? Boolean(field.required) : true });
  const cfg = h('div');
  const err = h('div', { class: 'msg err', hidden: true });
  let get = () => ({});

  const num = (v) => h('input', { type: 'text', inputmode: 'decimal', value: v ?? '' });
  const build = () => {
    clear(cfg);
    const t = type.value;
    if (t === 'temp_manual' || t === 'temp_ha') {
      const min = num(c.min); const max = num(c.max); const unit = h('input', { value: c.unit || '°C' });
      cfg.append(h('div', { class: 'row' }, h('div', { class: 'grow' }, h('label', { class: 'f' }, 'Min'), min), h('div', { class: 'grow' }, h('label', { class: 'f' }, 'Max'), max), h('div', { class: 'grow' }, h('label', { class: 'f' }, 'Einheit'), unit)));
      get = () => ({ min: min.value.replace(',', '.'), max: max.value.replace(',', '.'), unit: unit.value });
      if (t === 'temp_ha') {
        const sensor = h('input', { value: c.sensor || '', placeholder: 'sensor.…' });
        const times = h('input', { value: (c.times || ['08:00', '15:00']).join(', '), placeholder: '08:00, 15:00' });
        const results = h('div');
        const search = async () => {
          clear(results);
          try {
            const r = await api('GET', `admin/sensors?q=${encodeURIComponent(sensor.value)}`);
            results.append(...r.map((s) => h('div', { class: 'row' },
              h('button', { class: 'small', onClick: () => { sensor.value = s.entity_id; clear(results); } }, 'Wählen'),
              h('span', { class: 'grow' }, `${s.name} (${s.entity_id})`), h('strong', null, `${s.state} ${s.unit}`))));
            if (!r.length) results.append(h('p', { class: 'muted' }, 'Nichts gefunden'));
          } catch (e) { results.append(h('div', { class: 'msg err' }, e.message)); }
        };
        cfg.append(h('label', { class: 'f' }, 'Sensor'), h('div', { class: 'row' }, h('div', { class: 'grow' }, sensor), h('button', { onClick: search }, 'Suchen')), results,
          h('label', { class: 'f' }, 'Messzeiten (HH:MM, durch Komma getrennt)'), times);
        const base = get;
        get = () => ({ ...base(), sensor: sensor.value, times: times.value.split(',').map((x) => x.trim()).filter(Boolean) });
      }
    } else if (t === 'choice') {
      const opts = h('textarea', null, (c.options || []).join('\n'));
      const dev = h('textarea', null, (c.deviation || []).join('\n'));
      cfg.append(h('label', { class: 'f' }, 'Antworten (eine pro Zeile)'), opts, h('label', { class: 'f' }, 'Als Abweichung zählen (eine pro Zeile, wie oben geschrieben)'), dev);
      get = () => ({ options: lines(opts.value), deviation: lines(dev.value) });
    } else if (t === 'checklist') {
      const rows = h('textarea', null, (c.rows || []).map((r) => r.label).join('\n'));
      const ans = h('textarea', null, (c.answers || ['Erledigt', 'Nicht erledigt']).join('\n'));
      const dev = h('textarea', null, (c.deviation || ['Nicht erledigt']).join('\n'));
      cfg.append(h('label', { class: 'f' }, 'Zeilen (eine pro Zeile)'), rows, h('label', { class: 'f' }, 'Antworten (eine pro Zeile)'), ans, h('label', { class: 'f' }, 'Als Abweichung zählen'), dev);
      get = () => {
        const old = c.rows || [];
        return { rows: lines(rows.value).map((l) => ({ id: old.find((r) => r.label === l)?.id, label: l })), answers: lines(ans.value), deviation: lines(dev.value) };
      };
    } else if (t === 'text') {
      const hint = h('input', { value: c.hint || '' });
      cfg.append(h('label', { class: 'f' }, 'Hinweistext'), hint);
      get = () => ({ hint: hint.value });
    } else if (t === 'table') {
      const cols = h('textarea', null, (c.columns || []).map((x) => `${x.label} | ${x.type}${x.options ? ` | ${x.options.join(', ')}` : ''}`).join('\n'));
      cfg.append(h('label', { class: 'f' }, `Spalten (je Zeile: Name | Typ | Antworten) mit Typ aus: ${Object.keys(COL_TYPES).join(', ')}`), cols);
      get = () => {
        const old = c.columns || [];
        return { columns: lines(cols.value).map((l, i) => {
          const [lab, typ, opts] = l.split('|').map((x) => x.trim());
          return { key: old.find((o) => o.label === lab)?.key || `c${Date.now().toString(36)}${i}`, label: lab, type: typ || 'text', options: opts ? opts.split(',').map((x) => x.trim()).filter(Boolean) : undefined };
        }) };
      };
    }
  };
  type.addEventListener('change', build);
  build();

  const save = async () => {
    const body = { label: label.value, required: required.checked, config: get() };
    try {
      if (editing) await api('PATCH', `admin/fields/${field.id}`, body);
      else await api('POST', 'admin/fields', { ...body, listId: list.id, type: type.value });
      sel.editField = undefined;
      message = { text: 'Feld gespeichert' };
      draw();
    } catch (e) { err.hidden = false; err.textContent = e.message; }
  };
  return h('div', { class: 'card' },
    h('h3', null, editing ? 'Feld bearbeiten' : 'Neues Feld'),
    h('label', { class: 'f' }, 'Typ'), type, h('label', { class: 'f' }, 'Bezeichnung'), label,
    h('label', { class: 'f' }, required, ' Pflichtfeld'), cfg, err,
    h('div', { class: 'row' }, h('button', { class: 'pri', onClick: save }, 'Speichern'), h('button', { onClick: () => { sel.editField = undefined; draw(); } }, 'Abbrechen')));
}

function drawStaff(view) {
  view.append(h('div', { class: 'card' },
    h('h3', null, 'Mitarbeiter'),
    S.staff.map((s) => h('div', { class: 'row' },
      h('span', { class: 'grow' }, s.name, ' ', s.active ? null : h('span', { class: 'badge warn' }, 'inaktiv')),
      h('button', { class: 'small', onClick: () => { const n = textPrompt('Neuer Name', s.name); if (n) act(() => api('PATCH', `admin/staff/${s.id}`, { name: n })); } }, 'Umbenennen'),
      h('button', { class: 'small', onClick: () => act(() => api('PATCH', `admin/staff/${s.id}`, { active: !s.active })) }, s.active ? 'Deaktivieren' : 'Aktivieren'))),
    h('button', { class: 'pri', onClick: () => { const n = textPrompt('Name'); if (n) act(() => api('POST', 'admin/staff', { name: n })); } }, '+ Mitarbeiter')));
}

function drawSettings(view) {
  const st = S.settings;
  const change = h('input', { type: 'time', value: st.changeover });
  const wd = WEEKDAYS.map((n, i) => ({ n, i, box: h('input', { type: 'checkbox', checked: st.restWeekdays.includes(i) }) }));
  const dates = h('textarea', null, st.restDates.join('\n'));
  const pin = h('input', { type: 'password', inputmode: 'numeric', placeholder: 'Neue PIN', autocomplete: 'off' });
  view.append(
    h('div', { class: 'card' },
      h('h3', null, 'Tageswechsel'),
      h('p', { class: 'muted' }, 'Eingaben vor dieser Uhrzeit zählen noch zum Vortag.'), change,
      h('h3', null, 'Ruhetage'),
      h('div', { class: 'row' }, wd.map((w) => h('label', null, w.box, ' ', w.n))),
      h('label', { class: 'f' }, 'Einzelne Ruhetage (JJJJ-MM-TT, einer pro Zeile)'), dates,
      h('div', { class: 'row' }, h('button', { class: 'pri', onClick: () => act(() => api('PATCH', 'admin/settings', {
        changeover: change.value, restWeekdays: wd.filter((w) => w.box.checked).map((w) => w.i), restDates: lines(dates.value),
      }), 'Gespeichert') }, 'Speichern'))),
    h('div', { class: 'card' },
      h('h3', null, 'Admin-PIN ändern'), pin,
      h('div', { class: 'row' }, h('button', { onClick: () => act(() => api('POST', 'admin/pin', { pin: pin.value }), 'PIN geändert') }, 'PIN ändern'))),
    h('p', { class: 'muted' }, `Heutiger Tag laut Tageswechsel: ${S.today}`),
  );
}

export { fmtTime, auth };
