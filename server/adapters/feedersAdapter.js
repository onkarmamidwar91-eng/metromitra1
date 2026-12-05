const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../config');
const { matchStation, listStations } = require('./stationsAdapter');

const FEEDERS_FILE = path.join(DATA_DIR, 'feeders.json');
let cachedFeeders = null;

function loadFeedersData() {
  if (!cachedFeeders) {
    cachedFeeders = JSON.parse(fs.readFileSync(FEEDERS_FILE, 'utf8'));
  }
  return cachedFeeders;
}

function getFeedersByStation(stationInput) {
  const station = typeof stationInput === 'object' ? stationInput : matchStation(stationInput);
  if (!station) return null;

  const data = loadFeedersData();
  const entry = data.feeders[station.id];
  return {
    isDemoData: true,
    station: {
      id: station.id,
      name: station.name,
      name_hi: station.name_hi,
      name_mr: station.name_mr
    },
    coverageScore: entry ? entry.coverage_score : 50,
    options: entry ? entry.options : []
  };
}

function listAllFeeders() {
  const data = loadFeedersData();
  const stations = listStations();
  return stations.map((s) => {
    const entry = data.feeders[s.id];
    return {
      stationId: s.id,
      stationName: s.name,
      coverageScore: entry ? entry.coverage_score : 50,
      options: entry ? entry.options : []
    };
  });
}

module.exports = {
  getFeedersByStation,
  listAllFeeders
};
