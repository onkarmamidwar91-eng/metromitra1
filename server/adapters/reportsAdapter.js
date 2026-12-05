const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db, UPLOADS_DIR } = require('../db');
const { SLA_HOURS, ISSUE_CATEGORIES, MAX_IMAGE_BYTES } = require('../config');
const { listStations, matchStation } = require('./stationsAdapter');
const { listAllFeeders } = require('./feedersAdapter');

function mapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    station: row.station,
    category: row.category,
    severity: row.severity,
    summary: row.summary,
    status: row.status,
    slaHours: row.sla_hours,
    hasPhoto: Boolean(row.has_photo),
    photoUrl: row.photo_path ? `/uploads/${path.basename(row.photo_path)}` : null,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    source: row.source
  };
}

function listReports({ station, status, severity } = {}) {
  const clauses = [];
  const params = [];

  if (station) {
    const matched = matchStation(station);
    const targetName = matched ? matched.name : station;
    clauses.push('LOWER(station) = LOWER(?)');
    params.push(targetName);
  }
  if (status) {
    clauses.push('LOWER(status) = LOWER(?)');
    params.push(status);
  }
  if (severity) {
    clauses.push('LOWER(severity) = LOWER(?)');
    params.push(severity);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db.prepare(`SELECT * FROM reports ${where} ORDER BY created_at DESC`).all(...params);
  return rows.map(mapRow);
}

function getReportById(id) {
  const clean = String(id || '').trim().toUpperCase();
  const row = db.prepare('SELECT * FROM reports WHERE UPPER(id) = ?').get(clean);
  return mapRow(row);
}

function savePhotoToDisk(reportId, imageBase64, imageMimeType) {
  if (!imageBase64) return null;
  let cleanBase64 = String(imageBase64).trim();
  let mime = String(imageMimeType || 'image/jpeg').toLowerCase();

  if (cleanBase64.startsWith('data:')) {
    const match = cleanBase64.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i);
    if (!match) return null;
    mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    cleanBase64 = match[2];
  }

  const extMap = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  const ext = extMap[mime];
  if (!ext) return null;

  const buf = Buffer.from(cleanBase64, 'base64');
  if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) return null;

  const filename = `${reportId}-${crypto.randomBytes(2).toString('hex')}.${ext}`;
  const fullPath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(fullPath, buf);
  return filename;
}

async function createReport({ station, category, severity, summary, imageBase64 = '', imageMimeType = '', hasPhoto = false }) {
  const matchedStation = matchStation(station);
  const stationName = matchedStation ? matchedStation.name : (station || 'Civil Court');

  const normalizedSeverity = ['low', 'medium', 'high'].includes(String(severity).toLowerCase())
    ? String(severity).toLowerCase()
    : 'medium';

  const normalizedCategory = ISSUE_CATEGORIES.find(
    (c) => c.toLowerCase() === String(category || '').toLowerCase()
  ) || 'Dirty platform';

  const count = db.prepare('SELECT COUNT(*) AS cnt FROM reports').get().cnt;
  const id = `MM-${1001 + count}`;
  const now = new Date().toISOString();
  const slaHours = SLA_HOURS[normalizedSeverity] || 24;

  const savedFilename = savePhotoToDisk(id, imageBase64, imageMimeType);
  const finalHasPhoto = Boolean(savedFilename || hasPhoto);

  db.prepare(`
    INSERT INTO reports
    (id, station, category, severity, summary, status, sla_hours, has_photo, photo_path, created_at, resolved_at, source)
    VALUES (?, ?, ?, ?, ?, 'Open', ?, ?, ?, ?, NULL, 'rider-report')
  `).run(
    id,
    stationName,
    normalizedCategory,
    normalizedSeverity,
    summary || `${normalizedCategory} reported at ${stationName}`,
    slaHours,
    finalHasPhoto ? 1 : 0,
    savedFilename,
    now
  );

  return getReportById(id);
}

async function updateReportStatus(id, newStatus) {
  const allowed = ['Open', 'In progress', 'Resolved'];
  const matchedStatus = allowed.find((s) => s.toLowerCase() === String(newStatus || '').toLowerCase());
  if (!matchedStatus) return { error: 'Invalid status. Must be Open, In progress, or Resolved.' };

  const existing = getReportById(id);
  if (!existing) return { error: 'Report not found.' };

  const resolvedAt = matchedStatus === 'Resolved' ? new Date().toISOString() : null;
  db.prepare('UPDATE reports SET status = ?, resolved_at = ? WHERE id = ?')
    .run(matchedStatus, resolvedAt, existing.id);

  return { report: getReportById(existing.id) };
}

function getDashboardAnalytics() {
  const reports = listReports();
  const stations = listStations();
  const feeders = listAllFeeders();
  const feederMap = new Map(feeders.map((f) => [f.stationName, f.coverageScore]));

  const stationCountsMap = new Map();
  for (const s of stations) {
    stationCountsMap.set(s.name, {
      station: s.name,
      total: 0,
      open: 0,
      highSeverityOpen: 0,
      crowdingScore: s.crowding_score || 50,
      feederCoverage: feederMap.get(s.name) ?? 50
    });
  }

  const categoryCounts = {};
  for (const cat of ISSUE_CATEGORIES) categoryCounts[cat] = 0;

  let resolvedCount = 0;
  let totalResolutionHours = 0;
  let slaMetCount = 0;
  const openHighSeverity = [];

  for (const r of reports) {
    if (!stationCountsMap.has(r.station)) {
      stationCountsMap.set(r.station, {
        station: r.station,
        total: 0,
        open: 0,
        highSeverityOpen: 0,
        crowdingScore: 50,
        feederCoverage: 50
      });
    }
    const st = stationCountsMap.get(r.station);
    st.total += 1;
    if (r.status !== 'Resolved') {
      st.open += 1;
      if (r.severity === 'high') {
        st.highSeverityOpen += 1;
        openHighSeverity.push(r);
      }
    }

    categoryCounts[r.category] = (categoryCounts[r.category] || 0) + 1;

    if (r.status === 'Resolved' && r.resolvedAt) {
      const hours = Math.max(0.2, (new Date(r.resolvedAt) - new Date(r.createdAt)) / 3_600_000);
      resolvedCount += 1;
      totalResolutionHours += hours;
      if (hours <= (r.slaHours || 24)) slaMetCount += 1;
    }
  }

  const stationStats = Array.from(stationCountsMap.values()).sort((a, b) => b.total - a.total);
  const topCategories = Object.entries(categoryCounts)
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);

  const avgResolutionHours = resolvedCount ? Number((totalResolutionHours / resolvedCount).toFixed(1)) : 0;
  const avgSlaTargetHours = reports.length
    ? Number((reports.reduce((acc, r) => acc + (r.slaHours || 24), 0) / reports.length).toFixed(1))
    : 24;

  const weakSpots = {
    mostComplaints: [...stationStats].sort((a, b) => b.total - a.total).slice(0, 3),
    highestCrowding: [...stationStats].sort((a, b) => b.crowdingScore - a.crowdingScore).slice(0, 3),
    weakestFeeders: [...stationStats].sort((a, b) => a.feederCoverage - b.feederCoverage).slice(0, 3)
  };

  return {
    isDemoData: false,
    totals: {
      totalReports: reports.length,
      openReports: reports.filter((r) => r.status === 'Open').length,
      inProgressReports: reports.filter((r) => r.status === 'In progress').length,
      resolvedReports: resolvedCount,
      openHighSeverityCount: openHighSeverity.length,
      avgResolutionHours,
      avgSlaTargetHours,
      slaCompliancePct: resolvedCount ? Math.round((slaMetCount / resolvedCount) * 100) : 100
    },
    stationStats,
    topCategories,
    openHighSeverity: openHighSeverity.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)),
    weakSpots
  };
}

module.exports = {
  listReports,
  getReportById,
  createReport,
  updateReportStatus,
  getDashboardAnalytics
};
