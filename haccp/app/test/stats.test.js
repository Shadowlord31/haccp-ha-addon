const test = require('node:test');
const assert = require('node:assert');
const { start } = require('./helper');

test('Statistik: Abschlussquote, Temperaturreihe und Abweichungen', async () => {
  const s = await start();
  await s.admin();
  const area = (await s.call('POST', 'admin/areas', { name: 'Bereich A' })).body;
  const list = (await s.call('POST', 'admin/lists', { areaId: area.id, name: 'Testliste' })).body;
  const temp = (await s.call('POST', 'admin/fields', { listId: list.id, type: 'temp_manual', label: 'Temp', config: { min: 0, max: 7 } })).body;
  await s.call('POST', 'admin/staff', { name: 'Test Person' });
  const login = async () => { s.token = (await s.call('POST', 'admin/login', { pin: '1234' })).body.token; };
  const day = 86400000;
  s.clock.t += day; await login();
  for (const v of ['4', '9']) {
    const d = (await s.call('GET', `day?areaId=${area.id}`)).body;
    await s.call('PUT', 'day/entry', { dayId: d.lists[0].day.id, fieldId: temp.id, value: v, action: v === '9' ? 'Neu eingestellt' : undefined, by: 'Test Person' });
    assert.equal((await s.call('POST', 'day/close', { areaId: area.id, by: 'Test Person' })).status, 200);
    s.clock.t += day; await login();
  }
  s.clock.t += day; // ein Tag ohne Dokumentation
  const st = (await s.call('GET', `stats?areaId=${area.id}&from=2026-01-16&to=2026-01-20`)).body;
  assert.equal(st.areas[0].closed, 2);
  assert.equal(st.areas[0].expected, 3);
  assert.deepEqual(st.areas[0].missing, ['2026-01-18']);
  assert.equal(st.areas[0].quota, 66.7);
  assert.deepEqual(st.series.map((p) => p.value), [4, 9]);
  assert.equal(st.deviations[0].count, 1);
  assert.equal(st.deviations[0].withAction, 1);
  assert.equal((await s.call('GET', 'stats?from=2026-02-01&to=2026-01-01')).status, 400);
  s.close();
});
