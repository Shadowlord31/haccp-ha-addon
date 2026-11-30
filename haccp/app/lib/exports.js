const fs = require('node:fs');
const path = require('node:path');
const { HttpError } = require('./store');
const { buildPdf, collect } = require('./pdf');
const { isValidDate, prevMonth, monthBounds } = require('./time');

const MARKER = '.haccp-ziel';
const safe = (s) => String(s).replace(/[^A-Za-z0-9ÄÖÜäöüß_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Bereich';

function createExports(store, days, { dataDir, shareDir = '/share/haccp', version, ha, log = console }) {
  const { db, now } = store;
  const exportDir = path.join(dataDir, 'exports');
  fs.mkdirSync(exportDir, { recursive: true });
  const nowIso = () => new Date(now()).toISOString();
  const get = (id) => db.prepare('SELECT * FROM exports WHERE id = ?').get(id);

  function checkTarget() {
    try {
      if (!fs.existsSync(shareDir)) return { ok: false, message: `Ordner ${shareDir} fehlt` };
      if (!fs.existsSync(path.join(shareDir, MARKER))) return { ok: false, message: `Markerdatei ${MARKER} fehlt im Zielordner` };
      fs.accessSync(shareDir, fs.constants.W_OK);
      return { ok: true, message: `Zielordner ${shareDir} bereit` };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  }

  function nasRelative(row, areaName) {
    const [y, m] = row.date_from.split('-');
    const base = row.kind === 'monat' ? `HACCP_${safe(areaName)}_${y}-${m}` : `HACCP_${safe(areaName)}_${row.date_from}_${row.date_to}`;
    return { dir: path.join(y, m), base };
  }

  async function failEvent(row, message) {
    if (row.nas_status === 'fehler') return;
    try { await ha.fireEvent('haccp_export_fehler', { export_id: row.id, datei: row.file, fehler: message }); } catch (e) { log.error(e.message); }
  }

  async function toNas(id) {
    const row = get(id);
    if (!row || !store.getSettings().nasEnabled) return row;
    const area = store.areas.get(row.area_id);
    const target = checkTarget();
    if (!target.ok) {
      db.prepare("UPDATE exports SET nas_status = 'fehler', error = ? WHERE id = ?").run(target.message, id);
      await failEvent(row, target.message);
      return get(id);
    }
    try {
      const { dir, base } = nasRelative(row, area?.name);
      const full = path.join(shareDir, dir);
      fs.mkdirSync(full, { recursive: true });
      let name = `${base}.pdf`;
      for (let v = 2; fs.existsSync(path.join(full, name)); v += 1) name = `${base}_v${v}.pdf`;
      fs.copyFileSync(path.join(exportDir, row.file), path.join(full, name), fs.constants.COPYFILE_EXCL);
      db.prepare("UPDATE exports SET nas_status = 'ok', nas_path = ?, error = NULL WHERE id = ?").run(path.join(dir, name), id);
      store.audit('System', 'export_nas', { id, pfad: path.join(dir, name) });
    } catch (e) {
      db.prepare("UPDATE exports SET nas_status = 'fehler', error = ? WHERE id = ?").run(e.message, id);
      await failEvent(row, e.message);
    }
    return get(id);
  }

  async function generate({ areaId, from, to, kind = 'zwischen', by = 'Admin' }) {
    const area = store.areas.get(Number(areaId));
    if (!area) throw new HttpError(404, 'Bereich nicht gefunden');
    if (!isValidDate(from) || !isValidDate(to) || from > to) throw new HttpError(400, 'Ungültiger Zeitraum');
    const diff = (Date.parse(to) - Date.parse(from)) / 86400000;
    if (diff > 370) throw new HttpError(400, 'Der Zeitraum darf höchstens ein Jahr umfassen');
    const data = collect(store, db, area.id, from, to);
    const buf = await buildPdf({ area, from, to, data, version, generatedAt: nowIso() });
    let file = kind === 'monat' ? `HACCP_${safe(area.name)}_${from.slice(0, 7)}.pdf` : `HACCP_${safe(area.name)}_${from}_${to}.pdf`;
    for (let v = 2; fs.existsSync(path.join(exportDir, file)); v += 1) file = file.replace(/(_v\d+)?\.pdf$/, `_v${v}.pdf`);
    fs.writeFileSync(path.join(exportDir, file), buf);
    const id = db.prepare("INSERT INTO exports (area_id, date_from, date_to, kind, file, status, created_at) VALUES (?, ?, ?, ?, ?, 'ok', ?)")
      .run(area.id, from, to, kind, file, nowIso()).lastInsertRowid;
    store.audit(by, 'export_erstellt', { id, bereich: area.id, von: from, bis: to, art: kind });
    return toNas(Number(id));
  }

  const list = () => db.prepare('SELECT e.*, a.name AS area FROM exports e LEFT JOIN areas a ON a.id = e.area_id ORDER BY e.id DESC LIMIT 200').all();
  const filePath = (id) => {
    const row = get(Number(id));
    if (!row) throw new HttpError(404, 'Export nicht gefunden');
    return { row, full: path.join(exportDir, row.file) };
  };

  async function runMonthly() {
    const month = prevMonth(store.today());
    const { from, to } = monthBounds(month);
    let n = 0;
    for (const area of store.areas.list(false)) {
      const exists = db.prepare("SELECT 1 FROM exports WHERE area_id = ? AND kind = 'monat' AND date_from = ?").get(area.id, from);
      const hasDays = db.prepare('SELECT 1 FROM days d JOIN lists l ON l.id = d.list_id WHERE l.area_id = ? AND d.date >= ? AND d.date <= ?').get(area.id, from, to);
      if (exists || !hasDays) continue;
      try { await generate({ areaId: area.id, from, to, kind: 'monat', by: 'System' }); n += 1; } catch (e) { log.error(`Monatsexport ${area.name}: ${e.message}`); await failEvent({ id: null, file: '' }, e.message); }
    }
    return n;
  }

  async function retryNas() {
    if (!store.getSettings().nasEnabled) return 0;
    let n = 0;
    for (const r of db.prepare("SELECT id FROM exports WHERE nas_status = 'fehler' AND status = 'ok'").all()) {
      const after = await toNas(r.id);
      if (after.nas_status === 'ok') n += 1;
    }
    return n;
  }

  function start() {
    const run = async () => { try { await runMonthly(); await retryNas(); } catch (e) { log.error(e.message); } };
    run();
    return setInterval(run, 3600000).unref();
  }

  return { generate, list, get, filePath, checkTarget, toNas, runMonthly, retryNas, start };
}

module.exports = { createExports, MARKER };
