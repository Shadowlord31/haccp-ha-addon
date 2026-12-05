const test = require('node:test');
const assert = require('node:assert');
const { start } = require('./helper');
const { entryLine } = require('../lib/pdf');

async function setup(requireAction = false) {
  const s = await start();
  await s.admin();
  s.events = [];
  s.ctx.ha.fireEvent = async (type, data) => { s.events.push({ type, data }); };
  const area = (await s.call('POST', 'admin/areas', { name: 'Bereich A' })).body;
  const mod = (await s.call('POST', 'admin/lists', { areaId: area.id, name: 'Modul A' })).body;
  const a = (await s.call('POST', 'admin/fields', { listId: mod.id, type: 'number', label: 'Wert A', required: true, config: { unit: '°C', target: '80', requireAction } })).body;
  const b = (await s.call('POST', 'admin/fields', { listId: mod.id, type: 'number', label: 'Wert B', required: true, config: { unit: '°C', target: 60, requireAction } })).body;
  await s.call('POST', 'admin/staff', { name: 'Test Person' });
  return { s, area, mod, a, b };
}

test('Zahlenfeld: Sollwert ist nur ein Hinweis, Wert darunter wird markiert und der Abschluss klappt', async () => {
  const { s, area, a, b } = await setup();
  assert.equal(a.config.target, 80);
  assert.equal(a.config.requireAction, false);
  const day = (await s.call('GET', `day?areaId=${area.id}`)).body;
  const dayId = day.lists[0].day.id;
  const low = await s.call('PUT', 'day/entry', { dayId, fieldId: a.id, value: '70,5', by: 'Test Person', comment: 'Salz nachgefüllt' });
  assert.equal(low.status, 200);
  assert.equal(low.body.value, '70.5');
  assert.equal(low.body.below, true);
  assert.equal(low.body.deviation, false);
  const ok = await s.call('PUT', 'day/entry', { dayId, fieldId: b.id, value: '61', by: 'Test Person' });
  assert.equal(ok.body.below, false);
  assert.equal(s.events.length, 0);
  const view = (await s.call('GET', `day?areaId=${area.id}`)).body;
  assert.equal(view.lists[0].entries.find((e) => e.field_id === a.id).below, true);
  const close = await s.call('POST', 'day/close', { areaId: area.id, by: 'Test Person' });
  assert.equal(close.status, 200);
  s.close();
});

test('Zahlenfeld: Schalter "Korrekturmaßnahme verlangen" macht die Maßnahme nur unter Soll zur Pflicht', async () => {
  const { s, area, a, b } = await setup(true);
  const dayId = (await s.call('GET', `day?areaId=${area.id}`)).body.lists[0].day.id;
  await s.call('PUT', 'day/entry', { dayId, fieldId: a.id, value: '70', by: 'Test Person' });
  await s.call('PUT', 'day/entry', { dayId, fieldId: b.id, value: '65', by: 'Test Person' });
  const fail = await s.call('POST', 'day/close', { areaId: area.id, by: 'Test Person' });
  assert.equal(fail.status, 409);
  assert.deepEqual(fail.body.missing, ['Modul A: Wert A: Korrekturmaßnahme fehlt']);
  await s.call('PUT', 'day/entry', { dayId, fieldId: a.id, action: 'Tab gewechselt', by: 'Test Person' });
  assert.equal((await s.call('POST', 'day/close', { areaId: area.id, by: 'Test Person' })).status, 200);
  s.close();
});

test('Zahlenfeld: Text statt Zahl wird abgelehnt, leerer Sollwert ist erlaubt', async () => {
  const { s, area, mod, a } = await setup();
  const dayId = (await s.call('GET', `day?areaId=${area.id}`)).body.lists[0].day.id;
  assert.equal((await s.call('PUT', 'day/entry', { dayId, fieldId: a.id, value: 'warm', by: 'Test Person' })).status, 400);
  const free = (await s.call('POST', 'admin/fields', { listId: mod.id, type: 'number', label: 'Ohne Soll', config: { unit: '' } })).body;
  assert.equal(free.config.target, null);
  await s.call('GET', `day?areaId=${area.id}`);
  assert.equal((await s.call('PUT', 'day/entry', { dayId, fieldId: free.id, value: '1', by: 'Test Person' })).body.below, false);
  s.close();
});

test('Module erscheinen heute sofort: anlegen, umbenennen, sortieren, Felder ändern, deaktivieren', async () => {
  const { s, area, mod } = await setup();
  const names = async () => (await s.call('GET', `day?areaId=${area.id}`)).body.lists.map((l) => l.template.list.name);
  assert.deepEqual(await names(), ['Modul A']);
  const m2 = (await s.call('POST', 'admin/lists', { areaId: area.id, name: 'Modul B' })).body;
  assert.deepEqual(await names(), ['Modul A', 'Modul B']);
  await s.call('POST', 'admin/lists/order', { areaId: area.id, ids: [m2.id, mod.id] });
  assert.deepEqual(await names(), ['Modul B', 'Modul A']);
  await s.call('PATCH', `admin/lists/${m2.id}`, { name: 'Modul C' });
  assert.deepEqual(await names(), ['Modul C', 'Modul A']);
  const f = (await s.call('POST', 'admin/fields', { listId: m2.id, type: 'text', label: 'Notiz' })).body;
  const day = (await s.call('GET', `day?areaId=${area.id}`)).body;
  assert.equal(day.lists[0].template.fields.length, 1);
  await s.call('PATCH', `admin/fields/${f.id}`, { label: 'Notiz neu' });
  assert.equal((await s.call('GET', `day?areaId=${area.id}`)).body.lists[0].template.fields[0].label, 'Notiz neu');
  await s.call('PATCH', `admin/lists/${m2.id}`, { active: false });
  assert.deepEqual(await names(), ['Modul A']);
  s.close();
});

test('Statistik und PDF führen Werte unter Soll', async () => {
  const { s, area, a, b } = await setup();
  const dayId = (await s.call('GET', `day?areaId=${area.id}`)).body.lists[0].day.id;
  await s.call('PUT', 'day/entry', { dayId, fieldId: a.id, value: '70', by: 'Test Person' });
  await s.call('PUT', 'day/entry', { dayId, fieldId: b.id, value: '61', by: 'Test Person' });
  const st = (await s.call('GET', 'stats?from=2026-01-15&to=2026-01-15')).body;
  const rowA = st.belowTarget.find((x) => x.point === 'Wert A');
  assert.deepEqual([rowA.total, rowA.count, rowA.target], [1, 1, 80]);
  assert.equal(st.belowTarget.find((x) => x.point === 'Wert B').count, 0);
  assert.equal(st.series.find((p) => p.field === 'Wert A').target, 80);
  const entry = { value: '70', status: 'ok', by: 'Test Person', ts: null };
  assert.match(entryLine(a, entry), /70 °C.*UNTER SOLL/);
  assert.doesNotMatch(entryLine(b, { ...entry, value: '61' }), /UNTER SOLL/);
  s.close();
});
