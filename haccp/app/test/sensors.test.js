const test = require('node:test');
const assert = require('node:assert');
const { start } = require('./helper');

async function setup(sensor = 'sensor.sim_kuehlhaus') {
  const s = await start();
  await s.admin();
  const area = (await s.call('POST', 'admin/areas', { name: 'Bereich A' })).body;
  const list = (await s.call('POST', 'admin/lists', { areaId: area.id, name: 'Messliste' })).body;
  const f = (await s.call('POST', 'admin/fields', { listId: list.id, type: 'temp_ha', label: 'Kühlung', config: { sensor, times: ['06:00', '09:45', '10:00', '23:00'], min: 0, max: 7 } })).body;
  await s.call('POST', 'admin/staff', { name: 'Test Person' });
  s.clock.t += 86400000;
  s.token = (await s.call('POST', 'admin/login', { pin: '1234' })).body.token;
  return { s, area, list, f };
}

test('Messzeiten werden automatisch erfasst, verpasste als Ausfall markiert', async () => {
  const { s, area } = await setup();
  const n = await s.ctx.sensors.tick();
  assert.equal(n, 3);
  const day = (await s.call('GET', `day?areaId=${area.id}`)).body;
  const by = Object.fromEntries(day.lists[0].entries.map((e) => [e.row_key, e]));
  assert.equal(by['06:00'].status, 'ausfall');
  assert.equal(by['09:45'].source, 'ha');
  assert.ok(by['10:00'].value);
  assert.equal(by['23:00'], undefined);
  assert.equal(await s.ctx.sensors.tick(), 0);
  s.close();
});

test('Automatische Werte nicht überschreibbar, Ausfall manuell nachtragbar', async () => {
  const { s, area, f } = await setup();
  await s.ctx.sensors.tick();
  const day = (await s.call('GET', `day?areaId=${area.id}`)).body;
  const dayId = day.lists[0].day.id;
  const over = await s.call('PUT', 'day/entry', { dayId, fieldId: f.id, rowKey: '10:00', value: '1', by: 'Test Person' });
  assert.equal(over.status, 409);
  const com = await s.call('PUT', 'day/entry', { dayId, fieldId: f.id, rowKey: '10:00', comment: 'Tür offen', by: 'Test Person' });
  assert.equal(com.status, 200);
  assert.equal(com.body.source, 'ha');
  const man = await s.call('PUT', 'day/entry', { dayId, fieldId: f.id, rowKey: '06:00', value: '3,2', by: 'Test Person' });
  assert.equal(man.body.source, 'manuell');
  assert.equal(man.body.status, 'ok');
  const again = await s.call('POST', 'day/measure', { dayId, fieldId: f.id, rowKey: '10:00', by: 'Test Person' });
  assert.equal(again.status, 409);
  s.close();
});

test('Ausgefallener Sensor wird als Ausfall markiert, Jetzt abrufen füllt Messzeit', async () => {
  const { s, area, f } = await setup('sensor.sim_ausfall');
  await s.ctx.sensors.tick();
  const day = (await s.call('GET', `day?areaId=${area.id}`)).body;
  assert.ok(day.lists[0].entries.every((e) => e.status === 'ausfall'));
  const dayId = day.lists[0].day.id;
  const r = await s.call('POST', 'day/measure', { dayId, fieldId: f.id, rowKey: '23:00', by: 'Test Person' });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'ausfall');
  s.close();
});

test('Tabellenfeld speichert Zeilen und Spalten', async () => {
  const s = await start();
  await s.admin();
  const area = (await s.call('POST', 'admin/areas', { name: 'Bereich A' })).body;
  const list = (await s.call('POST', 'admin/lists', { areaId: area.id, name: 'Tab' })).body;
  const f = (await s.call('POST', 'admin/fields', { listId: list.id, type: 'table', label: 'Lieferungen', config: { columns: [{ label: 'Ware' }, { label: 'Menge', type: 'number' }] } })).body;
  await s.call('POST', 'admin/staff', { name: 'Test Person' });
  s.clock.t += 86400000;
  const day = (await s.call('GET', `day?areaId=${area.id}`)).body;
  const dayId = day.lists[0].day.id;
  const [c1, c2] = f.config.columns;
  assert.equal((await s.call('PUT', 'day/entry', { dayId, fieldId: f.id, rowKey: 'z1', col: c1.key, value: 'Test', by: 'Test Person' })).status, 200);
  assert.equal((await s.call('PUT', 'day/entry', { dayId, fieldId: f.id, rowKey: 'z1', col: c2.key, value: 'abc', by: 'Test Person' })).status, 400);
  assert.equal((await s.call('PUT', 'day/entry', { dayId, fieldId: f.id, rowKey: 'z1', col: c2.key, value: '2,5', by: 'Test Person' })).body.value, '2.5');
  s.close();
});
