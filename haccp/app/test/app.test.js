const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSimulatedClient, createSupervisorClient } = require('../lib/ha');
const { start } = require('./helper');

test('Status liefert Version, Datenbank und Simulation', async () => {
  const s = await start();
  try {
    const r = await s.call('GET', 'status', undefined, { 'X-Ingress-Path': '/api/hassio_ingress/abc' });
    assert.equal(r.body.version, '9.9.9');
    assert.equal(r.body.db.schemaVersion, 3);
    assert.equal(r.body.ha.mode, 'simulation');
    assert.equal(r.body.ingressPath, '/api/hassio_ingress/abc');
  } finally { s.close(); }
});

test('Außerhalb des Entwicklungsmodus sind Verbindungen von localhost gesperrt', async () => {
  const s = await start({ app: { devMode: false } });
  try {
    assert.equal((await s.call('GET', 'status')).status, 403);
  } finally { s.close(); }
});

test('Startseite nutzt relative Pfade', async () => {
  const s = await start();
  try {
    const html = await (await fetch(`${s.url}/`)).text();
    assert.match(html, /href="style\.css"/);
    assert.match(html, /src="js\/main\.js"/);
    const api = await (await fetch(`${s.url}/js/api.js`)).text();
    assert.match(api, /fetch\(`api\//);
  } finally { s.close(); }
});

test('Simulierte Sensoren: Werte und Ausfall', async () => {
  const ha = createSimulatedClient();
  assert.ok((await ha.listSensors()).length >= 3);
  assert.equal((await ha.getState('sensor.sim_ausfall')).state, 'unavailable');
  assert.ok(!Number.isNaN(Number((await ha.getState('sensor.sim_kuehlhaus')).state)));
  assert.equal(await ha.getState('sensor.gibt_es_nicht'), null);
});

test('Supervisor-Client sendet Token und nutzt die Core-API-URL', async () => {
  const calls = [];
  const ha = createSupervisorClient({
    token: 'T',
    fetchImpl: async (url, opts) => {
      calls.push({ url, auth: opts.headers.Authorization });
      return { ok: true, status: 200, json: async () => ({ version: '2026.11.0' }) };
    },
  });
  assert.equal((await ha.ping()).ok, true);
  assert.equal(calls[0].url, 'http://supervisor/core/api/config');
  assert.equal(calls[0].auth, 'Bearer T');
});

test('audit_log ist nur anhängbar', async () => {
  const s = await start();
  try {
    s.db.prepare("INSERT INTO audit_log (actor, action) VALUES ('test', 'x')").run();
    assert.throws(() => s.db.prepare('UPDATE audit_log SET action = ?').run('y'), /nur anhängbar/);
    assert.throws(() => s.db.prepare('DELETE FROM audit_log').run(), /nur anhängbar/);
  } finally { s.close(); }
});
