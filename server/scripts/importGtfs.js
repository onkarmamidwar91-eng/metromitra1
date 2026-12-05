const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { DatabaseSync } = require('node:sqlite');

const GTFS_DIR = path.resolve(__dirname, '..', '..', 'data', 'pmpml-gtfs');
const GTFS_DB_PATH = path.resolve(__dirname, '..', '..', 'data', 'pmpml_gtfs.db');
const GTFS_ZIP_URL = 'https://raw.githubusercontent.com/croyla/pmpml-gtfs/main/pmpml_gtfs_compat.zip';

/**
 * Pure-Node ZIP extractor for GTFS .txt files (no external unzip binary needed).
 */
function extractTxtFilesFromZipBuffer(zipBuf, destDir) {
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  // Locate End of Central Directory (EOCD)
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65557); i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('Invalid ZIP archive (EOCD not found)');

  const cdEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  let cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);

  for (let idx = 0; idx < cdEntries; idx++) {
    if (zipBuf.readUInt32LE(cdOffset) !== 0x02014b50) break;
    const method = zipBuf.readUInt16LE(cdOffset + 10);
    const compSize = zipBuf.readUInt32LE(cdOffset + 20);
    const nameLen = zipBuf.readUInt16LE(cdOffset + 28);
    const extraLen = zipBuf.readUInt16LE(cdOffset + 30);
    const commentLen = zipBuf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(cdOffset + 42);
    const fileName = zipBuf.toString('utf8', cdOffset + 46, cdOffset + 46 + nameLen);

    cdOffset += 46 + nameLen + extraLen + commentLen;

    const baseName = path.basename(fileName);
    if (!['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt'].includes(baseName)) {
      continue;
    }

    const lhNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const compSlice = zipBuf.subarray(dataStart, dataStart + compSize);

    const outBuf = method === 0
      ? compSlice
      : method === 8
        ? zlib.inflateRawSync(compSlice)
        : null;
    if (!outBuf) throw new Error(`Unsupported ZIP compression method ${method} for ${baseName}`);

    fs.writeFileSync(path.join(destDir, baseName), outBuf);
  }
}

async function ensureGtfsFiles() {
  const needed = ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt'];
  const allPresent = needed.every((f) => fs.existsSync(path.join(GTFS_DIR, f)));
  if (allPresent) return;

  console.log(`Downloading PMPML GTFS feed from ${GTFS_ZIP_URL}...`);
  const res = await fetch(GTFS_ZIP_URL, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Failed to fetch GTFS zip (${res.status})`);
  const zipBuf = Buffer.from(await res.arrayBuffer());
  extractTxtFilesFromZipBuffer(zipBuf, GTFS_DIR);
  console.log('Extracted GTFS feed files cleanly.');
}

function parseCsvLine(line) {
  const result = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur);
  return result;
}

async function readCsv(filePath, onRow) {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity
  });
  let headers = null;
  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = parseCsvLine(line);
    if (!headers) {
      headers = cols;
      continue;
    }
    const obj = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = cols[i] ?? '';
    }
    onRow(obj);
  }
}

async function importGtfs() {
  await ensureGtfsFiles();

  if (fs.existsSync(GTFS_DB_PATH)) {
    fs.unlinkSync(GTFS_DB_PATH);
  }

  const db = new DatabaseSync(GTFS_DB_PATH);
  db.exec(`
    PRAGMA journal_mode = OFF;
    PRAGMA synchronous = OFF;
    PRAGMA temp_store = MEMORY;

    CREATE TABLE gtfs_stops (
      stop_id TEXT PRIMARY KEY,
      stop_name TEXT NOT NULL,
      stop_lat REAL NOT NULL,
      stop_lon REAL NOT NULL
    );

    CREATE TABLE gtfs_routes (
      route_id TEXT PRIMARY KEY,
      route_short_name TEXT NOT NULL,
      route_long_name TEXT NOT NULL
    );

    CREATE TABLE gtfs_trips (
      trip_id TEXT PRIMARY KEY,
      route_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      trip_headsign TEXT,
      direction_id INTEGER
    );

    CREATE TABLE gtfs_stop_times (
      trip_id TEXT NOT NULL,
      stop_id TEXT NOT NULL,
      arrival_time TEXT NOT NULL,
      departure_time TEXT NOT NULL,
      stop_sequence INTEGER NOT NULL
    );
  `);

  db.exec('BEGIN');
  const insertStop = db.prepare('INSERT OR IGNORE INTO gtfs_stops VALUES (?, ?, ?, ?)');
  let stopsCount = 0;
  await readCsv(path.join(GTFS_DIR, 'stops.txt'), (r) => {
    const lat = Number(r.stop_lat);
    const lon = Number(r.stop_lon);
    if (r.stop_id && Number.isFinite(lat) && Number.isFinite(lon)) {
      insertStop.run(r.stop_id, r.stop_name, lat, lon);
      stopsCount++;
    }
  });
  db.exec('COMMIT');

  db.exec('BEGIN');
  const insertRoute = db.prepare('INSERT OR IGNORE INTO gtfs_routes VALUES (?, ?, ?)');
  let routesCount = 0;
  await readCsv(path.join(GTFS_DIR, 'routes.txt'), (r) => {
    if (r.route_id) {
      insertRoute.run(r.route_id, r.route_short_name || r.route_id, r.route_long_name || '');
      routesCount++;
    }
  });
  db.exec('COMMIT');

  db.exec('BEGIN');
  const insertTrip = db.prepare('INSERT OR IGNORE INTO gtfs_trips VALUES (?, ?, ?, ?, ?)');
  let tripsCount = 0;
  await readCsv(path.join(GTFS_DIR, 'trips.txt'), (r) => {
    if (r.trip_id && r.route_id) {
      insertTrip.run(
        r.trip_id,
        r.route_id,
        r.service_id || 'WEEKDAY',
        r.trip_headsign || '',
        Number(r.direction_id || 0)
      );
      tripsCount++;
    }
  });
  db.exec('COMMIT');

  db.exec('BEGIN');
  const insertSt = db.prepare('INSERT INTO gtfs_stop_times VALUES (?, ?, ?, ?, ?)');
  let stopTimesCount = 0;
  await readCsv(path.join(GTFS_DIR, 'stop_times.txt'), (r) => {
    if (r.trip_id && r.stop_id) {
      insertSt.run(
        r.trip_id,
        r.stop_id,
        r.arrival_time,
        r.departure_time,
        Number(r.stop_sequence || 0)
      );
      stopTimesCount++;
    }
  });
  db.exec('COMMIT');

  console.log('Creating GTFS indexes...');
  db.exec(`
    CREATE INDEX idx_gtfs_stops_latlon ON gtfs_stops(stop_lat, stop_lon);
    CREATE INDEX idx_gtfs_st_stop ON gtfs_stop_times(stop_id, departure_time);
    CREATE INDEX idx_gtfs_st_trip ON gtfs_stop_times(trip_id, stop_sequence);
    CREATE INDEX idx_gtfs_trips_route ON gtfs_trips(route_id);
  `);

  db.close();
  console.log(`Imported PMPML GTFS: ${stopsCount} stops, ${routesCount} routes, ${tripsCount} trips, ${stopTimesCount} stop_times.`);
}

if (require.main === module) {
  importGtfs().catch((err) => {
    console.error('GTFS import failed:', err);
    process.exit(1);
  });
}

module.exports = { importGtfs, GTFS_DB_PATH };
