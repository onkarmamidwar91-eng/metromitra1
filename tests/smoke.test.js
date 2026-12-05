const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// Use a clean test DB backup/restore so seeded DB stays intact
const DB_FILE = path.join(__dirname, '..', 'data', 'metromitra.db');
const DB_WAL = path.join(__dirname, '..', 'data', 'metromitra.db-wal');
const DB_SHM = path.join(__dirname, '..', 'data', 'metromitra.db-shm');
const UPLOADS_DIR = path.join(__dirname, '..', 'data', 'uploads');

const app = require('../server/index');
const { db } = require('../server/db');
const { ADMIN_PASSWORD } = require('../server/config');

function requestRaw(baseUrl, method, reqPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, baseUrl);
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      url,
      {
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const raw = buf.toString('utf8');
          let json = null;
          try { json = JSON.parse(raw); } catch (_) {}
          resolve({ status: res.statusCode, body: json, raw, buf });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTests() {
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const createdFiles = [];
  let createdReportId = null;
  let createdTicketId = null;
  let createdScoreId = null;
  let createdJourneyToken = null;
  let createdSosId = null;

  try {
    // 1. Health check (SQLite) & static HTML
    const health = await requestRaw(baseUrl, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.storage, 'sqlite');

    const indexHtml = await requestRaw(baseUrl, 'GET', '/');
    assert.equal(indexHtml.status, 200);
    assert.match(indexHtml.raw, /Metro Mitra/);
    assert.match(indexHtml.raw, /Find Nearest \(GPS\)/);

    const adminHtml = await requestRaw(baseUrl, 'GET', '/admin');
    assert.equal(adminHtml.status, 200);
    assert.match(adminHtml.raw, /Live Rider SOS Alerts/);

    // 2. Real GPS nearest station lookup (near Civil Court coordinates)
    const nearestRes = await requestRaw(baseUrl, 'GET', '/api/stations/nearest?lat=18.5269&lng=73.8580');
    assert.equal(nearestRes.status, 200);
    assert.equal(nearestRes.body.nearest[0].station.name, 'Civil Court');
    assert.ok(nearestRes.body.nearest[0].distanceKm < 0.2);

    // 3. Booking extraction (Marathi transliteration + partial follow-up)
    const mrBooking = await requestRaw(baseUrl, 'POST', '/api/parse-booking', {
      transcript: 'सिव्हिल कोर्ट ते शिवाजीनगर दोन तिकीट',
      language: 'mr-IN'
    });
    assert.equal(mrBooking.status, 200);
    assert.equal(mrBooking.body.complete, true);
    assert.equal(mrBooking.body.booking.from, 'Civil Court');
    assert.equal(mrBooking.body.booking.to, 'Shivajinagar');
    assert.equal(mrBooking.body.booking.passengers, 2);

    // 4. Persisted QR Ticket generation in SQLite
    const ticketRes = await requestRaw(baseUrl, 'POST', '/api/tickets', {
      from: 'Civil Court',
      to: 'Maan',
      passengers: 2,
      ticketType: 'single'
    });
    assert.equal(ticketRes.status, 201);
    createdTicketId = ticketRes.body.ticket.id;
    assert.equal(ticketRes.body.ticket.totalFare, 70); // 2 * 35 official slab
    assert.ok(ticketRes.body.ticket.qrDataUrl.startsWith('data:image/png;base64,'));

    const ticketList = await requestRaw(baseUrl, 'GET', '/api/tickets');
    assert.equal(ticketList.status, 200);
    assert.ok(ticketList.body.tickets.some((t) => t.id === createdTicketId));

    // 4b. Real PMPML GTFS feeders & stops near Civil Court
    const feederRes = await requestRaw(baseUrl, 'GET', '/api/data/feeders?station=Civil%20Court');
    assert.equal(feederRes.status, 200);
    assert.ok(Array.isArray(feederRes.body.pmpmlStops) && feederRes.body.pmpmlStops.length > 0);
    assert.ok(feederRes.body.pmpmlStops.some((s) => Array.isArray(s.routes) && s.routes.length > 0));

    // 4c. All-mode fare, time & availability planner (daytime vs late night)
    const dayPlan = await requestRaw(baseUrl, 'POST', '/api/plan-multimodal', {
      from: 'Civil Court',
      to: 'Maan',
      departureTime: '12:30'
    });
    assert.equal(dayPlan.status, 200);
    assert.equal(dayPlan.body.modes.length, 4);
    assert.equal(dayPlan.body.modes.find((m) => m.id === 'metro').available, true);
    assert.equal(dayPlan.body.modes.find((m) => m.id === 'bus').available, true);
    assert.ok(dayPlan.body.modes.find((m) => m.id === 'bus').gtfsTrips.length > 0);
    assert.ok(dayPlan.body.modes.find((m) => m.id === 'rickshaw').fareInr > 0);
    assert.ok(dayPlan.body.modes.find((m) => m.id === 'cab').fareInr > 0);

    const nightPlan = await requestRaw(baseUrl, 'POST', '/api/plan-multimodal', {
      from: 'Civil Court',
      to: 'Maan',
      departureTime: '01:30'
    });
    assert.equal(nightPlan.status, 200);
    assert.equal(nightPlan.body.modes.find((m) => m.id === 'metro').available, false);
    assert.equal(nightPlan.body.modes.find((m) => m.id === 'bus').available, false);
    assert.equal(nightPlan.body.modes.find((m) => m.id === 'rickshaw').available, true);
    assert.equal(nightPlan.body.modes.find((m) => m.id === 'cab').available, true);

    // 4d. Anywhere-to-anywhere Google Places + Routes planning (arbitrary non-station places)
    const anywherePlan = await requestRaw(baseUrl, 'POST', '/api/plan-multimodal', {
      from: 'Magarpatta City Pune',
      to: 'Pune International Airport',
      departureTime: '14:00'
    });
    assert.equal(anywherePlan.status, 200);
    assert.ok(anywherePlan.body.roadDistanceKm > 3);
    assert.equal(anywherePlan.body.modes.length, 4);

    // 5. Smart Fare & Pass Advisor
    const fareAdv = await requestRaw(baseUrl, 'POST', '/api/advise-fare', {
      query: 'I travel Civil Court to Maan, 5 days a week',
      language: 'en-IN'
    });
    assert.equal(fareAdv.status, 200);
    assert.equal(fareAdv.body.advice.cheapest.id, 'monthly_pass');

    // 6. Real Photo Upload + Report Persistence + Serving /uploads/<file>
    const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const createReportRes = await requestRaw(baseUrl, 'POST', '/api/reports', {
      station: 'Civil Court',
      category: 'Escalator or lift out of order',
      severity: 'high',
      summary: 'Smoke test escalator report with real image file',
      imageBase64: tinyPngBase64,
      imageMimeType: 'image/png',
      hasPhoto: true
    });
    assert.equal(createReportRes.status, 201);
    createdReportId = createReportRes.body.report.id;
    assert.ok(createReportRes.body.report.photoUrl.startsWith('/uploads/'));
    createdFiles.push(path.join(UPLOADS_DIR, path.basename(createReportRes.body.report.photoUrl)));

    const photoFetch = await requestRaw(baseUrl, 'GET', createReportRes.body.report.photoUrl);
    assert.equal(photoFetch.status, 200);
    assert.ok(photoFetch.buf.length > 20);

    // 7. 4MB photo size limit
    const oversizedBase64 = Buffer.alloc(4 * 1024 * 1024 + 100, 65).toString('base64');
    const tooBigRes = await requestRaw(baseUrl, 'POST', '/api/classify-issue', {
      description: 'Broken escalator',
      imageBase64: oversizedBase64,
      imageMimeType: 'image/png'
    });
    assert.equal(tooBigRes.status, 413);

    // 8. Real Live Journey Sharing + GPS Update + Polling
    const journeyRes = await requestRaw(baseUrl, 'POST', '/api/journeys', {
      fromStation: 'Civil Court',
      toStation: 'Maan',
      lat: 18.52689,
      lng: 73.85802
    });
    assert.equal(journeyRes.status, 201);
    createdJourneyToken = journeyRes.body.journey.token;

    const journeyPatch = await requestRaw(baseUrl, 'PATCH', `/api/journeys/${createdJourneyToken}`, {
      lat: 18.5529,
      lng: 73.8286,
      status: 'Active'
    });
    assert.equal(journeyPatch.status, 200);
    assert.equal(journeyPatch.body.journey.lat, 18.5529);

    // 9. Real Persisted SOS Alert & Admin Visibility/Status Update
    const sosRes = await requestRaw(baseUrl, 'POST', '/api/sos', {
      station: 'Shivajinagar',
      lat: 18.53,
      lng: 73.848,
      note: 'Smoke test SOS'
    });
    assert.equal(sosRes.status, 201);
    createdSosId = sosRes.body.alert.id;

    const adminAnalytics = await requestRaw(baseUrl, 'GET', '/api/admin/analytics', null, {
      'x-admin-password': ADMIN_PASSWORD
    });
    assert.equal(adminAnalytics.status, 200);
    assert.ok(adminAnalytics.body.sosAlerts.some((a) => a.id === createdSosId));

    const sosAck = await requestRaw(
      baseUrl,
      'PATCH',
      `/api/sos/${createdSosId}`,
      { status: 'Acknowledged' },
      { 'x-admin-password': ADMIN_PASSWORD }
    );
    assert.equal(sosAck.status, 200);
    assert.equal(sosAck.body.alert.status, 'Acknowledged');

    // 10. Game score sanitization & SQLite persistence
    const scoreRes = await requestRaw(baseUrl, 'POST', '/api/game/scores', {
      nickname: '<script>RealDriver</script>',
      level: 'Normal',
      score: 640,
      stationsStopped: 4
    });
    assert.equal(scoreRes.status, 201);
    createdScoreId = scoreRes.body.entry.id;
    assert.ok(!scoreRes.body.entry.nickname.includes('<'));

    console.log('ALL REAL-APP SQLITE & API SMOKE TESTS PASSED!');
  } finally {
    // Clean up test-created records so seeded DB remains clean
    if (createdReportId) db.prepare('DELETE FROM reports WHERE id = ?').run(createdReportId);
    if (createdTicketId) db.prepare('DELETE FROM tickets WHERE id = ?').run(createdTicketId);
    if (createdScoreId) db.prepare('DELETE FROM scores WHERE id = ?').run(createdScoreId);
    if (createdJourneyToken) db.prepare('DELETE FROM live_journeys WHERE token = ?').run(createdJourneyToken);
    if (createdSosId) db.prepare('DELETE FROM sos_alerts WHERE id = ?').run(createdSosId);
    for (const f of createdFiles) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    server.close();
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
