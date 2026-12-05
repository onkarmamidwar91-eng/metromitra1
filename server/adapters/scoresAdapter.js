const crypto = require('crypto');
const { db } = require('../db');
const { sanitizeNickname } = require('../middleware/sanitize');

function mapScoreRow(row) {
  return {
    id: row.id,
    nickname: row.nickname,
    level: row.level,
    score: row.score,
    stationsStopped: row.stations_stopped,
    createdAt: row.created_at
  };
}

function getTopScores(level = '') {
  if (level && ['Easy', 'Normal', 'Expert'].includes(level)) {
    return db
      .prepare('SELECT * FROM scores WHERE level = ? ORDER BY score DESC, created_at ASC LIMIT 10')
      .all(level)
      .map(mapScoreRow);
  }
  return db
    .prepare('SELECT * FROM scores ORDER BY score DESC, created_at ASC LIMIT 10')
    .all()
    .map(mapScoreRow);
}

async function addScore({ nickname, level = 'Normal', score = 0, stationsStopped = 0 }) {
  const cleanLevel = ['Easy', 'Normal', 'Expert'].includes(level) ? level : 'Normal';
  const cleanScore = Math.max(0, Math.min(5000, Math.round(Number(score) || 0)));
  const cleanStations = Math.max(0, Math.min(20, Math.round(Number(stationsStopped) || 0)));

  const entry = {
    id: `SCR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    nickname: sanitizeNickname(nickname),
    level: cleanLevel,
    score: cleanScore,
    stationsStopped: cleanStations,
    createdAt: new Date().toISOString()
  };

  db.prepare(`
    INSERT INTO scores (id, nickname, level, score, stations_stopped, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(entry.id, entry.nickname, entry.level, entry.score, entry.stationsStopped, entry.createdAt);

  return {
    entry,
    leaderboard: getTopScores()
  };
}

module.exports = {
  getTopScores,
  addScore
};
