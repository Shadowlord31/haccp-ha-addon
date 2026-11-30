const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      actor TEXT,
      action TEXT NOT NULL,
      detail TEXT
    );
    CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log
      BEGIN SELECT RAISE(ABORT, 'audit_log ist nur anhängbar'); END;
    CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log
      BEGIN SELECT RAISE(ABORT, 'audit_log ist nur anhängbar'); END;`,

  `CREATE TABLE areas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      sort INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE lists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      area_id INTEGER NOT NULL REFERENCES areas(id),
      name TEXT NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_date TEXT NOT NULL
    );
    CREATE TABLE fields (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      list_id INTEGER NOT NULL REFERENCES lists(id),
      type TEXT NOT NULL,
      label TEXT NOT NULL,
      config TEXT NOT NULL DEFAULT '{}',
      required INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE days (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      list_id INTEGER NOT NULL REFERENCES lists(id),
      status TEXT NOT NULL DEFAULT 'open',
      closed_by TEXT,
      closed_at TEXT,
      template TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (date, list_id)
    );
    CREATE TABLE entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day_id INTEGER NOT NULL REFERENCES days(id),
      field_id INTEGER NOT NULL,
      row_key TEXT NOT NULL DEFAULT '',
      col TEXT NOT NULL DEFAULT '',
      value TEXT,
      source TEXT NOT NULL DEFAULT 'manuell',
      status TEXT NOT NULL DEFAULT 'ok',
      by TEXT,
      ts TEXT NOT NULL,
      action TEXT,
      comment TEXT,
      late INTEGER NOT NULL DEFAULT 0,
      UNIQUE (day_id, field_id, row_key, col)
    );
    CREATE TABLE corrections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day_id INTEGER NOT NULL REFERENCES days(id),
      field_id INTEGER NOT NULL,
      row_key TEXT NOT NULL DEFAULT '',
      col TEXT NOT NULL DEFAULT '',
      old_value TEXT,
      new_value TEXT,
      by TEXT NOT NULL,
      reason TEXT NOT NULL,
      ts TEXT NOT NULL
    );`,

  `CREATE TABLE exports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      area_id INTEGER NOT NULL,
      date_from TEXT NOT NULL,
      date_to TEXT NOT NULL,
      kind TEXT NOT NULL,
      file TEXT,
      status TEXT NOT NULL,
      error TEXT,
      nas_status TEXT NOT NULL DEFAULT 'off',
      nas_path TEXT,
      created_at TEXT NOT NULL
    );`,
];

function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, 'haccp.sqlite'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  let version = row ? Number(row.value) : 0;
  while (version < MIGRATIONS.length) {
    db.transaction(() => {
      db.exec(MIGRATIONS[version]);
      version += 1;
      db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(version));
    })();
  }
  return db;
}

function schemaVersion(db) {
  return Number(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value);
}

module.exports = { openDb, schemaVersion, SCHEMA_VERSION: MIGRATIONS.length };
