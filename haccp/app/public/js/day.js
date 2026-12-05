import { h, clear, fmtDate, fmtTime, add } from './dom.js';
import { api, auth } from './api.js';
import { enqueue, flush, onSync, pending } from './queue.js';

let unsub = null;

function syncBadge(state) {
  const el = document.getElementById('sync');
  if (!el) return;
  const n = pending();
  if (state && state.error) { el.textContent = `Nicht gespeichert: ${state.error}`; el.className = 'badge bad'; return; }
  if (n) { el.textContent = state === 'offline' ? `${n} wartet (offline)` : `${n} wartet`; el.className = 'badge warn'; return; }
  el.textContent = 'gespeichert';
  el.className = 'badge ok';
}

export async function renderDay(view, area, who, date) {
  if (unsub) unsub();
  unsub = onSync((s) => syncBadge(s));
  syncBadge();
  clear(view);
  let data;
  let ov = { overdue: [], missing: [] };
  try {
    [data, ov] = await Promise.all([api('GET', `day?areaId=${area.id}${date ? `&date=${date}` : ''}`), api('GET', `overview?areaId=${area.id}`)]);
  } catch (e) {
    add(view, h('div', { class: 'msg err' }, `Fehler: ${e.message}`));
    return;
  }
  const reload = (d) => renderDay(view, area, who, d === undefined ? date : d);
  const closed = data.status === 'closed';

  const other = [...new Set([...ov.overdue, ...ov.missing])].filter((d) => d !== data.date);
  if (other.length) {
    add(view, h('div', { class: 'msg warn' },
      h('strong', {}, 'Offene Tage: '),
      other.map((d) => h('button', { class: 'small', onClick: () => reload(d) }, fmtDate(d)))));
  }
  if (data.date !== data.today) {
    add(view, h('div', { class: 'msg' }, `Tag ${fmtDate(data.date)} (Nachtrag, Einträge werden mit echter Uhrzeit vermerkt) `,
      h('button', { class: 'small', onClick: () => reload(null) }, 'Zu heute')));
  }
  if (data.rest) add(view, h('div', { class: 'msg' }, 'Ruhetag: nichts erforderlich, Einträge sind trotzdem möglich.'));

  const pct = data.progress.total ? Math.round((data.progress.done / data.progress.total) * 100) : 0;
  add(view, h('div', { class: 'card' },
    h('h2', {}, `${data.area.name} · ${fmtDate(data.date)}`),
    h('div', { class: 'progress' }, h('div', { style: `width:${pct}%` })),
    h('p', { class: 'muted' }, `${data.progress.done} von ${data.progress.total} erledigt`),
    closed ? h('p', { class: 'badge ok' }, `Abgeschlossen von ${data.closedBy} am ${fmtTime(data.closedAt)}`) : null));

  if (!data.lists.length) add(view, h('div', { class: 'msg' }, 'Für diesen Bereich gibt es noch kein aktives Modul.'));

  for (const l of data.lists) add(view, drawList(l, data, who, closed, reload));

  if (!closed && data.lists.length) {
    const msg = h('div');
    add(view, h('div', { class: 'card' },
      h('button', { class: 'pri', onClick: async () => {
        await flush();
        clear(msg);
        if (!who()) { add(msg, h('div', { class: 'msg err' }, 'Bitte oben den eigenen Namen wählen.')); return; }
        try {
          await api('POST', 'day/close', { areaId: area.id, date: data.date, by: who() });
          reload();
        } catch (e) {
          add(msg, h('div', { class: 'msg err' }, e.message), e.missing ? h('ul', {}, e.missing.map((m) => h('li', {}, m))) : null);
        }
      } }, 'Tag abschließen'),
      data.date === data.today ? h('button', { onClick: async () => {
        if (!who()) { msg.replaceChildren(h('div', { class: 'msg err' }, 'Bitte oben den eigenen Namen wählen.')); return; }
        await api('POST', 'day/rebuild', { areaId: area.id, by: who() });
        reload();
      } }, 'Heute neu aufbauen') : null,
      msg));
  }
}

function drawList(l, data, who, closed, reload) {
  const card = h('div', { class: 'card' }, h('h3', {}, l.template.list.name, ' ', h('span', { class: 'muted' }, `${l.progress.done} von ${l.progress.total}`)));
  const dayId = l.day.id;
  const get = (fieldId, rowKey = '', col = '') => l.entries.find((e) => e.field_id === fieldId && e.row_key === rowKey && e.col === col);

  const save = (patch) => {
    if (!who()) { alert('Bitte oben den eigenen Namen wählen.'); return false; }
    enqueue({ dayId, by: who(), rowKey: '', col: '', ...patch });
    return true;
  };

  const actionBox = (f, rowKey, entry) => {
    const need = entry && (entry.deviation || (f.type === 'number' && f.config.requireAction && entry.below));
    if (!need) return null;
    const ta = h('textarea', { placeholder: 'Korrekturmaßnahme (Pflicht)', rows: '2', disabled: closed }, entry.action || '');
    if (!closed) ta.addEventListener('change', () => save({ fieldId: f.id, rowKey, action: ta.value }));
    return h('div', { class: 'msg err' }, h('strong', {}, 'Abweichung. '), ta);
  };

  const meta = (e) => (e ? h('span', { class: 'muted small' }, ` ${e.by || ''} ${fmtTime(e.ts)}${e.late ? ' · Nachtrag' : ''}${e.source === 'ha' ? ' · automatisch' : ''}`) : null);
  const corr = (f, rowKey, col, e) => (closed && auth.token ? h('button', { class: 'small', onClick: async () => {
    const value = prompt(`Neuer Wert für "${f.label}"`, e ? e.value : '');
    if (value === null) return;
    const reason = prompt('Begründung der Korrektur (Pflicht)');
    if (!reason) return;
    try { await api('POST', 'admin/corrections', { dayId, fieldId: f.id, rowKey, col, value, reason }); reload(); } catch (err) { alert(err.message); }
  } }, 'Korrigieren') : null);

  const answers = (f, rowKey, options, devs) => {
    const e = get(f.id, rowKey);
    return h('div', { class: 'answers' }, options.map((o) => h('button', {
      class: `${e && e.value === o ? 'sel' : ''} ${devs.includes(o) ? 'dev' : ''}`, disabled: closed,
      onClick: () => { if (save({ fieldId: f.id, rowKey, value: o })) setTimeout(() => reload(), 400); },
    }, o)));
  };

  for (const f of l.template.fields) {
    const own = l.entries.filter((e) => e.field_id === f.id);
    const state = own.some((e) => e.deviation) ? ' dev' : own.some((e) => e.value !== null && e.value !== '') ? ' done' : '';
    const box = h('div', { class: 'fcard' + state }, h('div', { class: 'label' }, f.label, f.required ? h('span', { class: 'req' }, ' *') : null));
    if (f.type === 'temp_manual') {
      const e = get(f.id);
      const inp = h('input', { class: 'num', type: 'text', inputmode: 'decimal', placeholder: f.config.unit, value: e ? e.value : '', disabled: closed });
      if (!closed) inp.addEventListener('change', () => { if (save({ fieldId: f.id, value: inp.value })) setTimeout(() => reload(), 400); });
      add(box, inp, h('span', { class: 'muted small' }, f.config.min !== null || f.config.max !== null ? ` Soll ${f.config.min ?? '…'} bis ${f.config.max ?? '…'} ${f.config.unit}` : ''), meta(e), actionBox(f, '', e), corr(f, '', '', e));
    } else if (f.type === 'number') {
      const e = get(f.id);
      const target = f.config.target;
      const unit = f.config.unit ? ' ' + f.config.unit : '';
      const isBelow = (v) => { const n = Number(String(v).replace(',', '.')); return target !== null && target !== undefined && String(v).trim() !== '' && !Number.isNaN(n) && n < target; };
      const inp = h('input', { class: 'num' + (e && e.below ? ' below' : ''), type: 'text', inputmode: 'decimal', placeholder: f.config.unit, value: e ? e.value : '', disabled: closed });
      const remark = h('input', { type: 'text', placeholder: 'Bemerkung (optional)', value: e && e.comment ? e.comment : '', disabled: closed });
      inp.addEventListener('input', () => inp.classList.toggle('below', isBelow(inp.value)));
      if (!closed) {
        inp.addEventListener('change', () => { if (save({ fieldId: f.id, value: inp.value, ...(remark.value.trim() ? { comment: remark.value } : {}) })) setTimeout(() => reload(), 400); });
        remark.addEventListener('change', () => { if ((e || inp.value.trim()) && save({ fieldId: f.id, comment: remark.value })) setTimeout(() => reload(), 400); });
      }
      add(box, h('div', { class: 'row' }, inp, target !== null && target !== undefined ? h('span', { class: 'muted' }, 'Soll ' + target + unit) : null, e && e.below ? h('span', { class: 'badge bad' }, 'unter Soll') : null), meta(e), remark, actionBox(f, '', e), corr(f, '', '', e));
    } else if (f.type === 'temp_ha') {
      for (const t of f.config.times) {
        const e = get(f.id, t);
        const ok = e && e.status === 'ok' && e.value !== null && e.value !== '';
        const row = h('div', { class: 'row' }, h('span', {}, `${t} Uhr: `), h('strong', {}, ok ? `${e.value} ${f.config.unit}` : (e ? 'Ausfall' : 'offen')), meta(e));
        if (!closed && !ok) {
          add(row, h('button', { class: 'small', onClick: async () => {
            if (!who()) { alert('Bitte oben den eigenen Namen wählen.'); return; }
            try { await api('POST', 'day/measure', { dayId, fieldId: f.id, rowKey: t, by: who() }); reload(); } catch (err) { alert(err.message); }
          } }, 'Jetzt abrufen'));
          const man = h('input', { class: 'num', type: 'text', inputmode: 'decimal', placeholder: 'manuell' });
          man.addEventListener('change', () => { if (save({ fieldId: f.id, rowKey: t, value: man.value })) setTimeout(() => reload(), 400); });
          add(row, man);
        }
        if (ok && !closed) {
          const c = h('input', { type: 'text', placeholder: 'Kommentar', value: e.comment || '' });
          c.addEventListener('change', () => save({ fieldId: f.id, rowKey: t, comment: c.value }));
          add(row, c);
        } else if (e && e.comment) add(row, h('span', { class: 'muted small' }, e.comment));
        add(row, actionBox(f, t, e), corr(f, t, '', e));
        add(box, row);
      }
    } else if (f.type === 'choice') {
      const e = get(f.id);
      add(box, answers(f, '', f.config.options, f.config.deviation), meta(e), actionBox(f, '', e), corr(f, '', '', e));
    } else if (f.type === 'checklist') {
      for (const r of f.config.rows) {
        const e = get(f.id, r.id);
        add(box, h('div', { class: 'row' }, h('div', {}, r.label, meta(e)), answers(f, r.id, f.config.answers, f.config.deviation), actionBox(f, r.id, e), corr(f, r.id, '', e)));
      }
    } else if (f.type === 'text') {
      const e = get(f.id);
      const ta = h('textarea', { rows: '3', placeholder: f.config.hint || '', disabled: closed }, e ? e.value : '');
      if (!closed) ta.addEventListener('change', () => save({ fieldId: f.id, value: ta.value }));
      add(box, ta, meta(e), corr(f, '', '', e));
    } else if (f.type === 'table') {
      add(box, drawTable(f, l, closed, save, who, reload));
    }
    add(card, box);
  }
  return card;
}

function drawTable(f, l, closed, save, who, reload) {
  const rows = [...new Set(l.entries.filter((e) => e.field_id === f.id).map((e) => e.row_key))];
  const cols = f.config.columns;
  const tbody = h('tbody');
  const cell = (rowKey, col) => {
    const e = l.entries.find((x) => x.field_id === f.id && x.row_key === rowKey && x.col === col.key);
    const common = { disabled: closed };
    let el;
    if (col.type === 'choice') {
      el = h('select', common, h('option', { value: '' }, '–'), col.options.map((o) => h('option', { value: o, selected: e && e.value === o }, o)));
    } else {
      const type = { number: 'text', date: 'date', time: 'time', text: 'text' }[col.type];
      el = h('input', { ...common, type, inputmode: col.type === 'number' ? 'decimal' : undefined, value: e ? e.value : '' });
    }
    el.addEventListener('change', () => save({ fieldId: f.id, rowKey, col: col.key, value: el.value }));
    return h('td', {}, el);
  };
  const addRow = (key) => add(tbody, h('tr', {}, cols.map((c) => cell(key, c))));
  rows.forEach(addRow);
  return h('div', {}, h('table', {}, h('thead', {}, h('tr', {}, cols.map((c) => h('th', {}, c.label)))), tbody),
    closed ? null : h('button', { class: 'small', onClick: () => addRow(`z${Date.now().toString(36)}`) }, 'Zeile hinzufügen'));
}
