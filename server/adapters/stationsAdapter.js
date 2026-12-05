const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../config');

const STATIONS_FILE = path.join(DATA_DIR, 'stations.json');

let cachedData = null;

function loadStationsData() {
  if (!cachedData) {
    const raw = fs.readFileSync(STATIONS_FILE, 'utf8');
    cachedData = JSON.parse(raw);
  }
  return cachedData;
}

function normalizeStr(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, (_, i) => {
    const row = new Array(n + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

function listStations() {
  return loadStationsData().stations;
}

function getMeta() {
  return loadStationsData()._meta;
}

function getStationById(id) {
  const norm = normalizeStr(id);
  return listStations().find((s) => normalizeStr(s.id) === norm || normalizeStr(s.name) === norm) || null;
}

/**
 * Fuzzy station matcher supporting English, Hindi, Marathi, accents, and common typos.
 */
function matchStation(query) {
  const normQuery = normalizeStr(query);
  if (!normQuery) return null;

  const stations = listStations();

  // 1. Exact match on id, name, hi, mr, or aliases
  for (const station of stations) {
    const candidates = [station.id, station.name, station.name_hi, station.name_mr, ...(station.aliases || [])]
      .map(normalizeStr)
      .filter(Boolean);
    if (candidates.includes(normQuery)) {
      return station;
    }
  }

  // 2. Substring match (prefer longest matching candidate)
  let bestSub = null;
  let bestSubLen = 0;
  for (const station of stations) {
    const candidates = [station.name, station.name_hi, station.name_mr, ...(station.aliases || [])]
      .map(normalizeStr)
      .filter(Boolean);
    for (const c of candidates) {
      if (c.length >= 3 && (normQuery.includes(c) || c.includes(normQuery))) {
        if (c.length > bestSubLen) {
          bestSubLen = c.length;
          bestSub = station;
        }
      }
    }
  }
  if (bestSub) return bestSub;

  // 3. Edit-distance fuzzy match
  let bestFuzzy = null;
  let bestScore = Infinity;
  for (const station of stations) {
    const candidates = [station.name, station.name_hi, station.name_mr, ...(station.aliases || [])]
      .map(normalizeStr)
      .filter(Boolean);
    for (const c of candidates) {
      const dist = levenshtein(normQuery, c);
      const maxAllowed = Math.max(2, Math.floor(c.length * 0.35));
      if (dist <= maxAllowed && dist < bestScore) {
        bestScore = dist;
        bestFuzzy = station;
      }
    }
  }
  return bestFuzzy;
}

/**
 * Find all stations mentioned inside a free-form sentence in order of appearance.
 */
function extractStationsFromText(text) {
  const normText = normalizeStr(text);
  if (!normText) return [];
  const stations = listStations();
  const matches = [];

  for (const station of stations) {
    const candidates = [station.name, station.name_hi, station.name_mr, ...(station.aliases || [])]
      .map(normalizeStr)
      .filter((c) => c.length >= 3);
    let earliestIdx = Infinity;
    for (const c of candidates) {
      const idx = normText.indexOf(c);
      if (idx !== -1 && idx < earliestIdx) {
        earliestIdx = idx;
      }
    }
    if (earliestIdx !== Infinity) {
      matches.push({ station, index: earliestIdx });
    }
  }

  matches.sort((a, b) => a.index - b.index);
  return matches.map((m) => m.station);
}

/**
 * Ordered stations for "Drive Your Pune Metro" side-scrolling route (orders 1..10).
 */
function getGameLineStations() {
  return listStations()
    .filter((s) => s.order >= 1 && s.order <= 10)
    .sort((a, b) => a.order - b.order);
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function findNearestStations(lat, lng, limit = 3) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) return [];

  return listStations()
    .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng))
    .map((s) => {
      const distanceKm = haversineKm(numLat, numLng, s.lat, s.lng);
      const walkMinutes = Math.max(1, Math.round((distanceKm / 4.8) * 60));
      return {
        station: s,
        distanceKm: Number(distanceKm.toFixed(2)),
        walkMinutes
      };
    })
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, limit);
}

module.exports = {
  listStations,
  getMeta,
  getStationById,
  matchStation,
  extractStationsFromText,
  getGameLineStations,
  findNearestStations
};
