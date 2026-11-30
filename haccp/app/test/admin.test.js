const { test } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helper');

test('Admin: ohne Anmeldung kein Zugriff, PIN-Setup und Login', async () => {
  const s = await start();
  try {
    assert.equal((await s.call('GET', 'admin/state')).status, 401);
    assert.equal((await s.call('POST', 'admin/setup', { pin: 'abc' })).status, 400);
    const setup = await s.call('POST', 'admin/setup', { pin: '4711' });
    assert.equal(setup.status, 200);
    assert.equal((await s.call('POST', 'admin/setup', { pin: '9999' })).status, 409);
    assert.equal((await s.call('POST', 'admin/login', { pin: '0000' })).status, 401);
    const ok = await s.call('POST', 'admin/login', { pin: '4711' });
    s.token = ok.body.token;
    assert.equal((await s.call('GET', 'admin/state')).status, 200);
  } finally { s.close(); }
});

test('Admin: zu viele falsche PINs werden gebremst', async () => {
  const s = await start();
  try {
    await s.call('POST', 'admin/setup', { pin: '4711' });
    for (let i = 0; i < 5; i++) await s.call('POST', 'admin/login', { pin: '0000' });
    assert.equal((await s.call('POST', 'admin/login', { pin: '4711' })).status, 429);
  } finally { s.close(); }
});

test('Bereiche, Listen, Felder anlegen, sortieren, kopieren, deaktivieren', async () => {
  const s = await (await start()).admin();
  try {
    const a = (await s.call('POST', 'admin/areas', { name: 'Testbereich A' })).body;
    assert.equal((await s.call('POST', 'admin/areas', { name: 'Testbereich A' })).status, 409);
    const l = (await s.call('POST', 'admin/lists', { areaId: a.id, name: 'Testliste' })).body;
    const f1 = (await s.call('POST', 'admin/fields', { listId: l.id, type: 'temp_manual', label: 'Wert 1', config: { min: '2', max: '8' } })).body;
    const f2 = (await s.call('POST', 'admin/fields', { listId: l.id, type: 'checklist', label: 'Prüfung', config: { rows: [{ label: 'Punkt 1' }, { label: 'Punkt 2' }], answers: ['Ja', 'Nein'], deviation: ['Nein'] } })).body;
    assert.equal(f1.config.min, 2);
    assert.deepEqual(f2.config.rows.map((r) => r.id), ['r1', 'r2']);

    await s.call('POST', 'admin/fields/order', { listId: l.id, ids: [f2.id, f1.id] });
    let st = (await s.call('GET', 'admin/state')).body;
    assert.deepEqual(st.lists[0].fields.map((f) => f.id), [f2.id, f1.id]);

    const copy = (await s.call('POST', `admin/lists/${l.id}/copy`)).body;
    st = (await s.call('GET', 'admin/state')).body;
    assert.equal(st.lists.find((x) => x.id === copy.id).fields.length, 2);

    await s.call('PATCH', `admin/fields/${f1.id}`, { active: false });
    await s.call('PATCH', `admin/lists/${copy.id}`, { active: false });
    const pub = (await s.call('GET', 'areas')).body;
    assert.equal(pub[0].lists.length, 1);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'feld_geaendert'").get().n, 1);
  } finally { s.close(); }
});

test('Feldkonfiguration wird geprüft', async () => {
  const s = await (await start()).admin();
  try {
    const a = (await s.call('POST', 'admin/areas', { name: 'B' })).body;
    const l = (await s.call('POST', 'admin/lists', { areaId: a.id, name: 'L' })).body;
    const bad = (cfg, type = 'choice') => s.call('POST', 'admin/fields', { listId: l.id, type, label: 'x', config: cfg });
    assert.equal((await bad({ options: ['nur eine'] })).status, 400);
    assert.equal((await bad({ sensor: 'sensor.x', times: ['25:00'] }, 'temp_ha')).status, 400);
    assert.equal((await bad({ sensor: '', times: [] }, 'temp_ha')).status, 400);
    assert.equal((await bad({ columns: [] }, 'table')).status, 400);
    assert.equal((await bad({}, 'gibtsnicht')).status, 400);
  } finally { s.close(); }
});

test('Mitarbeiter, Einstellungen, Sensorsuche', async () => {
  const s = await (await start()).admin();
  try {
    await s.call('POST', 'admin/staff', { name: 'Person Eins' });
    const p2 = (await s.call('POST', 'admin/staff', { name: 'Person Zwei' })).body;
    await s.call('PATCH', `admin/staff/${p2.id}`, { active: false });
    assert.deepEqual((await s.call('GET', 'staff')).body, ['Person Eins']);

    assert.equal((await s.call('PATCH', 'admin/settings', { changeover: '25:00' })).status, 400);
    const st = (await s.call('PATCH', 'admin/settings', { changeover: '05:30', restWeekdays: [1], restDates: ['2026-12-24'] })).body;
    assert.equal(st.changeover, '05:30');
    assert.equal(st.pinSet, true);

    const sens = (await s.call('GET', 'admin/sensors?q=kuehlhaus')).body;
    assert.equal(sens.length, 1);
    assert.equal(sens[0].entity_id, 'sensor.sim_kuehlhaus');
  } finally { s.close(); }
});
