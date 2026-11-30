const path = require('node:path');
const express = require('express');
const { schemaVersion } = require('./lib/db');

const INGRESS_GATEWAY = '172.30.32.2';

function normalizeIp(ip) {
  return (ip || '').replace(/^::ffff:/, '');
}

function createApp({ db, ha, version, devMode = false }) {
  const app = express();
  app.disable('x-powered-by');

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

  app.get('/api/sensors', async (req, res) => {
    try {
      res.json(await ha.listSensors());
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  });

  app.use(express.static(path.join(__dirname, 'public')));
  return app;
}

module.exports = { createApp, INGRESS_GATEWAY };
