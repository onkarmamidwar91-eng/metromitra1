const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { DATA_DIR } = require('../config');

const GTFS_DB_PATH = path.join(DATA_DIR, 'pmpml_gtfs.db');

let gtfsDb = null;

function getDb() {
  if (!gtfsDb && fs.existsSync(GTFS_DB_PATH)) {
    gtfsDb = new DatabaseSync(GTFS_DB_PATH, { readOnly: true });
  }
  return gtfsDb;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function timeToMinutes(hhmmss) {
  const parts = String(hhmmss || '00:00:00').split(':').map(Number);
  return (parts[0] || 0) * 60 + (parts[1] || 0);
}

function getBusFareInr(distanceKm) {
  const d = Math.max(0.5, Number(distanceKm) || 1);
  if (d <= 2) return 5;
  if (d <= 6) return 10;
  if (d <= 10) return 15;
  if (d <= 16) return 20;
  if (d <= 24) return 25;
  return 30;
}

function findNearbyBusStops(lat, lng, radiusKm = 0.65, limit = 6) {
  const db = getDb();
  if (!db) return [];

  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) return [];

  const latDelta = radiusKm / 111;
  const lonDelta = radiusKm / (111 * Math.cos((numLat * Math.PI) / 180));

  const candidates = db.prepare(`
    SELECT stop_id, stop_name, stop_lat, stop_lon
    FROM gtfs_stops
    WHERE stop_lat BETWEEN ? AND ?
      AND stop_lon BETWEEN ? AND ?
  `).all(numLat - latDelta, numLat + latDelta, numLng - lonDelta, numLng + lonDelta);

  const nearby = candidates
    .map((s) => ({
      stopId: s.stop_id,
      stopName: s.stop_name,
      lat: s.stop_lat,
      lng: s.stop_lon,
      distanceKm: Number(haversineKm(numLat, numLng, s.stop_lat, s.stop_lon).toFixed(2))
    }))
    .filter((s) => s.distanceKm <= radiusKm)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, limit);

  const routeStmt = db.prepare(`
    SELECT DISTINCT r.route_short_name, r.route_long_name
    FROM gtfs_stop_times st
    JOIN gtfs_trips t ON t.trip_id = st.trip_id
    JOIN gtfs_routes r ON r.route_id = t.route_id
    WHERE st.stop_id = ?
    LIMIT 6
  `);

  return nearby.map((stop) => ({
    ...stop,
    walkMin: Math.max(1, Math.round((stop.distanceKm / 4.8) * 60)),
    routes: routeStmt.all(stop.stopId).map((r) => ({
      shortName: r.route_short_name,
      longName: r.route_long_name
    }))
  }));
}

function findBusStopByName(query) {
  const db = getDb();
  if (!db || !query) return null;
  const clean = `%${String(query).trim()}%`;
  const row = db.prepare(`
    SELECT stop_id, stop_name, stop_lat, stop_lon
    FROM gtfs_stops
    WHERE LOWER(stop_name) LIKE LOWER(?)
    ORDER BY LENGTH(stop_name) ASC
    LIMIT 1
  `).get(clean);
  if (!row) return null;
  return {
    stopId: row.stop_id,
    stopName: row.stop_name,
    lat: row.stop_lat,
    lng: row.stop_lon
  };
}

function findDirectBusTrips({ fromLat, fromLng, toLat, toLng, timeHHMM = '12:00' }) {
  const db = getDb();
  if (!db) {
    return { available: false, reason: 'PMPML GTFS database not loaded.', trips: [] };
  }

  const fromStops = findNearbyBusStops(fromLat, fromLng, 0.85, 8);
  const toStops = findNearbyBusStops(toLat, toLng, 0.85, 8);

  if (!fromStops.length || !toStops.length) {
    return {
      available: false,
      reason: 'No PMPML GTFS stops found within 850m of origin or destination.',
      trips: []
    };
  }

  const fromIds = fromStops.map((s) => s.stopId);
  const toIds = toStops.map((s) => s.stopId);
  const fromPlaceholders = fromIds.map(() => '?').join(',');
  const toPlaceholders = toIds.map(() => '?').join(',');

  // Find all direct trips connecting any nearby origin stop to any nearby destination stop
  const allMatches = db.prepare(`
    SELECT
      r.route_id,
      r.route_short_name,
      r.route_long_name,
      s1.stop_name AS from_stop_name,
      s2.stop_name AS to_stop_name,
      st1.departure_time AS dep_time,
      st2.arrival_time AS arr_time,
      t.trip_id
    FROM gtfs_stop_times st1
    JOIN gtfs_stop_times st2 ON st1.trip_id = st2.trip_id AND st1.stop_sequence < st2.stop_sequence
    JOIN gtfs_trips t ON t.trip_id = st1.trip_id
    JOIN gtfs_routes r ON r.route_id = t.route_id
    JOIN gtfs_stops s1 ON s1.stop_id = st1.stop_id
    JOIN gtfs_stops s2 ON s2.stop_id = st2.stop_id
    WHERE st1.stop_id IN (${fromPlaceholders})
      AND st2.stop_id IN (${toPlaceholders})
    ORDER BY st1.departure_time ASC
  `).all(...fromIds, ...toIds);

  if (!allMatches.length) {
    return {
      available: false,
      hasTransferOption: true,
      fromStops: fromStops.slice(0, 3),
      toStops: toStops.slice(0, 3),
      reason: 'No single direct PMPML bus route links these two stops (transfer or Metro + Feeder recommended).',
      trips: []
    };
  }

  const reqMin = timeToMinutes(`${timeHHMM}:00`);
  const firstBus = allMatches[0].dep_time.slice(0, 5);
  const lastBus = allMatches[allMatches.length - 1].dep_time.slice(0, 5);

  const upcoming = allMatches
    .map((m) => {
      const depMin = timeToMinutes(m.dep_time);
      const arrMin = timeToMinutes(m.arr_time);
      return {
        routeShortName: m.route_short_name,
        routeLongName: m.route_long_name,
        fromStopName: m.from_stop_name,
        toStopName: m.to_stop_name,
        departureTime: m.dep_time.slice(0, 5),
        arrivalTime: m.arr_time.slice(0, 5),
        waitMin: depMin - reqMin,
        rideMin: Math.max(4, arrMin - depMin)
      };
    })
    .filter((m) => m.waitMin >= 0 && m.waitMin <= 75)
    .slice(0, 3);

  if (!upcoming.length) {
    return {
      available: false,
      firstBus,
      lastBus,
      totalDailyTrips: allMatches.length,
      reason: `No scheduled direct PMPML bus within 75 min of ${timeHHMM}. Service runs ${firstBus}–${lastBus}.`,
      trips: []
    };
  }

  return {
    available: true,
    firstBus,
    lastBus,
    totalDailyTrips: allMatches.length,
    nextBus: upcoming[0],
    trips: upcoming
  };
}

module.exports = {
  findNearbyBusStops,
  findBusStopByName,
  findDirectBusTrips,
  getBusFareInr,
  haversineKm
};
