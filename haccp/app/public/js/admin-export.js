import { h } from './dom.js';

export function drawExport(view) {
  view.append(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'PDF-Export folgt in einer späteren Phase.')));
}

export function drawCorrections(view) {
  view.append(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Korrekturen folgen in einer späteren Phase.')));
}
