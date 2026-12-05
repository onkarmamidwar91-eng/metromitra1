const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { DATA_DIR } = require('./config');

const DB_PATH = path.join(DATA_DIR, 'metromitra.db');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    station TEXT NOT NULL,
    category TEXT NOT NULL,
    severity TEXT NOT NULL,
    summary TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Open',
    sla_hours INTEGER NOT NULL DEFAULT 24,
    has_photo INTEGER NOT NULL DEFAULT 0,
    photo_path TEXT,
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    source TEXT NOT NULL DEFAULT 'rider-report'
  );

  CREATE TABLE IF NOT EXISTS scores (
    id TEXT PRIMARY KEY,
    nickname TEXT NOT NULL,
    level TEXT NOT NULL,
    score INTEGER NOT NULL,
    stations_stopped INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tickets (
    id TEXT PRIMARY KEY,
    from_station TEXT NOT NULL,
    to_station TEXT NOT NULL,
    passengers INTEGER NOT NULL,
    ticket_type TEXT NOT NULL,
    total_fare INTEGER NOT NULL,
    is_student INTEGER NOT NULL DEFAULT 0,
    issued_at TEXT NOT NULL,
    valid_until TEXT NOT NULL,
    qr_data_url TEXT NOT NULL,
    payment_method TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS live_journeys (
    token TEXT PRIMARY KEY,
    from_station TEXT,
    to_station TEXT,
    lat REAL,
    lng REAL,
    status TEXT NOT NULL DEFAULT 'Active',
    rider_note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sos_alerts (
    id TEXT PRIMARY KEY,
    station TEXT,
    lat REAL,
    lng REAL,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'Active',
    created_at TEXT NOT NULL
  );
`);

function seedInitialDataIfEmpty() {
  const reportCount = db.prepare('SELECT COUNT(*) AS cnt FROM reports').get().cnt;
  if (reportCount === 0) {
    const seedPath = path.join(DATA_DIR, 'reports.json');
    if (fs.existsSync(seedPath)) {
      const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
      const insert = db.prepare(`
        INSERT OR IGNORE INTO reports
        (id, station, category, severity, summary, status, sla_hours, has_photo, photo_path, created_at, resolved_at, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of (seed.reports || [])) {
        insert.run(
          r.id,
          r.station,
          r.category,
          r.severity,
          r.summary,
          r.status || 'Open',
          r.slaHours || 24,
          r.hasPhoto ? 1 : 0,
          null,
          r.createdAt || new Date().toISOString(),
          r.resolvedAt || null,
          r.source || 'seed'
        );
      }
    }
  }

  const scoreCount = db.prepare('SELECT COUNT(*) AS cnt FROM scores').get().cnt;
  if (scoreCount === 0) {
    const seedPath = path.join(DATA_DIR, 'scores.json');
    if (fs.existsSync(seedPath)) {
      const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
      const insert = db.prepare(`
        INSERT OR IGNORE INTO scores (id, nickname, level, score, stations_stopped, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const s of (seed.scores || [])) {
        insert.run(
          s.id,
          s.nickname,
          s.level,
          s.score,
          s.stationsStopped || 0,
          s.createdAt || new Date().toISOString()
        );
      }
    }
  }
}

seedInitialDataIfEmpty();

module.exports = {
  db,
  DB_PATH,
  UPLOADS_DIR
};
