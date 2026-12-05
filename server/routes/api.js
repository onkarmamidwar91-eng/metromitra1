const express = require('express');
const {
  ADMIN_PASSWORD,
  USING_DEFAULT_ADMIN_PASSWORD,
  MAX_IMAGE_BYTES,
  GEMINI_API_KEY,
  GEMINI_MODEL,
  GOOGLE_MAPS_API_KEY,
  NTFY_TOPIC
} = require('../config');
const mapsService = require('../services/maps');
const { createRateLimiter } = require('../middleware/rateLimit');
const {
  sanitizeText,
  normalizeLanguage,
  sanitizeNumber
} = require('../middleware/sanitize');

const stationsAdapter = require('../adapters/stationsAdapter');
const faresAdapter = require('../adapters/faresAdapter');
const feedersAdapter = require('../adapters/feedersAdapter');
const ticketsAdapter = require('../adapters/ticketsAdapter');
const reportsAdapter = require('../adapters/reportsAdapter');
const scoresAdapter = require('../adapters/scoresAdapter');
const safetyAdapter = require('../adapters/safetyAdapter');
const pmpmlAdapter = require('../adapters/pmpmlAdapter');
const multimodalAdapter = require('../adapters/multimodalAdapter');

const {
  parseBookingWithGemini,
  askMetroAssistant,
  adviseFareWithGemini,
  classifyIssueWithGemini,
  generateWeeklyInsightWithGemini,
  generateGameFeedbackWithGemini,
  transcribeAudioWithGemini
} = require('../services/gemini');

const router = express.Router();

const aiLimiter = createRateLimiter({ windowMs: 60_000, max: 40 });
const writeLimiter = createRateLimiter({ windowMs: 60_000, max: 40 });

function requireAdmin(req, res, next) {
  const provided = String(
    req.headers['x-admin-password'] || req.body?.adminPassword || req.query?.adminPassword || ''
  ).trim();
  if (!provided || provided !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Unauthorized: invalid admin password.' });
  }
  return next();
}

router.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'metro-mitra',
    storage: 'sqlite',
    geminiConfigured: Boolean(GEMINI_API_KEY),
    geminiModel: GEMINI_MODEL,
    googleMapsConfigured: Boolean(GOOGLE_MAPS_API_KEY),
    ntfyConfigured: Boolean(NTFY_TOPIC),
    timestamp: new Date().toISOString()
  });
});

// Stations, Nearest GPS lookup (enriched with Google Routes API v2), Fares, and Feeders (enriched with Google Places New)
router.get('/data/stations', (_req, res) => {
  res.json({
    meta: stationsAdapter.getMeta(),
    stations: stationsAdapter.listStations(),
    gameStations: stationsAdapter.getGameLineStations()
  });
});

router.get('/stations/nearest', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ error: 'Valid lat and lng coordinates are required.' });
  }
  const nearest = stationsAdapter.findNearestStations(lat, lng, 3);
  if (nearest.length && GOOGLE_MAPS_API_KEY) {
    try {
      const top = nearest[0];
      const walkRoute = await mapsService.computeRoute(lat, lng, top.station.lat, top.station.lng, 'WALK');
      if (walkRoute) {
        top.distanceKm = walkRoute.distanceKm;
        top.walkMinutes = walkRoute.durationMin;
        top.routeSource = walkRoute.source;
      }
    } catch (err) {
      console.warn('Google Routes nearest fallback:', err.message);
    }
  }
  return res.json({ nearest });
});

router.get('/routes/plan', async (req, res) => {
  const from = stationsAdapter.matchStation(sanitizeText(req.query.from || '', 80));
  const to = stationsAdapter.matchStation(sanitizeText(req.query.to || '', 80));
  if (!from || !to) {
    return res.status(404).json({ error: 'Stations not found.' });
  }

  let routeInfo = null;
  if (GOOGLE_MAPS_API_KEY && Number.isFinite(from.lat) && Number.isFinite(to.lat)) {
    try {
      routeInfo = await mapsService.computeRoute(from.lat, from.lng, to.lat, to.lng, 'DRIVE');
    } catch (err) {
      console.warn('Google Routes plan fallback:', err.message);
    }
  }
  return res.json({ from, to, routeInfo });
});

router.get('/data/fares', (_req, res) => {
  const faresData = faresAdapter.loadFaresData();
  res.json(faresData);
});

router.get('/data/feeders', async (req, res) => {
  const station = sanitizeText(req.query.station || '', 80);
  if (station) {
    const result = feedersAdapter.getFeedersByStation(station);
    if (!result) return res.status(404).json({ error: 'Station not found.' });
    const stObj = stationsAdapter.matchStation(station);
    let liveNearbyPlaces = [];
    let pmpmlStops = [];
    if (stObj && Number.isFinite(stObj.lat) && Number.isFinite(stObj.lng)) {
      pmpmlStops = pmpmlAdapter.findNearbyBusStops(stObj.lat, stObj.lng, 0.65, 5);
      if (GOOGLE_MAPS_API_KEY) {
        try {
          liveNearbyPlaces = await mapsService.searchNearbyTransit(stObj.lat, stObj.lng, 700);
        } catch (err) {
          console.warn('Google Places nearby fallback:', err.message);
        }
      }
    }
    return res.json({ ...result, pmpmlStops, liveNearbyPlaces });
  }
  return res.json({ feeders: feedersAdapter.listAllFeeders() });
});

router.post('/plan-multimodal', async (req, res) => {
  const from = sanitizeText(req.body?.from || '', 100);
  const to = sanitizeText(req.body?.to || '', 100);
  const departureTime = sanitizeText(req.body?.departureTime || '', 10);
  const fromLat = req.body?.fromLat;
  const fromLng = req.body?.fromLng;
  const toLat = req.body?.toLat;
  const toLng = req.body?.toLng;

  const plan = await multimodalAdapter.planMultimodalJourney({
    from,
    to,
    fromLat,
    fromLng,
    toLat,
    toLng,
    departureTime
  });
  if (plan.error) {
    return res.status(400).json({ error: plan.error });
  }
  return res.json(plan);
});

// Voice fallback: Audio transcription via Gemini when browser Web Speech API fails
router.post('/transcribe-audio', aiLimiter, async (req, res) => {
  const language = normalizeLanguage(req.body?.language);
  let audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
  let mimeType = sanitizeText(req.body?.mimeType || 'audio/webm', 60).split(';')[0];

  if (audioBase64.startsWith('data:')) {
    const match = audioBase64.match(/^data:([^;]+);base64,(.+)$/i);
    if (!match) return res.status(400).json({ error: 'Invalid audio data URL.' });
    mimeType = match[1].toLowerCase();
    audioBase64 = match[2];
  }

  const allowedAudio = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav', 'audio/mpeg', 'audio/aac'];
  if (!allowedAudio.includes(mimeType)) {
    return res.status(400).json({ error: `Unsupported audio format: ${mimeType}` });
  }
  const approxBytes = Math.ceil((audioBase64.length * 3) / 4);
  if (!audioBase64 || approxBytes > MAX_IMAGE_BYTES) {
    return res.status(413).json({ error: 'Audio recording is empty or exceeds 4 MB.' });
  }

  try {
    const result = await transcribeAudioWithGemini({ audioBase64, mimeType, language });
    return res.json(result);
  } catch (err) {
    return res.status(503).json({ error: 'Voice transcription failed. Please type your request.' });
  }
});

// Feature 1: Voice ticket booking extraction + persisted ticket history
router.post('/parse-booking', aiLimiter, async (req, res) => {
  const transcript = sanitizeText(req.body?.transcript || '');
  const language = normalizeLanguage(req.body?.language);
  const context = req.body?.context && typeof req.body.context === 'object'
    ? {
        from: sanitizeText(req.body.context.from || '', 60) || null,
        to: sanitizeText(req.body.context.to || '', 60) || null,
        passengers: req.body.context.passengers ? sanitizeNumber(req.body.context.passengers, { min: 1, max: 20 }) : null,
        ticket_type: req.body.context.ticket_type === 'return' ? 'return' : 'single'
      }
    : {};

  if (!transcript) {
    return res.status(400).json({ error: 'Please speak or type your ticket request.' });
  }

  const result = await parseBookingWithGemini({ transcript, context, language });
  return res.json(result);
});

router.get('/tickets', (_req, res) => {
  res.json({ tickets: ticketsAdapter.listRecentTickets(20) });
});

router.post('/tickets', writeLimiter, async (req, res) => {
  const from = sanitizeText(req.body?.from || '', 80);
  const to = sanitizeText(req.body?.to || '', 80);
  const passengers = sanitizeNumber(req.body?.passengers, { min: 1, max: 20, fallback: 1 });
  const ticketType = req.body?.ticketType === 'return' || req.body?.ticket_type === 'return' ? 'return' : 'single';
  const isStudent = Boolean(req.body?.isStudent);

  if (!from || !to) {
    return res.status(400).json({ error: 'Both origin and destination stations are required.' });
  }
  if (from.toLowerCase() === to.toLowerCase()) {
    return res.status(400).json({ error: 'Origin and destination cannot be the same station.' });
  }

  const ticket = await ticketsAdapter.createDemoTicket({ from, to, passengers, ticketType, isStudent });
  if (!ticket) {
    return res.status(404).json({ error: 'One or both stations were not found.' });
  }

  return res.status(201).json({ ticket });
});

// Feature 2: Smart fare calculator & pass advisor
router.post('/fares/calculate', (req, res) => {
  const from = sanitizeText(req.body?.from || '', 80);
  const to = sanitizeText(req.body?.to || '', 80);
  const passengers = sanitizeNumber(req.body?.passengers, { min: 1, max: 20, fallback: 1 });
  const ticketType = req.body?.ticketType === 'return' ? 'return' : 'single';
  const isStudent = Boolean(req.body?.isStudent);

  const calc = faresAdapter.calculateFare(from, to, { passengers, ticketType, isStudent });
  if (!calc) {
    return res.status(404).json({ error: 'Stations not found in fare table.' });
  }
  return res.json(calc);
});

router.post('/advise-fare', aiLimiter, async (req, res) => {
  const query = sanitizeText(req.body?.query || '');
  const from = sanitizeText(req.body?.from || '', 80);
  const to = sanitizeText(req.body?.to || '', 80);
  const daysPerWeek = req.body?.daysPerWeek ? sanitizeNumber(req.body.daysPerWeek, { min: 1, max: 7, fallback: 5 }) : undefined;
  const tripsPerDay = req.body?.tripsPerDay ? sanitizeNumber(req.body.tripsPerDay, { min: 1, max: 6, fallback: 2 }) : undefined;
  const isStudent = typeof req.body?.isStudent === 'boolean' ? req.body.isStudent : undefined;
  const language = normalizeLanguage(req.body?.language);

  if (!query && (!from || !to)) {
    return res.status(400).json({ error: 'Provide a commute question or select start and end stations.' });
  }

  const result = await adviseFareWithGemini({
    query,
    from,
    to,
    daysPerWeek,
    tripsPerDay,
    isStudent,
    language
  });
  return res.json(result);
});

// Feature 3 & 4: Assistant Q&A
router.post('/ask', aiLimiter, async (req, res) => {
  const query = sanitizeText(req.body?.query || '');
  const language = normalizeLanguage(req.body?.language);
  const stationId = sanitizeText(req.body?.stationId || '', 60);

  if (!query) {
    return res.status(400).json({ error: 'Please enter or speak a question.' });
  }

  const result = await askMetroAssistant({ query, language, stationId });
  return res.json(result);
});

// Feature 5: Issue reporting with real photo storage & SQLite persistence
function validateImageInput(rawBase64, rawMime) {
  let imageBase64 = typeof rawBase64 === 'string' ? rawBase64.trim() : '';
  let imageMimeType = sanitizeText(rawMime || '', 40);

  if (imageBase64.startsWith('data:')) {
    const match = imageBase64.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i);
    if (!match) return { error: 'Unsupported image format. Please upload JPG, PNG, or WEBP.', status: 400 };
    imageMimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    imageBase64 = match[2];
  }

  if (imageBase64) {
    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedMimes.includes(imageMimeType)) {
      return { error: 'Unsupported image format. Please upload JPG, PNG, or WEBP.', status: 400 };
    }
    const approxBytes = Math.ceil((imageBase64.length * 3) / 4);
    if (approxBytes > MAX_IMAGE_BYTES) {
      return { error: 'Image exceeds the 4 MB maximum size limit.', status: 413 };
    }
  }

  return { imageBase64, imageMimeType };
}

router.post('/classify-issue', aiLimiter, async (req, res) => {
  const description = sanitizeText(req.body?.description || '');
  const stationHint = sanitizeText(req.body?.stationHint || '', 80);
  const imgCheck = validateImageInput(req.body?.imageBase64, req.body?.imageMimeType);
  if (imgCheck.error) {
    return res.status(imgCheck.status).json({ error: imgCheck.error });
  }

  if (!description && !imgCheck.imageBase64) {
    return res.status(400).json({ error: 'Please describe the issue or upload a photo.' });
  }

  const classified = await classifyIssueWithGemini({
    description,
    stationHint,
    imageBase64: imgCheck.imageBase64,
    imageMimeType: imgCheck.imageMimeType
  });

  return res.json(classified);
});

router.get('/reports', (req, res) => {
  const id = sanitizeText(req.query?.id || '', 24);
  if (id) {
    const report = reportsAdapter.getReportById(id);
    if (!report) return res.status(404).json({ error: `No report found with ID ${id}.` });
    return res.json({ report });
  }

  const station = sanitizeText(req.query?.station || '', 60);
  const status = sanitizeText(req.query?.status || '', 30);
  const severity = sanitizeText(req.query?.severity || '', 20);
  const reports = reportsAdapter.listReports({ station, status, severity });
  return res.json({ reports });
});

router.get('/reports/:id', (req, res) => {
  const id = sanitizeText(req.params.id || '', 24);
  const report = reportsAdapter.getReportById(id);
  if (!report) return res.status(404).json({ error: `No report found with ID ${id}.` });
  return res.json({ report });
});

router.post('/reports', writeLimiter, async (req, res) => {
  const station = sanitizeText(req.body?.station || '', 80);
  const category = sanitizeText(req.body?.category || '', 60);
  const severity = sanitizeText(req.body?.severity || 'medium', 20);
  const summary = sanitizeText(req.body?.summary || '', 240);
  const hasPhoto = Boolean(req.body?.hasPhoto);

  const imgCheck = validateImageInput(req.body?.imageBase64, req.body?.imageMimeType);
  if (imgCheck.error) {
    return res.status(imgCheck.status).json({ error: imgCheck.error });
  }

  if (!summary) {
    return res.status(400).json({ error: 'Issue summary is required.' });
  }

  const report = await reportsAdapter.createReport({
    station,
    category,
    severity,
    summary,
    imageBase64: imgCheck.imageBase64,
    imageMimeType: imgCheck.imageMimeType,
    hasPhoto
  });
  return res.status(201).json({ report });
});

router.patch('/reports/:id', writeLimiter, requireAdmin, async (req, res) => {
  const id = sanitizeText(req.params.id || '', 24);
  const status = sanitizeText(req.body?.status || '', 30);
  const result = await reportsAdapter.updateReportStatus(id, status);
  if (result.error) return res.status(404).json({ error: result.error });
  return res.json(result);
});

router.patch('/reports', writeLimiter, requireAdmin, async (req, res) => {
  const id = sanitizeText(req.body?.id || '', 24);
  const status = sanitizeText(req.body?.status || '', 30);
  const result = await reportsAdapter.updateReportStatus(id, status);
  if (result.error) return res.status(404).json({ error: result.error });
  return res.json(result);
});

// Feature 6: Real Live Journey Sharing & Persisted SOS Alerts
router.post('/journeys', writeLimiter, (req, res) => {
  const fromStation = sanitizeText(req.body?.fromStation || '', 80);
  const toStation = sanitizeText(req.body?.toStation || '', 80);
  const riderNote = sanitizeText(req.body?.riderNote || '', 140);
  const lat = Number.isFinite(Number(req.body?.lat)) ? Number(req.body.lat) : null;
  const lng = Number.isFinite(Number(req.body?.lng)) ? Number(req.body.lng) : null;

  const journey = safetyAdapter.createLiveJourney({ fromStation, toStation, lat, lng, riderNote });
  return res.status(201).json({ journey });
});

router.get('/journeys/:token', (req, res) => {
  const token = sanitizeText(req.params.token || '', 20);
  const journey = safetyAdapter.getLiveJourney(token);
  if (!journey) return res.status(404).json({ error: 'Shared journey not found or expired.' });
  return res.json({ journey });
});

router.patch('/journeys/:token', writeLimiter, (req, res) => {
  const token = sanitizeText(req.params.token || '', 20);
  const lat = req.body?.lat;
  const lng = req.body?.lng;
  const status = sanitizeText(req.body?.status || '', 20);
  const journey = safetyAdapter.updateLiveJourney(token, { lat, lng, status });
  if (!journey) return res.status(404).json({ error: 'Shared journey not found.' });
  return res.json({ journey });
});

router.post('/sos', writeLimiter, async (req, res) => {
  const station = sanitizeText(req.body?.station || '', 80);
  const note = sanitizeText(req.body?.note || '', 200);
  const lat = Number.isFinite(Number(req.body?.lat)) ? Number(req.body.lat) : null;
  const lng = Number.isFinite(Number(req.body?.lng)) ? Number(req.body.lng) : null;

  const alert = safetyAdapter.createSosAlert({ station, lat, lng, note });
  let pushSent = false;
  if (NTFY_TOPIC) {
    try {
      const gps = Number.isFinite(lat) ? ` GPS: https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}` : '';
      await fetch(`https://ntfy.sh/${encodeURIComponent(NTFY_TOPIC)}`, {
        method: 'POST',
        headers: { Title: `Metro Mitra SOS: ${alert.id}`, Priority: 'urgent' },
        body: `Station: ${station || 'Unspecified'} | ${note || 'Rider SOS'}${gps}`,
        signal: AbortSignal.timeout(4000)
      });
      pushSent = true;
    } catch (err) {
      console.warn('ntfy push failed:', err.message);
    }
  }
  return res.status(201).json({ alert, pushSent });
});

router.patch('/sos/:id', writeLimiter, requireAdmin, (req, res) => {
  const id = sanitizeText(req.params.id || '', 24);
  const status = sanitizeText(req.body?.status || '', 20);
  const result = safetyAdapter.updateSosStatus(id, status);
  if (result.error) return res.status(404).json({ error: result.error });
  return res.json(result);
});

// Feature 7: Game feedback & leaderboard
router.post('/game/feedback', aiLimiter, async (req, res) => {
  const language = normalizeLanguage(req.body?.language);
  const stats = {
    level: sanitizeText(req.body?.level || 'Normal', 20),
    score: sanitizeNumber(req.body?.score, { min: 0, max: 5000, fallback: 0 }),
    stationsStopped: sanitizeNumber(req.body?.stationsStopped, { min: 0, max: 20, fallback: 0 }),
    accuracyAvg: sanitizeNumber(req.body?.accuracyAvg, { min: 0, max: 100, fallback: 0 }),
    harshBrakes: sanitizeNumber(req.body?.harshBrakes, { min: 0, max: 50, fallback: 0 }),
    speedViolations: sanitizeNumber(req.body?.speedViolations, { min: 0, max: 50, fallback: 0 }),
    worstStation: sanitizeText(req.body?.worstStation || '', 60),
    bestStation: sanitizeText(req.body?.bestStation || '', 60)
  };

  const result = await generateGameFeedbackWithGemini({ stats, language });
  return res.json(result);
});

router.get('/game/scores', (req, res) => {
  const level = sanitizeText(req.query?.level || '', 20);
  return res.json({
    scores: scoresAdapter.getTopScores(level)
  });
});

router.post('/game/scores', writeLimiter, async (req, res) => {
  const nickname = sanitizeText(req.body?.nickname || 'Rider', 24);
  const level = sanitizeText(req.body?.level || 'Normal', 20);
  const score = sanitizeNumber(req.body?.score, { min: 0, max: 5000, fallback: 0 });
  const stationsStopped = sanitizeNumber(req.body?.stationsStopped, { min: 0, max: 20, fallback: 0 });

  const saved = await scoresAdapter.addScore({ nickname, level, score, stationsStopped });
  return res.status(201).json(saved);
});

// Feature 8: Operator Dashboard endpoints
router.post('/admin/verify', writeLimiter, (req, res) => {
  const provided = String(req.body?.password || '').trim();
  if (!provided || provided !== ADMIN_PASSWORD) {
    return res.status(401).json({ ok: false, error: 'Incorrect operator password.' });
  }
  return res.json({
    ok: true,
    usingDefaultPassword: USING_DEFAULT_ADMIN_PASSWORD
  });
});

router.get('/admin/analytics', requireAdmin, (_req, res) => {
  const analytics = reportsAdapter.getDashboardAnalytics();
  const reports = reportsAdapter.listReports();
  const sosAlerts = safetyAdapter.listSosAlerts();
  res.json({
    analytics,
    reports,
    sosAlerts
  });
});

router.post('/insight', aiLimiter, requireAdmin, async (_req, res) => {
  const analytics = reportsAdapter.getDashboardAnalytics();
  const reports = reportsAdapter.listReports();
  const result = await generateWeeklyInsightWithGemini({ analytics, reports });
  res.json({
    generatedAt: new Date().toISOString(),
    ...result
  });
});

module.exports = router;
