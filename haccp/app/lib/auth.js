const crypto = require('node:crypto');

function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pin), salt, 32);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

function verifyPin(pin, stored) {
  if (!stored) return false;
  const [saltHex, hashHex] = stored.split(':');
  const hash = crypto.scryptSync(String(pin), Buffer.from(saltHex, 'hex'), 32);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}

function createSessions({ ttlMs = 12 * 3600 * 1000, now = Date.now } = {}) {
  const tokens = new Map();
  return {
    create() {
      const token = crypto.randomBytes(24).toString('hex');
      tokens.set(token, now() + ttlMs);
      return token;
    },
    valid(token) {
      const exp = tokens.get(token);
      if (!exp) return false;
      if (exp < now()) { tokens.delete(token); return false; }
      return true;
    },
    revoke(token) { tokens.delete(token); },
  };
}

function createThrottle({ max = 5, windowMs = 60000, now = Date.now } = {}) {
  let fails = [];
  return {
    blocked() { fails = fails.filter((t) => t > now() - windowMs); return fails.length >= max; },
    fail() { fails.push(now()); },
    reset() { fails = []; },
  };
}

module.exports = { hashPin, verifyPin, createSessions, createThrottle };
