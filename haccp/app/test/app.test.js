const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../lib/db');
const { createSimulatedClient, createSupervisorClient } = require('../lib/ha');
const { createApp } = require('../app');

function start(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haccp-'));
  const db = openDb(dir);
  const app = createApp({ db, ha: createSimulatedClient(), version: '9.9.9', devMode: true, ...opts });
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}`,
      db,
      close: () => { server.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); },
    }));
  });
}

test('Status liefert Version, Datenbank und Simulation', async () => {
  const s = await start();
  try {
    const body = await (await fetch(`${s.url}/api/status`, { headers: { 'X-Ingress-Path': '/api/hassio_ingress/abc' } })).json();
    assert.equal(body.version, '9.9.9');
    assert.equal(body.db.schemaVersion, 1);
    assert.equal(body.ha.mode, 'simulation');
    assert.equal(body.ha.ok, true);
    assert.equal(body.ingressPath, '/api/hassio_ingress/abc');
  } finally { s.close(); }
});

test('Außerhalb des Entwicklungsmodus sind Verbindungen von localhost gesperrt', async () => {
  const s = await start({ devMode: false });
  try {
    const res = await fetch(`${s.url}/api/status`);
    assert.equal(res.status, 403);
  } finally { s.close(); }
});

test('Startseite wird ausgeliefert und nutzt relative Pfade', async () => {
  const s = await start();
  try {
    const html = await (await fetch(`${s.url}/`)).text();
    assert.match(html, /fetch\('api\/status'\)/);
    assert.doesNotMatch(html, /fetch\('\//);
  } finally { s.close(); }
});

test('Simulierte Sensoren: Werte und Ausfall', async () => {
  const ha = createSimulatedClient();
  const sensors = await ha.listSensors();
  assert.ok(sensors.length >= 3);
  const ausfall = await ha.getState('sensor.sim_ausfall');
  assert.equal(ausfall.state, 'unavailable');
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
  const r = await ha.ping();
  assert.equal(r.ok, true);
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
