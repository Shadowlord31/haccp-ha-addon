import { h, clear, add } from './dom.js';

export const COL_TYPES = { text: 'Text', number: 'Zahl', date: 'Datum', time: 'Uhrzeit', choice: 'Auswahl' };

// Eingabezeilen mit Verschieben, Löschen und "+"-Knopf. `cells(item, rerender)` liefert die Felder einer Zeile.
export function rowEditor(items, cells, addLabel, blank) {
  const el = h('div', { class: 'rows' });
  const draw = () => {
    clear(el);
    items.forEach((item, i) => {
      const move = (d) => { const j = i + d; if (j < 0 || j >= items.length) return; [items[i], items[j]] = [items[j], items[i]]; draw(); };
      add(el, h('div', { class: 'edit-row' },
        add(h('div', { class: 'cells' }), cells(item, draw)),
        h('button', { class: 'small', title: 'Nach oben', disabled: i === 0, onClick: () => move(-1) }, '↑'),
        h('button', { class: 'small', title: 'Nach unten', disabled: i === items.length - 1, onClick: () => move(1) }, '↓'),
        h('button', { class: 'small danger', title: 'Löschen', onClick: () => { items.splice(i, 1); draw(); } }, '✕')));
    });
    add(el, h('button', { class: 'small', onClick: () => { items.push(blank()); draw(); } }, addLabel));
  };
  draw();
  return el;
}

export function answerEditor(answers, deviation, withDeviation = true) {
  const items = answers.map((text) => ({ text, dev: deviation.includes(text) }));
  const el = rowEditor(items, (it) => [
    h('input', { value: it.text, placeholder: 'Antwort', onInput: (e) => { it.text = e.target.value; } }),
    withDeviation ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: it.dev, onChange: (e) => { it.dev = e.target.checked; } }), ' Abweichung') : null,
  ], '+ Antwort', () => ({ text: '', dev: false }));
  const get = () => {
    const used = items.map((i) => ({ ...i, text: i.text.trim() })).filter((i) => i.text);
    return { answers: used.map((i) => i.text), deviation: used.filter((i) => i.dev).map((i) => i.text) };
  };
  return { el, get };
}

export function rowsEditor(rows) {
  const items = rows.map((r) => ({ id: r.id, label: r.label }));
  const el = rowEditor(items, (it) => [h('input', { value: it.label, placeholder: 'Zeile', onInput: (e) => { it.label = e.target.value; } })], '+ Zeile', () => ({ id: undefined, label: '' }));
  return { el, get: () => items.map((i) => ({ id: i.id, label: i.label.trim() })).filter((i) => i.label) };
}

export function columnsEditor(columns) {
  const items = columns.map((c) => ({ key: c.key, label: c.label, type: c.type, options: [...(c.options || [])] }));
  const stamp = Date.now().toString(36);
  const el = rowEditor(items, (it, redraw) => {
    const sel = h('select', { onChange: (e) => { it.type = e.target.value; redraw(); } },
      Object.entries(COL_TYPES).map(([k, t]) => h('option', { value: k, selected: it.type === k }, t)));
    const out = [h('input', { value: it.label, placeholder: 'Name', onInput: (e) => { it.label = e.target.value; } }), sel];
    if (it.type === 'choice') {
      const ans = answerEditor(it.options, [], false);
      const sync = () => { it.options = ans.get().answers; };
      ans.el.addEventListener('input', sync);
      ans.el.addEventListener('click', () => setTimeout(sync));
      out.push(ans.el);
    }
    return out;
  }, '+ Spalte', () => ({ key: undefined, label: '', type: 'text', options: [] }));
  const get = () => items.filter((i) => i.label.trim()).map((i, n) => ({
    key: i.key || `c${stamp}${n}`, label: i.label.trim(), type: i.type, options: i.type === 'choice' ? i.options : undefined,
  }));
  return { el, get };
}

export function valuesEditor(values, { type = 'text', placeholder = '', addLabel = '+ Eintrag', blank = '' } = {}) {
  const items = values.map((value) => ({ value }));
  const el = rowEditor(items, (it) => [h('input', { type, value: it.value, placeholder, onInput: (e) => { it.value = e.target.value; } })], addLabel, () => ({ value: blank }));
  return { el, get: () => items.map((i) => String(i.value).trim()).filter(Boolean) };
}
