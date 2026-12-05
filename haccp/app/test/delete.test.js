const test = require('node:test');
const assert = require('node:assert');
const { start } = require('./helper');

test('Löschen: leere Elemente werden gelöscht, belegte nur geschützt', async () => {
  const s = await start();
  try {
    await s.admin();
    const area = (await s.call('POST', 'admin/areas', { name: 'Bereich A' })).body;
    const mod = (await s.call('POST', 'admin/lists', { areaId: area.id, name: 'Modul A' })).body;
    const used = (await s.call('POST', 'admin/lists', { areaId: area.id, name: 'Modul B' })).body;
    const f1 = (await s.call('POST', 'admin/fields', { listId: mod.id, type: 'text', label: 'Feld 1' })).body;
    const f2 = (await s.call('POST', 'admin/fields', { listId: used.id, type: 'text', label: 'Feld 2' })).body;
    const st = (await s.call('POST', 'admin/staff', { name: 'Test Person' })).body;

    const day = (await s.call('GET', `day?areaId=${area.id}`)).body;
    const dayB = day.lists.find((l) => l.template.list.id === used.id).day.id;
    assert.equal((await s.call('PUT', 'day/entry', { dayId: dayB, fieldId: f2.id, value: 'x', by: 'Test Person' })).status, 200);

    assert.equal((await s.call('DELETE', `admin/fields/${f2.id}`)).status, 409);
    assert.equal((await s.call('DELETE', `admin/lists/${used.id}`)).status, 409);
    assert.equal((await s.call('DELETE', `admin/areas/${area.id}`)).status, 409);

    assert.equal((await s.call('DELETE', `admin/fields/${f1.id}`)).status, 200);
    assert.equal((await s.call('DELETE', `admin/lists/${mod.id}`)).status, 200);
    assert.equal((await s.call('DELETE', `admin/staff/${st.id}`)).status, 200);
    assert.equal((await s.call('DELETE', `admin/staff/${st.id}`)).status, 404);

    const state = (await s.call('GET', 'admin/state')).body;
    assert.ok(!state.lists.some((l) => l.id === mod.id));
    assert.equal(state.staff.length, 0);
    const log = s.ctx.db.prepare("SELECT action FROM audit_log WHERE action LIKE '%geloescht'").all().map((r) => r.action);
    assert.deepEqual(log.sort(), ['feld_geloescht', 'mitarbeiter_geloescht', 'modul_geloescht']);
  } finally { await s.close(); }
});

test('Löschen: leerer Bereich mit leerem Modul, Tagesansicht bleibt heil', async () => {
  const s = await start();
  try {
    await s.admin();
    const area = (await s.call('POST', 'admin/areas', { name: 'Bereich A' })).body;
    const mod = (await s.call('POST', 'admin/lists', { areaId: area.id, name: 'Modul A' })).body;
    await s.call('POST', 'admin/fields', { listId: mod.id, type: 'text', label: 'Feld 1' });
    assert.equal((await s.call('GET', `day?areaId=${area.id}`)).status, 200);
    assert.equal((await s.call('DELETE', `admin/areas/${area.id}`)).status, 409);
    assert.equal((await s.call('DELETE', `admin/lists/${mod.id}`)).status, 200);
    assert.equal((await s.call('DELETE', `admin/areas/${area.id}`)).status, 200);
    assert.equal((await s.call('GET', 'admin/state')).body.areas.length, 0);
  } finally { await s.close(); }
});
