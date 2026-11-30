const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { start } = require('./helper');

async function setup() {
  const share = fs.mkdtempSync(path.join(os.tmpdir(), 'haccp-share-'));
  const s = await start({ app: { extra: { shareDir: share } } });
  await s.admin();
  s.events = [];
  s.ctx.ha.fireEvent = async (type, data) => { s.events.push({ type, data }); };
  const area = (await s.call('POST', 'admin/areas', { name: 'Bereich A' })).body;
  const list = (await s.call('POST', 'admin/lists', { areaId: area.id, name: 'Testliste' })).body;
  const temp = (await s.call('POST', 'admin/fields', { listId: list.id, type: 'temp_manual', label: 'Temp', config: { min: 0, max: 7 } })).body;
  await s.call('POST', 'admin/staff', { name: 'Test Person' });
  s.clock.t = new Date(2026, 0, 20, 10, 0).getTime();
  s.token = (await s.call('POST', 'admin/login', { pin: '1234' })).body.token;
  const day = (await s.call('GET', `day?areaId=${area.id}`)).body;
  await s.call('PUT', 'day/entry', { dayId: day.lists[0].day.id, fieldId: temp.id, value: '9', action: 'Neu eingestellt', by: 'Test Person' });
  return { s, area, share, day };
}

test('Zwischenexport erzeugt PDF zum Download', async () => {
  const { s, area } = await setup();
  const r = await s.call('POST', 'admin/exports', { areaId: area.id, from: '2026-01-01', to: '2026-01-31' });
  assert.equal(r.status, 201);
  assert.equal(r.body.nas_status, 'off');
  const dl = await s.call('GET', `admin/exports/${r.body.id}/download`);
  assert.equal(dl.status, 200);
  assert.equal(dl.body.subarray(0, 4).toString(), '%PDF');
  const bad = await s.call('POST', 'admin/exports', { areaId: area.id, from: '2026-02-01', to: '2026-01-01' });
  assert.equal(bad.status, 400);
  s.close();
});

test('NAS-Export braucht Markerdatei und überschreibt nie', async () => {
  const { s, area, share } = await setup();
  await s.call('PATCH', 'admin/settings', { nasEnabled: true });
  const noMarker = await s.call('POST', 'admin/exports', { areaId: area.id, from: '2026-01-01', to: '2026-01-31' });
  assert.equal(noMarker.body.nas_status, 'fehler');
  assert.equal(s.events.filter((e) => e.type === 'haccp_export_fehler').length, 1);
  assert.equal((await s.call('GET', 'admin/nas/check')).body.ok, false);
  fs.writeFileSync(path.join(share, '.haccp-ziel'), '');
  assert.equal((await s.call('GET', 'admin/nas/check')).body.ok, true);
  assert.equal(await s.ctx.exports.retryNas(), 1);
  const again = await s.call('POST', 'admin/exports', { areaId: area.id, from: '2026-01-01', to: '2026-01-31' });
  assert.equal(again.body.nas_status, 'ok');
  assert.equal(fs.readdirSync(path.join(share, '2026', '01')).length, 2);
  s.close();
});

test('Monatsexport holt den Vormonat nach, nur einmal', async () => {
  const { s } = await setup();
  s.clock.t = new Date(2026, 1, 1, 10, 0).getTime();
  assert.equal(await s.ctx.exports.runMonthly(), 1);
  assert.equal(await s.ctx.exports.runMonthly(), 0);
  s.token = (await s.call('POST', 'admin/login', { pin: '1234' })).body.token;
  const list = (await s.call('GET', 'admin/exports')).body;
  assert.equal(list[0].kind, 'monat');
  assert.equal(list[0].file, 'HACCP_Bereich_A_2026-01.pdf');
  s.close();
});
