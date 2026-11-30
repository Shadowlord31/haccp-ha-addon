const { HttpError } = require('./store');
const { isDeviation, numOrNull } = require('./rules');
const { hhmm } = require('./time');

const GRACE_MIN = 30;
const toMin = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));

function createSensors(store, days, { ha, log = console } = {}) {
  const { db, now } = store;
  const nowIso = () => new Date(now()).toISOString();

  async function read(sensor) {
    try {
      const st = await ha.getState(sensor);
      if (!st) return { ok: false, reason: 'Sensor nicht gefunden' };
      const v = numOrNull(String(st.state).replace(',', '.'));
      if (v === null) return { ok: false, reason: `Sensor meldet "${st.state}"` };
      return { ok: true, value: String(Math.round(v * 10) / 10) };
    } catch (e) {
      return { ok: false, reason: e.message };
    }
  }

  async function record(day, field, slot, reading, { by = 'automatisch' } = {}) {
    const existing = db.prepare('SELECT * FROM entries WHERE day_id = ? AND field_id = ? AND row_key = ? AND col = \'\'').get(day.id, field.id, slot);
    if (existing && existing.status === 'ok' && existing.value !== null && existing.value !== '') return null;
    const value = reading.ok ? reading.value : null;
    const status = reading.ok ? 'ok' : 'ausfall';
    const comment = reading.ok ? null : reading.reason;
    const late = day.date < store.today() ? 1 : 0;
    db.transaction(() => {
      if (existing) {
        db.prepare('UPDATE entries SET value = ?, source = \'ha\', status = ?, "by" = ?, ts = ?, comment = COALESCE(?, comment), late = ? WHERE id = ?').run(value, status, by, nowIso(), comment, late, existing.id);
      } else {
        db.prepare('INSERT INTO entries (day_id, field_id, row_key, col, value, source, status, "by", ts, comment, late) VALUES (?, ?, ?, \'\', ?, \'ha\', ?, ?, ?, ?, ?)')
          .run(day.id, field.id, slot, value, status, by, nowIso(), comment, late);
      }
      store.audit(by, reading.ok ? 'messwert' : 'messwert_ausfall', { tag: day.date, liste: day.list_id, feld: field.id, zeit: slot, wert: value, grund: comment });
    })();
    const saved = db.prepare('SELECT * FROM entries WHERE day_id = ? AND field_id = ? AND row_key = ? AND col = \'\'').get(day.id, field.id, slot);
    if (reading.ok && isDeviation(field, saved)) {
      await days.fire('haccp_abweichung', { bereich: store.areas.get(day.template.list.area_id)?.name, liste: day.template.list.name, feld: field.label, zeile: slot, wert: value, datum: day.date });
    }
    return saved;
  }

  async function tick() {
    const date = store.today();
    const nowMin = toMin(hhmm(now()));
    const dayStartMin = toMin(store.getSettings().changeover);
    // Nach Mitternacht (vor dem Tageswechsel) gehören späte Slots (HH:MM >= Tageswechsel) zum Vortag; siehe slotMinutesSinceStart
    const since = (hm) => (toMin(hm) - dayStartMin + 1440) % 1440;
    const nowSince = (nowMin - dayStartMin + 1440) % 1440;
    let n = 0;
    for (const area of store.areas.list(false)) {
      for (const list of days.activeLists(area.id, date)) {
        const day = days.ensureDay(date, list.id);
        if (day.status === 'closed') continue;
        for (const f of day.template.fields.filter((x) => x.type === 'temp_ha')) {
          for (const t of f.config.times) {
            const age = nowSince - since(t);
            if (age < 0) continue;
            const have = db.prepare('SELECT 1 FROM entries WHERE day_id = ? AND field_id = ? AND row_key = ? AND col = \'\'').get(day.id, f.id, t);
            if (have) continue;
            const reading = age <= GRACE_MIN ? await read(f.config.sensor) : { ok: false, reason: 'Messzeit verpasst (Dienst war nicht erreichbar)' };
            if (await record(day, f, t, reading)) n += 1;
          }
        }
      }
    }
    return n;
  }

  async function fetchNow({ dayId, fieldId, rowKey, by }) {
    if (!store.staff.isActiveName(by)) throw new HttpError(400, 'Bitte zuerst den eigenen Namen wählen');
    const day = days.getDayById(Number(dayId));
    if (!day) throw new HttpError(404, 'Tag nicht gefunden');
    if (day.status === 'closed') throw new HttpError(423, 'Der Tag ist abgeschlossen');
    const field = day.template.fields.find((f) => f.id === Number(fieldId) && f.type === 'temp_ha');
    if (!field || !field.config.times.includes(rowKey)) throw new HttpError(404, 'Messzeit nicht gefunden');
    const reading = await read(field.config.sensor);
    const saved = await record(day, field, rowKey, reading, { by });
    if (!saved) throw new HttpError(409, 'Für diese Messzeit gibt es schon einen automatischen Wert');
    return { ...saved, deviation: isDeviation(field, saved) };
  }

  function start(intervalMs = 60000) {
    const run = () => tick().catch((e) => log.error(`Messung fehlgeschlagen: ${e.message}`));
    run();
    return setInterval(run, intervalMs).unref();
  }

  return { tick, fetchNow, start, read };
}

module.exports = { createSensors, GRACE_MIN };
