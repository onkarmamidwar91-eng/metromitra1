const crypto = require('crypto');
const { db } = require('../db');

function createLiveJourney({ fromStation = '', toStation = '', lat = null, lng = null, riderNote = '' }) {
  const token = crypto.randomBytes(4).toString('hex').toUpperCase();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO live_journeys (token, from_station, to_station, lat, lng, status, rider_note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'Active', ?, ?, ?)
  `).run(token, fromStation, toStation, lat, lng, riderNote, now, now);
  return getLiveJourney(token);
}

function getLiveJourney(token) {
  const clean = String(token || '').trim().toUpperCase();
  const row = db.prepare('SELECT * FROM live_journeys WHERE UPPER(token) = ?').get(clean);
  if (!row) return null;
  return {
    token: row.token,
    fromStation: row.from_station,
    toStation: row.to_station,
    lat: row.lat,
    lng: row.lng,
    status: row.status,
    riderNote: row.rider_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function updateLiveJourney(token, { lat = null, lng = null, status = '' }) {
  const existing = getLiveJourney(token);
  if (!existing) return null;
  const nextLat = Number.isFinite(Number(lat)) ? Number(lat) : existing.lat;
  const nextLng = Number.isFinite(Number(lng)) ? Number(lng) : existing.lng;
  const nextStatus = ['Active', 'Arrived', 'Ended'].includes(status) ? status : existing.status;
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE live_journeys SET lat = ?, lng = ?, status = ?, updated_at = ? WHERE token = ?
  `).run(nextLat, nextLng, nextStatus, now, existing.token);

  return getLiveJourney(existing.token);
}

function createSosAlert({ station = '', lat = null, lng = null, note = '' }) {
  const id = `SOS-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO sos_alerts (id, station, lat, lng, note, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'Active', ?)
  `).run(id, station, lat, lng, note || 'Rider triggered SOS alert', now);
  return getSosAlert(id);
}

function getSosAlert(id) {
  const row = db.prepare('SELECT * FROM sos_alerts WHERE id = ?').get(id);
  if (!row) return null;
  return {
    id: row.id,
    station: row.station,
    lat: row.lat,
    lng: row.lng,
    note: row.note,
    status: row.status,
    createdAt: row.created_at
  };
}

function listSosAlerts() {
  return db
    .prepare('SELECT * FROM sos_alerts ORDER BY created_at DESC LIMIT 25')
    .all()
    .map((row) => ({
      id: row.id,
      station: row.station,
      lat: row.lat,
      lng: row.lng,
      note: row.note,
      status: row.status,
      createdAt: row.created_at
    }));
}

function updateSosStatus(id, status) {
  const allowed = ['Active', 'Acknowledged', 'Resolved'];
  const matched = allowed.find((s) => s.toLowerCase() === String(status || '').toLowerCase());
  if (!matched) return { error: 'Invalid SOS status.' };
  const existing = getSosAlert(id);
  if (!existing) return { error: 'SOS alert not found.' };
  db.prepare('UPDATE sos_alerts SET status = ? WHERE id = ?').run(matched, existing.id);
  return { alert: getSosAlert(existing.id) };
}

module.exports = {
  createLiveJourney,
  getLiveJourney,
  updateLiveJourney,
  createSosAlert,
  listSosAlerts,
  updateSosStatus
};
