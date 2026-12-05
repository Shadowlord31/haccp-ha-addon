const { isDeviation, belowTarget } = require('./rules');
const { dateRange, dayEnd, addDays, isValidDate } = require('./time');
const { HttpError } = require('./store');

function createStats(store) {
  const { db } = store;

  function compute({ areaId, from, to }) {
    if (!isValidDate(from) || !isValidDate(to) || from > to) throw new HttpError(400, 'Ungültiger Zeitraum');
    if (Date.parse(to) - Date.parse(from) > 400 * 86400000) throw new HttpError(400, 'Der Zeitraum darf höchstens gut ein Jahr umfassen');
    const settings = store.getSettings();
    const today = store.today();
    const areas = store.areas.list(false).filter((a) => !areaId || a.id === Number(areaId));
    const out = { from, to, areas: [], series: [], deviations: [], belowTarget: [] };
    const devMap = new Map();
    const belowMap = new Map();

    for (const area of areas) {
      const lists = store.lists.list(area.id).filter((l) => l.active);
      const firstDate = lists.reduce((m, l) => (m === null || l.created_date < m ? l.created_date : m), null);
      const rows = db.prepare(`SELECT d.* FROM days d JOIN lists l ON l.id = d.list_id WHERE l.area_id = ? AND d.date >= ? AND d.date <= ? ORDER BY d.date, d.id`).all(area.id, from, to);
      const byDate = new Map();
      for (const r of rows) (byDate.get(r.date) || byDate.set(r.date, []).get(r.date)).push(r);

      const stat = { id: area.id, name: area.name, expected: 0, closed: 0, closedLate: 0, open: [], missing: [], rest: 0 };
      for (const date of dateRange(from, to > today ? addDays(today, 0) : to)) {
        if (store.isRestDay(date, settings)) { stat.rest += 1; continue; }
        if (!firstDate || date < firstDate) continue;
        const days = byDate.get(date) || [];
        if (date === today && !days.length) continue;
        stat.expected += 1;
        if (!days.length) { stat.missing.push(date); continue; }
        if (days.every((d) => d.status === 'closed')) {
          stat.closed += 1;
          const last = days.reduce((m, d) => (d.closed_at > m ? d.closed_at : m), '');
          if (Date.parse(last) > dayEnd(date, settings.changeover)) stat.closedLate += 1;
        } else if (date < today) stat.open.push(date);
      }
      stat.quota = stat.expected ? Math.round((stat.closed / stat.expected) * 1000) / 10 : null;
      out.areas.push(stat);

      for (const d of rows) {
        const tpl = JSON.parse(d.template);
        const entries = db.prepare('SELECT * FROM entries WHERE day_id = ? ORDER BY ts, id').all(d.id);
        for (const f of tpl.fields) {
          const es = entries.filter((e) => e.field_id === f.id);
          if (f.type === 'temp_manual' || f.type === 'temp_ha' || f.type === 'number') {
            for (const e of es) {
              if (e.status === 'ausfall' || e.value === null || e.value === '' || Number.isNaN(Number(e.value))) continue;
              out.series.push({ area: area.name, areaId: area.id, list: tpl.list.name, field: f.label, key: `${area.id}|${tpl.list.name}|${f.label}`, ts: e.ts, date: d.date, slot: e.row_key, value: Number(e.value), min: f.config.min, max: f.config.max, target: f.config.target ?? null, unit: f.config.unit });
            }
          }
          if (f.type === 'number' && f.config.target !== null && f.config.target !== undefined) {
            const key = `${area.name}|${tpl.list.name}|${f.label}`;
            const cur = belowMap.get(key) || { area: area.name, list: tpl.list.name, point: f.label, target: f.config.target, unit: f.config.unit, count: 0, total: 0, withAction: 0 };
            for (const e of es) {
              if (e.status === 'ausfall' || e.value === null || e.value === '') continue;
              cur.total += 1;
              if (!belowTarget(f, e)) continue;
              cur.count += 1;
              if (e.action && e.action.trim()) cur.withAction += 1;
            }
            belowMap.set(key, cur);
          }
          for (const e of es) {
            if (!isDeviation(f, e)) continue;
            const point = f.type === 'checklist' ? `${f.label}: ${f.config.rows.find((r) => r.id === e.row_key)?.label || e.row_key}` : f.label;
            const key = `${area.name}|${tpl.list.name}|${point}`;
            const cur = devMap.get(key) || { area: area.name, list: tpl.list.name, point, count: 0, withAction: 0 };
            cur.count += 1;
            if (e.action && e.action.trim()) cur.withAction += 1;
            devMap.set(key, cur);
          }
        }
      }
    }
    out.series.sort((a, b) => (a.ts < b.ts ? -1 : 1));
    out.belowTarget = [...belowMap.values()].filter((b) => b.total > 0).sort((a, b) => b.count - a.count);
    out.deviations = [...devMap.values()].sort((a, b) => b.count - a.count);
    return out;
  }

  return { compute };
}

module.exports = { createStats };
