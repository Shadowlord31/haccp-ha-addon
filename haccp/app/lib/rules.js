const FIELD_TYPES = ['temp_manual', 'temp_ha', 'number', 'choice', 'checklist', 'text', 'table'];
const COLUMN_TYPES = ['text', 'number', 'date', 'time', 'choice'];

const numOrNull = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
const strList = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : []);

function normalizeConfig(type, raw = {}) {
  if (!FIELD_TYPES.includes(type)) throw new Error('Unbekannter Feldtyp');
  const cfg = {};
  if (type === 'temp_manual' || type === 'temp_ha') {
    cfg.min = numOrNull(raw.min);
    cfg.max = numOrNull(raw.max);
    cfg.unit = String(raw.unit || '°C').slice(0, 10);
  }
  if (type === 'number') {
    cfg.unit = String(raw.unit ?? '').trim().slice(0, 10);
    cfg.target = numOrNull(typeof raw.target === 'string' ? raw.target.replace(',', '.') : raw.target);
    cfg.requireAction = raw.requireAction === true;
  }
  if (type === 'temp_ha') {
    cfg.sensor = String(raw.sensor || '').trim();
    cfg.times = strList(raw.times);
    if (!cfg.sensor) throw new Error('Sensor fehlt');
    if (!cfg.times.every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new Error('Messzeiten im Format HH:MM angeben');
    cfg.times = [...new Set(cfg.times)].sort();
  }
  if (type === 'choice') {
    cfg.options = strList(raw.options);
    cfg.deviation = strList(raw.deviation).filter((d) => cfg.options.includes(d));
    if (cfg.options.length < 2) throw new Error('Mindestens zwei Antworten angeben');
  }
  if (type === 'checklist') {
    cfg.answers = strList(raw.answers);
    cfg.deviation = strList(raw.deviation).filter((d) => cfg.answers.includes(d));
    if (cfg.answers.length < 2) throw new Error('Mindestens zwei Antworten angeben');
    const rows = Array.isArray(raw.rows) ? raw.rows : [];
    let next = rows.reduce((m, r) => Math.max(m, Number(String(r.id || '').replace('r', '')) || 0), 0);
    cfg.rows = rows
      .map((r) => ({ id: r.id ? String(r.id) : `r${++next}`, label: String(r.label || '').trim() }))
      .filter((r) => r.label);
    if (!cfg.rows.length) throw new Error('Mindestens eine Zeile angeben');
  }
  if (type === 'text') cfg.hint = String(raw.hint || '').slice(0, 300);
  if (type === 'table') {
    const cols = Array.isArray(raw.columns) ? raw.columns : [];
    cfg.columns = cols
      .map((c, i) => ({
        key: String(c.key || `c${i + 1}`),
        label: String(c.label || '').trim(),
        type: COLUMN_TYPES.includes(c.type) ? c.type : 'text',
        options: c.type === 'choice' ? strList(c.options) : undefined,
      }))
      .filter((c) => c.label);
    if (!cfg.columns.length) throw new Error('Mindestens eine Spalte angeben');
    if (cfg.columns.some((c) => c.type === 'choice' && (c.options || []).length < 2)) throw new Error('Auswahl-Spalten brauchen mindestens zwei Antworten');
  }
  return cfg;
}

function isDeviation(field, entry) {
  if (!entry || entry.value === null || entry.value === '' || entry.status === 'ausfall') return false;
  const c = field.config;
  if (field.type === 'temp_manual' || field.type === 'temp_ha') {
    const v = numOrNull(entry.value);
    if (v === null) return false;
    return (c.min !== null && c.min !== undefined && v < c.min) || (c.max !== null && c.max !== undefined && v > c.max);
  }
  if (field.type === 'choice' || field.type === 'checklist') return (c.deviation || []).includes(entry.value);
  return false;
}

function belowTarget(field, entry) {
  if (field.type !== 'number' || !entry || entry.value === null || entry.value === '' || entry.status === 'ausfall') return false;
  const t = field.config.target;
  const v = numOrNull(entry.value);
  return t !== null && t !== undefined && v !== null && v < t;
}

function validateValue(field, rowKey, col, value) {
  const c = field.config;
  const v = value === null || value === undefined ? '' : String(value).trim();
  switch (field.type) {
    case 'temp_manual':
    case 'temp_ha':
    case 'number':
      if (v !== '' && numOrNull(v.replace(',', '.')) === null) throw new Error('Bitte eine Zahl eingeben');
      return v.replace(',', '.');
    case 'choice':
      if (v !== '' && !c.options.includes(v)) throw new Error('Ungültige Antwort');
      return v;
    case 'checklist':
      if (!c.rows.some((r) => r.id === rowKey)) throw new Error('Unbekannte Zeile');
      if (v !== '' && !c.answers.includes(v)) throw new Error('Ungültige Antwort');
      return v;
    case 'text':
      return v.slice(0, 2000);
    case 'table': {
      const column = c.columns.find((x) => x.key === col);
      if (!column || !rowKey) throw new Error('Unbekannte Spalte');
      if (column.type === 'number' && v !== '' && numOrNull(v.replace(',', '.')) === null) throw new Error('Bitte eine Zahl eingeben');
      if (column.type === 'date' && v !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('Ungültiges Datum');
      if (column.type === 'time' && v !== '' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new Error('Ungültige Uhrzeit');
      if (column.type === 'choice' && v !== '' && !column.options.includes(v)) throw new Error('Ungültige Antwort');
      return column.type === 'number' ? v.replace(',', '.') : v.slice(0, 500);
    }
    default:
      throw new Error('Unbekannter Feldtyp');
  }
}

function missingForClose(template, entries, nowHm, isCurrentDay) {
  const missing = [];
  const by = (fieldId) => entries.filter((e) => e.field_id === fieldId && e.value !== null && e.value !== '');
  for (const f of template.fields) {
    if (!f.required) continue;
    const have = by(f.id);
    if (f.type === 'checklist') {
      const open = f.config.rows.filter((r) => !have.some((e) => e.row_key === r.id));
      if (open.length) missing.push(`${f.label}: ${open.length} Zeile(n) offen`);
    } else if (f.type === 'temp_ha') {
      const due = f.config.times.filter((t) => !isCurrentDay || t <= nowHm);
      const open = due.filter((t) => !have.some((e) => e.row_key === t));
      if (open.length) missing.push(`${f.label}: Messwert ${open.join(', ')} fehlt`);
    } else if (f.type === 'table') {
      if (!have.length) missing.push(`${f.label}: keine Zeile`);
    } else if (!have.length) {
      missing.push(f.label);
    }
  }
  for (const f of template.fields) {
    for (const e of entries.filter((x) => x.field_id === f.id)) {
      if (isDeviation(f, e) && !(e.action && e.action.trim())) missing.push(`${f.label}: Korrekturmaßnahme fehlt`);
    }
  }
  for (const f of template.fields) {
    if (f.type !== 'number' || !f.config.requireAction) continue;
    for (const e of entries.filter((x) => x.field_id === f.id)) {
      if (belowTarget(f, e) && !(e.action && e.action.trim())) missing.push(`${f.label}: Korrekturmaßnahme fehlt`);
    }
  }
  return missing;
}

module.exports = { FIELD_TYPES, normalizeConfig, isDeviation, belowTarget, validateValue, missingForClose, numOrNull };
