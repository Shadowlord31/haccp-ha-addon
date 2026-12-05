const express = require('express');
const { hashPin, verifyPin } = require('../lib/auth');
const { HttpError } = require('../lib/store');

const ACTOR = 'Admin';

function validPin(pin) {
  if (!/^\d{4,12}$/.test(String(pin || ''))) throw new HttpError(400, 'Die PIN besteht aus 4 bis 12 Ziffern');
  return String(pin);
}

function adminRouter(ctx) {
  const { store, ha, sessions, throttle } = ctx;
  const r = express.Router();

  r.get('/auth', (req, res) => res.json({ pinSet: store.getSettings().pinSet, loggedIn: sessions.valid(req.get('X-Admin-Token')) }));

  r.post('/setup', (req, res) => {
    if (store.getSettings().pinSet) throw new HttpError(409, 'PIN ist bereits gesetzt');
    store.setPinHash(hashPin(validPin(req.body.pin)), ACTOR);
    res.json({ token: sessions.create() });
  });

  r.post('/login', (req, res) => {
    if (throttle.blocked()) throw new HttpError(429, 'Zu viele Versuche, bitte kurz warten');
    if (!verifyPin(String(req.body.pin || ''), store.getPinHash())) {
      throttle.fail();
      store.audit(null, 'admin_login_fehlgeschlagen');
      throw new HttpError(401, 'PIN falsch');
    }
    throttle.reset();
    res.json({ token: sessions.create() });
  });

  r.use((req, res, next) => {
    if (!sessions.valid(req.get('X-Admin-Token'))) throw new HttpError(401, 'Admin-Anmeldung nötig');
    next();
  });

  r.post('/logout', (req, res) => { sessions.revoke(req.get('X-Admin-Token')); res.json({ ok: true }); });
  r.post('/pin', (req, res) => { store.setPinHash(hashPin(validPin(req.body.pin)), ACTOR); res.json({ ok: true }); });

  r.get('/state', (req, res) => {
    const lists = store.lists.list().map((l) => ({ ...l, fields: store.fields.list(l.id, true) }));
    res.json({ settings: store.getSettings(), today: store.today(), areas: store.areas.list(), lists, staff: store.staff.list() });
  });

  r.patch('/settings', (req, res) => res.json(store.updateSettings(req.body, ACTOR)));

  r.post('/areas', (req, res) => res.status(201).json(store.areas.create(req.body.name, ACTOR)));
  r.patch('/areas/:id', (req, res) => res.json(store.areas.update(Number(req.params.id), req.body, ACTOR)));
  r.delete('/areas/:id', (req, res) => { store.areas.remove(Number(req.params.id), ACTOR); res.json({ ok: true }); });
  r.post('/areas/order', (req, res) => { store.areas.reorder(req.body.ids || [], ACTOR); res.json({ ok: true }); });

  r.post('/lists', (req, res) => res.status(201).json(store.lists.create(Number(req.body.areaId), req.body.name, ACTOR)));
  r.patch('/lists/:id', (req, res) => res.json(store.lists.update(Number(req.params.id), req.body, ACTOR)));
  r.delete('/lists/:id', (req, res) => { store.lists.remove(Number(req.params.id), ACTOR); res.json({ ok: true }); });
  r.post('/lists/:id/copy', (req, res) => res.status(201).json(store.lists.copy(Number(req.params.id), ACTOR)));
  r.post('/lists/order', (req, res) => { store.lists.reorder(Number(req.body.areaId), req.body.ids || [], ACTOR); res.json({ ok: true }); });

  r.post('/fields', (req, res) => res.status(201).json(store.fields.create(Number(req.body.listId), req.body, ACTOR)));
  r.patch('/fields/:id', (req, res) => res.json(store.fields.update(Number(req.params.id), req.body, ACTOR)));
  r.delete('/fields/:id', (req, res) => { store.fields.remove(Number(req.params.id), ACTOR); res.json({ ok: true }); });
  r.post('/fields/order', (req, res) => { store.fields.reorder(Number(req.body.listId), req.body.ids || [], ACTOR); res.json({ ok: true }); });

  r.post('/staff', (req, res) => res.status(201).json(store.staff.create(req.body.name, ACTOR)));
  r.patch('/staff/:id', (req, res) => res.json(store.staff.update(Number(req.params.id), req.body, ACTOR)));

  r.delete('/staff/:id', (req, res) => { store.staff.remove(Number(req.params.id), ACTOR); res.json({ ok: true }); });

  r.post('/corrections', (req, res) => res.json(ctx.days.correct({ ...req.body, by: ACTOR })));
  r.get('/corrections', (req, res) => res.json(ctx.days.corrections(req.query)));

  r.get('/exports', (req, res) => res.json(ctx.exports.list()));
  r.post('/exports', async (req, res) => res.status(201).json(await ctx.exports.generate({ areaId: req.body.areaId, from: req.body.from, to: req.body.to, kind: 'zwischen', by: ACTOR })));
  r.get('/exports/:id/download', (req, res) => {
    const { row, full } = ctx.exports.filePath(req.params.id);
    res.download(full, row.file, { dotfiles: 'allow' });
  });
  r.post('/exports/:id/nas', async (req, res) => { ctx.exports.filePath(req.params.id); res.json(await ctx.exports.toNas(Number(req.params.id))); });
  r.get('/nas/check', (req, res) => res.json(ctx.exports.checkTarget()));

  r.get('/sensors', async (req, res) => {
    const q = String(req.query.q || '').toLowerCase();
    let all;
    try { all = await ha.listSensors(); } catch (e) { throw new HttpError(502, `Home Assistant nicht erreichbar: ${e.message}`); }
    const out = all
      .map((s) => ({ entity_id: s.entity_id, name: s.attributes?.friendly_name || s.entity_id, state: s.state, unit: s.attributes?.unit_of_measurement || '' }))
      .filter((s) => !q || s.entity_id.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))
      .slice(0, 50);
    res.json(out);
  });

  return r;
}

module.exports = { adminRouter };
