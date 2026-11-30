import { api } from './api.js';

const KEY = 'haccpQueue';
const listeners = new Set();
let flushing = false;

const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const save = (q) => localStorage.setItem(KEY, JSON.stringify(q));

export const pending = () => load().length;
export const onSync = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (state) => listeners.forEach((fn) => fn(state));

export function enqueue(item) {
  const q = load();
  const same = q.findIndex((x) => x.dayId === item.dayId && x.fieldId === item.fieldId && x.rowKey === item.rowKey && x.col === item.col && x.by === item.by);
  const full = { ...item, clientTs: new Date().toISOString() };
  if (same >= 0) q[same] = { ...q[same], ...full, clientTs: q[same].clientTs };
  else q.push(full);
  save(q);
  emit('wartet');
  return flush();
}

export async function flush() {
  if (flushing) return;
  flushing = true;
  let result = 'ok';
  try {
    for (;;) {
      const q = load();
      if (!q.length) break;
      try {
        await api('PUT', 'day/entry', q[0]);
      } catch (e) {
        if (e.status && e.status < 500) {
          const rest = load().slice(1);
          save(rest);
          emit({ error: e.message });
          continue;
        }
        result = 'offline';
        break;
      }
      save(load().slice(1));
    }
  } finally {
    flushing = false;
  }
  emit(result === 'ok' ? 'gespeichert' : 'offline');
}

window.addEventListener('online', flush);
setInterval(() => { if (pending()) flush(); }, 15000);
