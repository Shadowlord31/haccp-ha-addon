const { HttpError } = require('./store');
const { isDeviation, belowTarget, validateValue, missingForClose } = require('./rules');
const { hhmm, dayEnd, addDays, dateRange, isValidDate } = require('./time');

function createDays(store, { ha, log = console } = {}) {
  const { db, now } = store;
  const nowIso = () => new Date(now()).toISOString();

  async function fire(type, data) {
    try { await ha.fireEvent(type, data); } catch (e) { log.error(`Event ${type} fehlgeschlagen: ${e.message}`); }
  }

  const parseDay = (d) => (d ? { ...d, template: JSON.parse(d.template) } : d);
  const getDayById = (id) => parseDay(db.prepare('SELECT * FROM days WHERE id = ?').get(id));
  const entriesOf = (dayId) => db.prepare('SELECT * FROM entries WHERE day_id = ? ORDER BY id').all(dayId);

  function requireStaff(name) {
    if (!store.staff.isActiveName(name)) throw new HttpError(400, 'Bitte zuerst den eigenen Namen wählen');
    return name;
  }

  function ensureDay(date, listId) {
    const existing = db.prepare('SELECT * FROM days WHERE date = ? AND list_id = ?').get(date, listId);
    if (existing) {
      if (existing.status === 'open' && date === store.today() && !db.prepare('SELECT 1 FROM entries WHERE day_id = ?').get(existing.id)) {
        const tpl = JSON.stringify(store.template(listId));
        if (tpl !== existing.template) {
          db.prepare('UPDATE days SET template = ? WHERE id = ?').run(tpl, existing.id);
          existing.template = tpl;
        }
      }
      return parseDay(existing);
    }
    const tpl = store.template(listId);
    db.prepare('INSERT INTO days (date, list_id, template, created_at) VALUES (?, ?, ?, ?)').run(date, listId, JSON.stringify(tpl), nowIso());
    return parseDay(db.prepare('SELECT * FROM days WHERE date = ? AND list_id = ?').get(date, listId));
  }

  const activeLists = (areaId, date) => store.lists.list(areaId).filter((l) => l.active && l.created_date <= date);

  function progressOf(template, entries) {
    let total = 0;
    let done = 0;
    const filled = (f, rk) => entries.some((e) => e.field_id === f.id && e.row_key === rk && e.value !== null && e.value !== '');
    for (const f of template.fields) {
      if (f.type === 'checklist') f.config.rows.forEach((r) => { total += 1; if (filled(f, r.id)) done += 1; });
      else if (f.type === 'temp_ha') f.config.times.forEach((t) => { total += 1; if (filled(f, t)) done += 1; });
      else { total += 1; if (entries.some((e) => e.field_id === f.id && e.value !== null && e.value !== '')) done += 1; }
    }
    return { done, total };
  }

  function view(areaId, date) {
    const area = store.areas.get(areaId);
    if (!area) throw new HttpError(404, 'Bereich nicht gefunden');
    if (!isValidDate(date)) throw new HttpError(400, 'Ungültiges Datum');
    const today = store.today();
    if (date > today) throw new HttpError(400, 'Dieser Tag liegt in der Zukunft');
    const settings = store.getSettings();
    const lists = activeLists(areaId, date).map((l) => ensureDay(date, l.id));
    const out = lists.map((day) => {
      const entries = entriesOf(day.id).map((e) => ({ ...e, deviation: isDeviationEntry(day.template, e), below: isBelowEntry(day.template, e) }));
      return { day: { id: day.id, date: day.date, status: day.status, closed_by: day.closed_by, closed_at: day.closed_at }, template: day.template, entries, progress: progressOf(day.template, entries) };
    });
    const closed = out.length > 0 && out.every((l) => l.day.status === 'closed');
    const progress = out.reduce((a, l) => ({ done: a.done + l.progress.done, total: a.total + l.progress.total }), { done: 0, total: 0 });
    return {
      area: { id: area.id, name: area.name }, date, today, rest: store.isRestDay(date, settings),
      status: closed ? 'closed' : 'open', overdue: !closed && date < today,
      closedBy: closed ? out[0].day.closed_by : null, closedAt: closed ? out[0].day.closed_at : null,
      progress, lists: out,
    };
  }

  function isDeviationEntry(template, entry) {
    const f = template.fields.find((x) => x.id === entry.field_id);
    return f ? isDeviation(f, entry) : false;
  }

  function isBelowEntry(template, entry) {
    const f = template.fields.find((x) => x.id === entry.field_id);
    return f ? belowTarget(f, entry) : false;
  }

  async function saveEntry(input) {
    const by = requireStaff(input.by);
    const day = getDayById(Number(input.dayId));
    if (!day) throw new HttpError(404, 'Tag nicht gefunden');
    if (day.status === 'closed') throw new HttpError(423, 'Der Tag ist abgeschlossen. Korrekturen macht nur der Admin.');
    const field = day.template.fields.find((f) => f.id === Number(input.fieldId));
    if (!field) throw new HttpError(404, 'Feld gehört nicht zu diesem Tag');
    const rowKey = String(input.rowKey || '');
    const col = String(input.col || '');
    const existing = db.prepare('SELECT * FROM entries WHERE day_id = ? AND field_id = ? AND row_key = ? AND col = ?').get(day.id, field.id, rowKey, col);

    let value = existing ? existing.value : null;
    const hasValue = input.value !== undefined;
    if (hasValue) {
      try { value = validateValue(field, rowKey, col, input.value); } catch (e) { throw new HttpError(400, e.message); }
    }
    const protectedAuto = existing && existing.source === 'ha' && existing.status === 'ok';
    if (protectedAuto && hasValue && value !== existing.value) throw new HttpError(409, 'Automatische Werte lassen sich nicht überschreiben, nur kommentieren.');

    const valueChanged = hasValue && (!existing || value !== existing.value);
    const action = input.action !== undefined ? String(input.action).trim().slice(0, 1000) : existing?.action ?? null;
    const comment = input.comment !== undefined ? String(input.comment).trim().slice(0, 1000) : existing?.comment ?? null;
    if (!existing && !hasValue) throw new HttpError(400, 'Kein Wert angegeben');

    const clientTs = Date.parse(input.clientTs || '');
    const ts = !Number.isNaN(clientTs) && clientTs <= now() && clientTs > now() - 7 * 86400000 ? new Date(clientTs).toISOString() : nowIso();
    const late = day.date < store.today() ? 1 : 0;
    const source = existing && !valueChanged ? existing.source : 'manuell';
    const status = valueChanged ? 'ok' : existing?.status || 'ok';

    db.transaction(() => {
      if (existing) {
        if (valueChanged) {
          db.prepare('UPDATE entries SET value = ?, source = ?, status = ?, "by" = ?, ts = ?, late = ?, action = ?, comment = ? WHERE id = ?')
            .run(value, source, status, by, ts, late || existing.late, action, comment, existing.id);
        } else {
          db.prepare('UPDATE entries SET action = ?, comment = ? WHERE id = ?').run(action, comment, existing.id);
        }
      } else {
        db.prepare('INSERT INTO entries (day_id, field_id, row_key, col, value, source, status, "by", ts, action, comment, late) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(day.id, field.id, rowKey, col, value, source, status, by, ts, action, comment, late);
      }
      if (valueChanged) store.audit(by, 'eintrag', { tag: day.date, liste: day.list_id, feld: field.id, zeile: rowKey, spalte: col, alt: existing ? existing.value : null, neu: value, nachtrag: Boolean(late) });
      else if (input.action !== undefined || input.comment !== undefined) store.audit(by, 'eintrag_notiz', { tag: day.date, feld: field.id, zeile: rowKey, spalte: col, massnahme: action, kommentar: comment });
    })();

    const saved = db.prepare('SELECT * FROM entries WHERE day_id = ? AND field_id = ? AND row_key = ? AND col = ?').get(day.id, field.id, rowKey, col);
    const deviation = isDeviation(field, saved);
    if (deviation && valueChanged) {
      const area = store.areas.get(day.template.list.area_id);
      await fire('haccp_abweichung', { bereich: area?.name, liste: day.template.list.name, feld: field.label, zeile: rowKey, wert: saved.value, datum: day.date });
    }
    return { ...saved, deviation, below: belowTarget(field, saved) };
  }

  async function closeArea({ areaId, date, by }) {
    const name = requireStaff(by);
    const v = view(areaId, date);
    if (v.status === 'closed') throw new HttpError(409, 'Der Tag ist bereits abgeschlossen');
    if (!v.lists.length) throw new HttpError(409, 'Kein aktives Modul in diesem Bereich');
    const nowHm = hhmm(now());
    const missing = [];
    for (const l of v.lists) {
      for (const m of missingForClose(l.template, l.entries, nowHm, date === v.today)) missing.push(`${l.template.list.name}: ${m}`);
    }
    if (missing.length) {
      const err = new HttpError(409, 'Der Tagesabschluss ist noch nicht möglich');
      err.missing = missing;
      throw err;
    }
    db.transaction(() => {
      for (const l of v.lists) db.prepare("UPDATE days SET status = 'closed', closed_by = ?, closed_at = ? WHERE id = ? AND status = 'open'").run(name, nowIso(), l.day.id);
      store.audit(name, 'tagesabschluss', { bereich: areaId, tag: date, verspaetet: now() > dayEnd(date, store.getSettings().changeover) });
    })();
    await fire('haccp_abschluss', { bereich: v.area.name, datum: date, name, verspaetet: now() > dayEnd(date, store.getSettings().changeover) });
    return view(areaId, date);
  }

  function rebuild({ areaId, by }) {
    const name = requireStaff(by);
    const date = store.today();
    const v = view(areaId, date);
    if (v.status === 'closed') throw new HttpError(423, 'Der Tag ist abgeschlossen');
    db.transaction(() => {
      for (const l of v.lists) db.prepare('UPDATE days SET template = ? WHERE id = ?').run(JSON.stringify(store.template(l.template.list.id)), l.day.id);
      store.audit(name, 'heute_neu_aufgebaut', { bereich: areaId, tag: date });
    })();
    return view(areaId, date);
  }

  function correct({ dayId, fieldId, rowKey = '', col = '', value, reason, by = 'Admin' }) {
    const day = getDayById(Number(dayId));
    if (!day) throw new HttpError(404, 'Tag nicht gefunden');
    if (day.status !== 'closed') throw new HttpError(409, 'Nur abgeschlossene Tage werden hier korrigiert');
    const field = day.template.fields.find((f) => f.id === Number(fieldId));
    if (!field) throw new HttpError(404, 'Feld gehört nicht zu diesem Tag');
    if (!String(reason || '').trim()) throw new HttpError(400, 'Eine Begründung ist nötig');
    let newValue;
    try { newValue = validateValue(field, String(rowKey), String(col), value); } catch (e) { throw new HttpError(400, e.message); }
    const existing = db.prepare('SELECT * FROM entries WHERE day_id = ? AND field_id = ? AND row_key = ? AND col = ?').get(day.id, field.id, String(rowKey), String(col));
    const old = existing ? existing.value : null;
    if (old === newValue) throw new HttpError(400, 'Der Wert ist unverändert');
    db.transaction(() => {
      if (existing) {
        db.prepare("UPDATE entries SET value = ?, status = 'ok', source = CASE WHEN source = 'ha' THEN 'ha' ELSE source END WHERE id = ?").run(newValue, existing.id);
      } else {
        db.prepare('INSERT INTO entries (day_id, field_id, row_key, col, value, source, status, "by", ts, late) VALUES (?, ?, ?, ?, ?, \'manuell\', \'ok\', ?, ?, 1)')
          .run(day.id, field.id, String(rowKey), String(col), newValue, by, nowIso());
      }
      db.prepare('INSERT INTO corrections (day_id, field_id, row_key, col, old_value, new_value, "by", reason, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(day.id, field.id, String(rowKey), String(col), old, newValue, by, String(reason).trim(), nowIso());
      store.audit(by, 'korrektur', { tag: day.date, feld: field.id, zeile: rowKey, spalte: col, alt: old, neu: newValue, grund: reason });
    })();
    return { ok: true };
  }

  function corrections({ from, to, areaId } = {}) {
    const rows = db.prepare(`SELECT c.*, d.date, d.template FROM corrections c JOIN days d ON d.id = c.day_id
      WHERE d.date >= ? AND d.date <= ? ORDER BY d.date, c.id`).all(from || '0000-01-01', to || '9999-12-31');
    return rows.map((r) => {
      const tpl = JSON.parse(r.template);
      const f = tpl.fields.find((x) => x.id === r.field_id);
      let row = r.row_key;
      if (f?.type === 'checklist') row = f.config.rows.find((x) => x.id === r.row_key)?.label || r.row_key;
      return { id: r.id, dayId: r.day_id, date: r.date, areaId: tpl.list.area_id, list: tpl.list.name, field: f?.label || `Feld ${r.field_id}`, row, col: r.col, old: r.old_value, new: r.new_value, by: r.by, reason: r.reason, ts: r.ts };
    }).filter((r) => !areaId || r.areaId === Number(areaId));
  }

  function overview(areaId) {
    const today = store.today();
    const settings = store.getSettings();
    const lists = store.lists.list(areaId).filter((l) => l.active);
    const open = db.prepare(`SELECT DISTINCT d.date FROM days d JOIN lists l ON l.id = d.list_id
      WHERE l.area_id = ? AND d.status = 'open' AND d.date < ? ORDER BY d.date`).all(areaId, today).map((r) => r.date);
    const first = lists.reduce((m, l) => (m === null || l.created_date < m ? l.created_date : m), null);
    const missing = [];
    if (first) {
      const start = first > addDays(today, -60) ? first : addDays(today, -60);
      for (const date of dateRange(start, addDays(today, -1))) {
        if (store.isRestDay(date, settings)) continue;
        const need = lists.filter((l) => l.created_date <= date);
        if (!need.length) continue;
        const have = db.prepare('SELECT COUNT(*) AS n FROM days d JOIN lists l ON l.id = d.list_id WHERE l.area_id = ? AND d.date = ?').get(areaId, date).n;
        if (!have) missing.push(date);
      }
    }
    return { today, overdue: open, missing };
  }

  return { ensureDay, activeLists, view, saveEntry, closeArea, rebuild, correct, corrections, overview, getDayById, entriesOf, fire, parseDay, progressOf };
}

module.exports = { createDays };
