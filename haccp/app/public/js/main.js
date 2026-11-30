import { h, clear } from './dom.js';
import { api } from './api.js';
import { renderAdmin } from './admin.js';

const view = document.getElementById('view');
const tabs = document.getElementById('tabs');
let areas = [];
let current = localStorage.getItem('haccpTab') || '';

export function who() { return localStorage.getItem('haccpName') || ''; }

async function renderWho() {
  const box = document.getElementById('who');
  clear(box);
  let names = [];
  try { names = await api('GET', 'staff'); } catch { /* offline */ }
  const sel = h('select', { onChange: (e) => { localStorage.setItem('haccpName', e.target.value); } },
    h('option', { value: '' }, 'Name wählen'),
    names.map((n) => h('option', { value: n, selected: n === who() }, n)));
  box.append(sel);
}

function drawTabs() {
  clear(tabs);
  for (const a of areas) tabs.append(h('button', { class: `tab ${current === `a${a.id}` ? 'on' : ''}`, onClick: () => go(`a${a.id}`) }, a.name));
  tabs.append(h('button', { class: `tab ${current === 'stats' ? 'on' : ''}`, onClick: () => go('stats') }, 'Statistik'));
  tabs.append(h('button', { class: `tab ${current === 'admin' ? 'on' : ''}`, onClick: () => go('admin') }, 'Admin'));
}

async function go(tab) {
  current = tab;
  localStorage.setItem('haccpTab', tab);
  drawTabs();
  clear(view);
  if (tab === 'admin') { await renderAdmin(view); renderWho(); return; }
  if (tab === 'stats') { view.append(h('div', { class: 'msg' }, 'Statistik folgt in einer späteren Phase.')); return; }
  const area = areas.find((a) => `a${a.id}` === tab);
  if (area) view.append(h('div', { class: 'msg' }, `Tagesliste für "${area.name}" folgt in einer späteren Phase.`));
}

async function start() {
  try {
    areas = await api('GET', 'areas');
    const st = await api('GET', 'status');
    document.getElementById('foot').textContent = `HACCP ${st.version}${st.devMode ? ' (Entwicklungsmodus)' : ''}`;
  } catch (e) {
    view.textContent = `Fehler: ${e.message}`;
    return;
  }
  if (!current || (current.startsWith('a') && !areas.find((a) => `a${a.id}` === current))) current = areas[0] ? `a${areas[0].id}` : 'admin';
  renderWho();
  go(current);
}

start();
