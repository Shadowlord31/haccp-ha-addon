import { h, clear, fmtDate, add } from './dom.js';
import { api } from './api.js';

let chartLib = null;
const charts = [];

function loadChart() {
  if (window.Chart) return Promise.resolve(window.Chart);
  if (!chartLib) {
    chartLib = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/chart.umd.js';
      s.onload = () => resolve(window.Chart);
      s.onerror = () => reject(new Error('Diagramme konnten nicht geladen werden'));
      document.head.append(s);
    });
  }
  return chartLib;
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const shift = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return iso(d); };

export async function renderStats(view, areas) {
  charts.splice(0).forEach((c) => c.destroy());
  clear(view);
  const areaSel = h('select', {}, h('option', { value: '' }, 'Alle Bereiche'), areas.map((a) => h('option', { value: a.id }, a.name)));
  const from = h('input', { type: 'date', value: shift(-29) });
  const to = h('input', { type: 'date', value: shift(0) });
  const out = h('div');
  const run = async () => {
    clear(out);
    add(out, h('div', { class: 'msg' }, 'Lädt …'));
    try {
      const data = await api('GET', `stats?from=${from.value}&to=${to.value}${areaSel.value ? `&areaId=${areaSel.value}` : ''}`);
      clear(out);
      await draw(out, data);
    } catch (e) {
      clear(out);
      add(out, h('div', { class: 'msg err' }, e.message));
    }
  };
  const quick = (label, f, t) => h('button', { class: 'small', onClick: () => { from.value = f; to.value = t; run(); } }, label);
  add(view, h('div', { class: 'card' }, h('h2', {}, 'Statistik'),
    h('div', { class: 'row' }, areaSel, from, to, h('button', { class: 'pri', onClick: run }, 'Anzeigen')),
    h('div', { class: 'row' }, quick('7 Tage', shift(-6), shift(0)), quick('30 Tage', shift(-29), shift(0)), quick('90 Tage', shift(-89), shift(0)))), out);
  run();
}

async function draw(out, data) {
  add(out, h('div', { class: 'card' }, h('h3', {}, 'Tagesabschluss'),
    h('table', {},
      h('thead', {}, h('tr', {}, ['Bereich', 'Erwartet', 'Abgeschlossen', 'Quote', 'Zu spät', 'Offen', 'Fehlend', 'Ruhetage'].map((t) => h('th', {}, t)))),
      h('tbody', {}, data.areas.map((a) => h('tr', {},
        h('td', {}, a.name), h('td', {}, a.expected), h('td', {}, a.closed), h('td', {}, a.quota === null ? '–' : `${a.quota} %`), h('td', {}, a.closedLate),
        h('td', {}, a.open.length ? a.open.map(fmtDate).join(', ') : '–'), h('td', {}, a.missing.length ? a.missing.map(fmtDate).join(', ') : '–'), h('td', {}, a.rest)))))));

  const keys = [...new Set(data.series.map((p) => p.key))];
  if (keys.length) {
    const Chart = await loadChart();
    for (const key of keys) {
      const pts = data.series.filter((p) => p.key === key);
      const first = pts[0];
      const canvas = h('canvas', { height: '110' });
      add(out, h('div', { class: 'card' }, h('h3', {}, `${first.field} (${first.list}, ${first.area})`), canvas));
      const labels = pts.map((p) => `${fmtDate(p.date)} ${p.slot && /^\d\d:\d\d$/.test(p.slot) ? p.slot : ''}`.trim());
      const datasets = [{ label: `Messwert ${first.unit}`, data: pts.map((p) => p.value), borderColor: '#03a9f4', backgroundColor: '#03a9f4', tension: 0.2, pointRadius: 3 }];
      if (first.target !== null && first.target !== undefined) datasets.push({ label: 'Soll', data: pts.map(() => first.target), borderColor: '#4caf50', borderDash: [6, 4], pointRadius: 0 });
      if (first.max !== null && first.max !== undefined) datasets.push({ label: 'Obergrenze', data: pts.map(() => first.max), borderColor: '#c62828', borderDash: [6, 4], pointRadius: 0 });
      if (first.min !== null && first.min !== undefined) datasets.push({ label: 'Untergrenze', data: pts.map(() => first.min), borderColor: '#ef6c00', borderDash: [6, 4], pointRadius: 0 });
      charts.push(new Chart(canvas, { type: 'line', data: { labels, datasets }, options: { responsive: true, animation: false } }));
    }
  } else {
    add(out, h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Keine Temperaturwerte im Zeitraum.')));
  }

  add(out, h('div', { class: 'card' }, h('h3', {}, 'Unter Soll'),
    data.belowTarget.length ? h('table', {},
      h('thead', {}, h('tr', {}, ['Bereich', 'Modul', 'Feld', 'Soll', 'Messungen', 'unter Soll', 'mit Maßnahme'].map((t) => h('th', {}, t)))),
      h('tbody', {}, data.belowTarget.map((b) => h('tr', {}, h('td', {}, b.area), h('td', {}, b.list), h('td', {}, b.point), h('td', {}, `${b.target}${b.unit ? ` ${b.unit}` : ''}`), h('td', {}, b.total), h('td', {}, b.count), h('td', {}, b.withAction)))))
      : h('p', { class: 'muted' }, 'Keine Felder mit Sollwert oder keine Messungen im Zeitraum.')),
    h('div', { class: 'card' }, h('h3', {}, 'Abweichungen je Kontrollpunkt'),
    data.deviations.length ? h('table', {},
      h('thead', {}, h('tr', {}, ['Bereich', 'Modul', 'Kontrollpunkt', 'Anzahl', 'mit Maßnahme'].map((t) => h('th', {}, t)))),
      h('tbody', {}, data.deviations.map((d) => h('tr', {}, h('td', {}, d.area), h('td', {}, d.list), h('td', {}, d.point), h('td', {}, d.count), h('td', {}, d.withAction)))))
      : h('p', { class: 'muted' }, 'Keine Abweichungen im Zeitraum.')));
}
