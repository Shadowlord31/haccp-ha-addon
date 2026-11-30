const express = require('express');

function dayRouter(ctx) {
  const { days, store } = ctx;
  const r = express.Router();

  r.get('/day', (req, res) => res.json(days.view(Number(req.query.areaId), req.query.date || store.today())));
  r.get('/overview', (req, res) => res.json(days.overview(Number(req.query.areaId))));

  r.put('/day/entry', async (req, res) => {
    const b = req.body || {};
    res.json(await days.saveEntry(b));
  });

  r.post('/day/close', async (req, res) => {
    try {
      res.json(await days.closeArea({ areaId: Number(req.body.areaId), date: req.body.date || store.today(), by: req.body.by }));
    } catch (e) {
      if (e.missing) return res.status(e.status).json({ error: e.message, missing: e.missing });
      throw e;
    }
  });

  r.post('/day/measure', async (req, res) => res.json(await ctx.sensors.fetchNow(req.body || {})));
  r.post('/day/rebuild', (req, res) => res.json(days.rebuild({ areaId: Number(req.body.areaId), by: req.body.by })));
  return r;
}

module.exports = { dayRouter };
