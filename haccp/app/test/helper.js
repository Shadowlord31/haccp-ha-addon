const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../lib/db');
const { createSimulatedClient } = require('../lib/ha');
const { createApp } = require('../app');

async function start(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haccp-'));
  const db = openDb(dir);
  const clock = { t: opts.t ?? new Date(2026, 0, 15, 10, 0).getTime() };
  const ha = opts.ha || createSimulatedClient({ now: () => clock.t });
  const app = createApp({ db, ha, version: '9.9.9', devMode: true, now: () => clock.t, dataDir: dir, ...opts.app });
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${server.address().port}`;
      const s = {
        url, db, dir, clock, ctx: app.locals.ctx, token: '',
        async call(method, p, body, headers = {}) {
          const res = await fetch(`${url}/api/${p}`, {
            method,
            headers: { 'Content-Type': 'application/json', ...(s.token ? { 'X-Admin-Token': s.token } : {}), ...headers },
            body: body === undefined ? undefined : JSON.stringify(body),
          });
          const ct = res.headers.get('content-type') || '';
          const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
          return { status: res.status, body: data, headers: res.headers };
        },
        async admin() {
          const r = await s.call('POST', 'admin/setup', { pin: '1234' });
          s.token = r.body.token;
          return s;
        },
        close() { server.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); },
      };
      resolve(s);
    });
  });
}

module.exports = { start };
