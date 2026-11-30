const path = require('node:path');
const express = require('express');
const { schemaVersion } = require('./lib/db');
const { createStore, HttpError } = require('./lib/store');
const { createSessions, createThrottle } = require('./lib/auth');
const { adminRouter } = require('./routes/admin');
const { dayRouter } = require('./routes/day');
const { createDays } = require('./lib/days');
const { createSensors } = require('./lib/sensors');
const { createExports } = require('./lib/exports');

const INGRESS_GATEWAY = '172.30.32.2';

const normalizeIp = (ip) => (ip || '').replace(/^::ffff:/, '');

function createApp({ db, ha, version, devMode = false, now = Date.now, dataDir, extra = {} }) {
  const store = createStore(db, { now });
  const ctx = { db, ha, store, version, devMode, now, dataDir, sessions: createSessions({ now }), throttle: createThrottle({ now }), ...extra };
  ctx.days = createDays(store, { ha });
  ctx.sensors = createSensors(store, ctx.days, { ha });
  ctx.exports = createExports(store, ctx.days, { dataDir, shareDir: ctx.shareDir || process.env.SHARE_DIR || '/share/haccp', version, ha });
  const app = express();
  app.disable('x-powered-by');
  app.locals.ctx = ctx;

  app.use((req, res, next) => {
    const ip = normalizeIp(req.socket.remoteAddress);
    const allowed = ip === INGRESS_GATEWAY || (devMode && (ip === '127.0.0.1' || ip === '::1'));
    if (!allowed) return res.status(403).type('text').send('Zugriff nur über Home Assistant (Ingress).');
    next();
  });

  app.use(express.json());

  app.get('/api/status', async (req, res) => {
    const haStatus = await ha.ping();
    res.json({
      version,
      devMode,
      db: { ok: true, schemaVersion: schemaVersion(db) },
      ha: { mode: ha.mode, ...haStatus },
      ingressPath: req.get('X-Ingress-Path') || '',
    });
  });

  app.get('/api/staff', (req, res) => res.json(store.staff.list(false).map((s) => s.name)));
  app.get('/api/areas', (req, res) => {
    const lists = store.lists.list().filter((l) => l.active);
    res.json(store.areas.list(false).map((a) => ({ ...a, lists: lists.filter((l) => l.area_id === a.id) })));
  });

  app.use('/api', dayRouter(ctx));
  app.use('/api/admin', adminRouter(ctx));

  app.use(express.static(path.join(__dirname, 'public')));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Nicht gefunden' }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Ungültige Anfrage' });
    console.error(err);
    res.status(500).json({ error: 'Interner Fehler' });
  });

  return app;
}

module.exports = { createApp, INGRESS_GATEWAY };
