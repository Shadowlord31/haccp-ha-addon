const { normalizeConfig } = require('./rules');
const { dayDate, isValidHm, isValidDate } = require('./time');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const DEFAULTS = { changeover: '04:00', restWeekdays: [], restDates: [], nasEnabled: false };

function createStore(db, { now = Date.now } = {}) {
  const audit = (actor, action, detail) =>
    db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)').run(actor || null, action, detail === undefined ? null : JSON.stringify(detail));

  const getRaw = (key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
  const setRaw = (key, value) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);

  function getSettings() {
    const json = (key, def) => { const v = getRaw(key); return v === undefined ? def : JSON.parse(v); };
    return {
      changeover: json('changeover', DEFAULTS.changeover),
      restWeekdays: json('restWeekdays', DEFAULTS.restWeekdays),
      restDates: json('restDates', DEFAULTS.restDates),
      nasEnabled: json('nasEnabled', DEFAULTS.nasEnabled),
      pinSet: getRaw('pinHash') !== undefined,
    };
  }

  function updateSettings(patch, actor) {
    const cur = getSettings();
    const next = {};
    if (patch.changeover !== undefined) {
      if (!isValidHm(patch.changeover)) throw new HttpError(400, 'Tageswechsel im Format HH:MM angeben');
      next.changeover = patch.changeover;
    }
    if (patch.restWeekdays !== undefined) {
      if (!Array.isArray(patch.restWeekdays) || !patch.restWeekdays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) throw new HttpError(400, 'Ungültige Wochentage');
      next.restWeekdays = [...new Set(patch.restWeekdays)].sort();
    }
    if (patch.restDates !== undefined) {
      if (!Array.isArray(patch.restDates) || !patch.restDates.every(isValidDate)) throw new HttpError(400, 'Ungültige Ruhetage');
      next.restDates = [...new Set(patch.restDates)].sort();
    }
    if (patch.nasEnabled !== undefined) next.nasEnabled = Boolean(patch.nasEnabled);
    for (const [k, v] of Object.entries(next)) setRaw(k, JSON.stringify(v));
    if (Object.keys(next).length) audit(actor, 'settings', { old: { ...cur, pinSet: undefined }, new: next });
    return getSettings();
  }

  const getPinHash = () => getRaw('pinHash');
  const setPinHash = (hash, actor) => { setRaw('pinHash', hash); audit(actor, 'pin_geaendert'); };

  const today = () => dayDate(now(), getSettings().changeover);

  function isRestDay(date, settings = getSettings()) {
    const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
    return settings.restWeekdays.includes(wd) || settings.restDates.includes(date);
  }

  function guardUnique(fn) {
    try { return fn(); } catch (e) {
      if (String(e.code).startsWith('SQLITE_CONSTRAINT')) throw new HttpError(409, 'Dieser Name existiert bereits');
      throw e;
    }
  }

  const cleanName = (name) => {
    const n = String(name || '').trim();
    if (!n || n.length > 80) throw new HttpError(400, 'Name fehlt oder ist zu lang');
    return n;
  };

  const nextSort = (table, where = '1=1', args = []) => db.prepare(`SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM ${table} WHERE ${where}`).get(...args).n;

  function reorder(table, ids, where = '1=1', args = []) {
    db.transaction(() => ids.forEach((id, i) => db.prepare(`UPDATE ${table} SET sort = ? WHERE id = ? AND ${where}`).run(i + 1, id, ...args)))();
  }

  const areas = {
    list: (all = true) => db.prepare(`SELECT * FROM areas ${all ? '' : 'WHERE active = 1'} ORDER BY sort, id`).all(),
    get: (id) => db.prepare('SELECT * FROM areas WHERE id = ?').get(id),
    create(name, actor) {
      const row = guardUnique(() => db.prepare('INSERT INTO areas (name, sort) VALUES (?, ?)').run(cleanName(name), nextSort('areas')));
      audit(actor, 'bereich_angelegt', { id: row.lastInsertRowid, name });
      return areas.get(row.lastInsertRowid);
    },
    update(id, patch, actor) {
      const cur = areas.get(id);
      if (!cur) throw new HttpError(404, 'Bereich nicht gefunden');
      const name = patch.name !== undefined ? cleanName(patch.name) : cur.name;
      const active = patch.active !== undefined ? (patch.active ? 1 : 0) : cur.active;
      guardUnique(() => db.prepare('UPDATE areas SET name = ?, active = ? WHERE id = ?').run(name, active, id));
      audit(actor, 'bereich_geaendert', { id, old: { name: cur.name, active: cur.active }, new: { name, active } });
      return areas.get(id);
    },
    remove(id, actor) {
      const cur = areas.get(id);
      if (!cur) throw new HttpError(404, 'Bereich nicht gefunden');
      if (db.prepare('SELECT 1 FROM lists WHERE area_id = ?').get(id)) throw new HttpError(409, 'Der Bereich enthält noch Module. Bitte zuerst die Module löschen.');
      if (db.prepare('SELECT 1 FROM exports WHERE area_id = ?').get(id)) throw new HttpError(409, 'Zu diesem Bereich gibt es erzeugte PDF-Exporte. Er bleibt zur Dokumentation erhalten, bitte deaktivieren.');
      db.prepare('DELETE FROM areas WHERE id = ?').run(id);
      audit(actor, 'bereich_geloescht', { id, name: cur.name });
    },
    reorder: (ids, actor) => { reorder('areas', ids); audit(actor, 'bereiche_sortiert', ids); },
  };

  const lists = {
    list: (areaId) => db.prepare(`SELECT * FROM lists ${areaId ? 'WHERE area_id = ?' : ''} ORDER BY sort, id`).all(...(areaId ? [areaId] : [])),
    get: (id) => db.prepare('SELECT * FROM lists WHERE id = ?').get(id),
    create(areaId, name, actor) {
      if (!areas.get(areaId)) throw new HttpError(404, 'Bereich nicht gefunden');
      const row = db.prepare('INSERT INTO lists (area_id, name, sort, created_date) VALUES (?, ?, ?, ?)').run(areaId, cleanName(name), nextSort('lists', 'area_id = ?', [areaId]), today());
      audit(actor, 'liste_angelegt', { id: row.lastInsertRowid, name });
      return lists.get(row.lastInsertRowid);
    },
    update(id, patch, actor) {
      const cur = lists.get(id);
      if (!cur) throw new HttpError(404, 'Liste nicht gefunden');
      const name = patch.name !== undefined ? cleanName(patch.name) : cur.name;
      const active = patch.active !== undefined ? (patch.active ? 1 : 0) : cur.active;
      db.prepare('UPDATE lists SET name = ?, active = ? WHERE id = ?').run(name, active, id);
      audit(actor, 'liste_geaendert', { id, old: { name: cur.name, active: cur.active }, new: { name, active } });
      return lists.get(id);
    },
    copy(id, actor) {
      const src = lists.get(id);
      if (!src) throw new HttpError(404, 'Liste nicht gefunden');
      return db.transaction(() => {
        const copy = lists.create(src.area_id, `${src.name} (Kopie)`, actor);
        for (const f of fields.list(id, true)) {
          db.prepare('INSERT INTO fields (list_id, type, label, config, required, sort, active) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(copy.id, f.type, f.label, JSON.stringify(f.config), f.required, f.sort, f.active);
        }
        return copy;
      })();
    },
    remove(id, actor) {
      const cur = lists.get(id);
      if (!cur) throw new HttpError(404, 'Modul nicht gefunden');
      if (db.prepare("SELECT 1 FROM days d WHERE d.list_id = ? AND (d.status != 'open' OR EXISTS (SELECT 1 FROM entries e WHERE e.day_id = d.id))").get(id)) throw new HttpError(409, 'Dieses Modul hat bereits Einträge und bleibt zur Dokumentation erhalten. Bitte deaktivieren.');
      db.transaction(() => {
        db.prepare('DELETE FROM corrections WHERE day_id IN (SELECT id FROM days WHERE list_id = ?)').run(id);
        db.prepare('DELETE FROM days WHERE list_id = ?').run(id);
        db.prepare('DELETE FROM fields WHERE list_id = ?').run(id);
        db.prepare('DELETE FROM lists WHERE id = ?').run(id);
        audit(actor, 'modul_geloescht', { id, name: cur.name, bereich: cur.area_id });
      })();
    },
    reorder: (areaId, ids, actor) => { reorder('lists', ids, 'area_id = ?', [areaId]); audit(actor, 'listen_sortiert', ids); },
  };

  const parseField = (r) => (r ? { ...r, config: JSON.parse(r.config) } : r);
  const fields = {
    list: (listId, all = false) => db.prepare(`SELECT * FROM fields WHERE list_id = ? ${all ? '' : 'AND active = 1'} ORDER BY sort, id`).all(listId).map(parseField),
    get: (id) => parseField(db.prepare('SELECT * FROM fields WHERE id = ?').get(id)),
    create(listId, input, actor) {
      if (!lists.get(listId)) throw new HttpError(404, 'Liste nicht gefunden');
      let config;
      try { config = normalizeConfig(input.type, input.config); } catch (e) { throw new HttpError(400, e.message); }
      const row = db.prepare('INSERT INTO fields (list_id, type, label, config, required, sort) VALUES (?, ?, ?, ?, ?, ?)')
        .run(listId, input.type, cleanName(input.label), JSON.stringify(config), input.required === false ? 0 : 1, nextSort('fields', 'list_id = ?', [listId]));
      audit(actor, 'feld_angelegt', { id: row.lastInsertRowid, listId, type: input.type, label: input.label });
      return fields.get(row.lastInsertRowid);
    },
    update(id, patch, actor) {
      const cur = fields.get(id);
      if (!cur) throw new HttpError(404, 'Feld nicht gefunden');
      let config = cur.config;
      if (patch.config !== undefined) {
        try { config = normalizeConfig(cur.type, patch.config); } catch (e) { throw new HttpError(400, e.message); }
      }
      const label = patch.label !== undefined ? cleanName(patch.label) : cur.label;
      const required = patch.required !== undefined ? (patch.required ? 1 : 0) : cur.required;
      const active = patch.active !== undefined ? (patch.active ? 1 : 0) : cur.active;
      db.prepare('UPDATE fields SET label = ?, config = ?, required = ?, active = ? WHERE id = ?').run(label, JSON.stringify(config), required, active, id);
      audit(actor, 'feld_geaendert', { id, old: { label: cur.label, config: cur.config, required: cur.required, active: cur.active }, new: { label, config, required, active } });
      return fields.get(id);
    },
    remove(id, actor) {
      const cur = fields.get(id);
      if (!cur) throw new HttpError(404, 'Feld nicht gefunden');
      if (db.prepare('SELECT 1 FROM entries WHERE field_id = ?').get(id)) throw new HttpError(409, 'Zu diesem Feld gibt es bereits Einträge und es bleibt zur Dokumentation erhalten. Bitte deaktivieren.');
      db.prepare('DELETE FROM fields WHERE id = ?').run(id);
      audit(actor, 'feld_geloescht', { id, listId: cur.list_id, label: cur.label, type: cur.type });
    },
    reorder: (listId, ids, actor) => { reorder('fields', ids, 'list_id = ?', [listId]); audit(actor, 'felder_sortiert', ids); },
  };

  const staff = {
    list: (all = true) => db.prepare(`SELECT * FROM staff ${all ? '' : 'WHERE active = 1'} ORDER BY name`).all(),
    create(name, actor) {
      const row = guardUnique(() => db.prepare('INSERT INTO staff (name) VALUES (?)').run(cleanName(name)));
      audit(actor, 'mitarbeiter_angelegt', { id: row.lastInsertRowid, name });
      return db.prepare('SELECT * FROM staff WHERE id = ?').get(row.lastInsertRowid);
    },
    update(id, patch, actor) {
      const cur = db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
      if (!cur) throw new HttpError(404, 'Mitarbeiter nicht gefunden');
      const name = patch.name !== undefined ? cleanName(patch.name) : cur.name;
      const active = patch.active !== undefined ? (patch.active ? 1 : 0) : cur.active;
      guardUnique(() => db.prepare('UPDATE staff SET name = ?, active = ? WHERE id = ?').run(name, active, id));
      audit(actor, 'mitarbeiter_geaendert', { id, old: { name: cur.name, active: cur.active }, new: { name, active } });
      return db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
    },
    remove(id, actor) {
      const cur = db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
      if (!cur) throw new HttpError(404, 'Mitarbeiter nicht gefunden');
      db.prepare('DELETE FROM staff WHERE id = ?').run(id);
      audit(actor, 'mitarbeiter_geloescht', { id, name: cur.name });
    },
    isActiveName: (name) => Boolean(db.prepare('SELECT 1 FROM staff WHERE name = ? AND active = 1').get(name)),
  };

  function template(listId) {
    const list = lists.get(listId);
    return { list: { id: list.id, name: list.name, area_id: list.area_id }, fields: fields.list(listId).map(({ id, type, label, config, required, sort }) => ({ id, type, label, config, required, sort })) };
  }

  return { db, now, audit, getSettings, updateSettings, getPinHash, setPinHash, today, isRestDay, areas, lists, fields, staff, template };
}

module.exports = { createStore, HttpError };
