const test = require('node:test');
const assert = require('node:assert');
const { start } = require('./helper');

const relogin = async (s) => { s.token = (await s.call('POST', 'admin/login', { pin: '1234' })).body.token; };

async function setup() {
  const s = await start();
  await s.admin();
  s.events = [];
  s.ctx.ha.fireEvent = async (type, data) => { s.events.push({ type, data }); };
  const area = (await s.call('POST', 'admin/areas', { name: 'Bereich A' })).body;
  const list = (await s.call('POST', 'admin/lists', { areaId: area.id, name: 'Testliste' })).body;
  const temp = (await s.call('POST', 'admin/fields', { listId: list.id, type: 'temp_manual', label: 'Temp', required: true, config: { min: 0, max: 7 } })).body;
  const check = (await s.call('POST', 'admin/fields', { listId: list.id, type: 'checklist', label: 'Prüfung', required: true, config: { rows: [{ label: 'Eins' }, { label: 'Zwei' }], answers: ['ok', 'nicht ok'], deviation: ['nicht ok'] } })).body;
  await s.call('POST', 'admin/staff', { name: 'Test Person' });
  return { s, area, list, temp, check };
}

test('Tag wird mit Vorlage angelegt, Eintrag gespeichert, Abweichung braucht Maßnahme', async () => {
  const { s, area, temp, check } = await setup();
  s.clock.t += 86400000; await relogin(s); // Liste gilt ab dem Folgetag
  const day = (await s.call('GET', `day?areaId=${area.id}`)).body;
  assert.equal(day.lists.length, 1);
  assert.equal(day.progress.total, 3);
  const dayId = day.lists[0].day.id;
  const noName = await s.call('PUT', 'day/entry', { dayId, fieldId: temp.id, value: '4', by: 'Fremd' });
  assert.equal(noName.status, 400);
  const e = await s.call('PUT', 'day/entry', { dayId, fieldId: temp.id, value: '9,5', by: 'Test Person' });
  assert.equal(e.body.deviation, true);
  assert.equal(e.body.value, '9.5');
  assert.equal(s.events[0].type, 'haccp_abweichung');
  const rows = check.config.rows;
  for (const r of rows) await s.call('PUT', 'day/entry', { dayId, fieldId: check.id, rowKey: r.id, value: 'ok', by: 'Test Person' });
  const close1 = await s.call('POST', 'day/close', { areaId: area.id, by: 'Test Person' });
  assert.equal(close1.status, 409);
  assert.ok(close1.body.missing.some((m) => m.includes('Korrekturmaßnahme')));
  await s.call('PUT', 'day/entry', { dayId, fieldId: temp.id, action: 'Tür geschlossen, neu messen', by: 'Test Person' });
  const close2 = await s.call('POST', 'day/close', { areaId: area.id, by: 'Test Person' });
  assert.equal(close2.status, 200);
  assert.equal(close2.body.status, 'closed');
  assert.equal(s.events.at(-1).type, 'haccp_abschluss');
  const locked = await s.call('PUT', 'day/entry', { dayId, fieldId: temp.id, value: '3', by: 'Test Person' });
  assert.equal(locked.status, 423);
  s.close();
});

test('Korrektur nur mit Begründung, alter Wert bleibt sichtbar', async () => {
  const { s, area, temp, check } = await setup();
  s.clock.t += 86400000; await relogin(s);
  const day = (await s.call('GET', `day?areaId=${area.id}`)).body;
  const dayId = day.lists[0].day.id;
  await s.call('PUT', 'day/entry', { dayId, fieldId: temp.id, value: '4', by: 'Test Person' });
  for (const r of check.config.rows) await s.call('PUT', 'day/entry', { dayId, fieldId: check.id, rowKey: r.id, value: 'ok', by: 'Test Person' });
  await s.call('POST', 'day/close', { areaId: area.id, by: 'Test Person' });
  const noReason = await s.call('POST', 'admin/corrections', { dayId, fieldId: temp.id, value: '5', reason: ' ' });
  assert.equal(noReason.status, 400);
  const ok = await s.call('POST', 'admin/corrections', { dayId, fieldId: temp.id, value: '5', reason: 'Tippfehler' });
  assert.equal(ok.status, 200);
  const list = (await s.call('GET', 'admin/corrections')).body;
  assert.equal(list.length, 1);
  assert.equal(list[0].old, '4');
  assert.equal(list[0].new, '5');
  s.close();
});

test('Späte Eingabe trägt Nachtrag, überfällige Tage und Ruhetage', async () => {
  const { s, area, temp } = await setup();
  s.clock.t += 86400000; await relogin(s);
  const day = (await s.call('GET', `day?areaId=${area.id}`)).body;
  const dayId = day.lists[0].day.id;
  s.clock.t += 86400000; await relogin(s);
  const ov = (await s.call('GET', `overview?areaId=${area.id}`)).body;
  assert.deepEqual(ov.overdue, [day.date]);
  const e = await s.call('PUT', 'day/entry', { dayId, fieldId: temp.id, value: '4', by: 'Test Person' });
  assert.equal(e.body.late, 1);
  const future = await s.call('GET', `day?areaId=${area.id}&date=2099-01-01`);
  assert.equal(future.status, 400);
  s.close();
});

test('Heute neu aufbauen übernimmt neue Felder und erhält Werte', async () => {
  const { s, area, list, temp } = await setup();
  s.clock.t += 86400000; await relogin(s);
  const day = (await s.call('GET', `day?areaId=${area.id}`)).body;
  const dayId = day.lists[0].day.id;
  await s.call('PUT', 'day/entry', { dayId, fieldId: temp.id, value: '4', by: 'Test Person' });
  await s.call('POST', 'admin/fields', { listId: list.id, type: 'text', label: 'Notiz', config: {} });
  const same = (await s.call('GET', `day?areaId=${area.id}`)).body;
  assert.equal(same.lists[0].template.fields.length, 2);
  const re = await s.call('POST', 'day/rebuild', { areaId: area.id, by: 'Test Person' });
  assert.equal(re.body.lists[0].template.fields.length, 3);
  assert.equal(re.body.lists[0].entries[0].value, '4');
  s.close();
});

test('Neue Felder erscheinen heute sofort, solange der Tag leer ist', async () => {
  const { s, area, list, temp } = await setup();
  const before = (await s.call('GET', `day?areaId=${area.id}`)).body;
  assert.equal(before.lists[0].template.fields.length, 2);
  await s.call('POST', 'admin/fields', { listId: list.id, type: 'text', label: 'Notiz', config: {} });
  const empty = (await s.call('GET', `day?areaId=${area.id}`)).body;
  assert.equal(empty.lists[0].template.fields.length, 3);
  await s.call('PUT', 'day/entry', { dayId: empty.lists[0].day.id, fieldId: temp.id, value: '4', by: 'Test Person' });
  await s.call('POST', 'admin/fields', { listId: list.id, type: 'text', label: 'Zweite Notiz', config: {} });
  const filled = (await s.call('GET', `day?areaId=${area.id}`)).body;
  assert.equal(filled.lists[0].template.fields.length, 3);
  s.close();
});
