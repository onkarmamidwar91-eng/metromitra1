const {
  GEMINI_API_KEY,
  GEMINI_MODEL,
  GEMINI_TIMEOUT_MS,
  ISSUE_CATEGORIES
} = require('../config');
const { listStations, matchStation } = require('../adapters/stationsAdapter');
const { calculateFare, loadFaresData } = require('../adapters/faresAdapter');
const { listAllFeeders } = require('../adapters/feedersAdapter');
const {
  fallbackParseBooking,
  fallbackAsk,
  fallbackAdviseFare,
  fallbackClassifyIssue,
  fallbackWeeklyInsight,
  fallbackGameFeedback
} = require('./fallbacks');

const LANGUAGE_LABELS = {
  'en-IN': 'English ONLY',
  'hi-IN': 'Hindi (हिन्दी देवनागरी लिपि) ONLY — never reply in English',
  'mr-IN': 'Marathi (मराठी देवनागरी लिपि) ONLY — never reply in English'
};

function stripCodeFences(text) {
  return String(text || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

async function callGeminiRaw({ systemInstruction, parts, expectJson = false }) {
  if (!GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY not configured');
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;

  const body = {
    systemInstruction: {
      parts: [{ text: systemInstruction }]
    },
    contents: [
      {
        role: 'user',
        parts
      }
    ],
    generationConfig: {
      temperature: expectJson ? 0.1 : 0.3,
      maxOutputTokens: 350,
      ...(expectJson ? { responseMimeType: 'application/json' } : {})
    }
  };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS)
  });

  if (!response.ok) {
    const errBody = await response.text().catch(() => '');
    throw new Error(`Gemini HTTP ${response.status}: ${errBody.slice(0, 150)}`);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error('Empty Gemini response');
  }
  return text.trim();
}

async function parseBookingWithGemini({ transcript, context = {}, language = 'en-IN' }) {
  const stations = listStations().map((s) => ({
    name: s.name,
    hi: s.name_hi,
    mr: s.name_mr,
    aliases: s.aliases
  }));

  const langLabel = LANGUAGE_LABELS[language] || 'English';
  const systemInstruction = `You are Metro Mitra's Pune Metro ticket extraction engine.
Return STRICT JSON ONLY with keys:
{
  "from": string | null,
  "to": string | null,
  "passengers": number | null,
  "ticket_type": "single" | "return",
  "followUpQuestion": string | null,
  "offTopic": boolean
}
Rules:
1. Match station names fuzzily against the provided station list (handle Hindi/Marathi transliterations like शिवाजीनगर -> Shivajinagar, माण -> Maan, सिव्हिल कोर्ट -> Civil Court).
2. Always output canonical English station "name" from the list for "from" and "to", or null if missing/unclear.
3. Merge with any existing context: ${JSON.stringify(context)}.
4. Default passengers to 1 and ticket_type to "single" unless user specifies otherwise.
5. If "from" or "to" is missing or identical, set followUpQuestion to ONE short friendly question in ${langLabel} (under 25 words). Otherwise set followUpQuestion to null.
6. If request is completely unrelated to metro travel, set offTopic: true and write a polite steer-back followUpQuestion in ${langLabel}.`;

  try {
    const raw = await callGeminiRaw({
      systemInstruction,
      parts: [{
        text: `Stations: ${JSON.stringify(stations)}\nUser transcript: "${transcript}"`
      }],
      expectJson: true
    });

    const parsed = JSON.parse(stripCodeFences(raw));
    if (parsed.offTopic) {
      return {
        complete: false,
        booking: { from: null, to: null, passengers: 1, ticket_type: 'single' },
        followUpQuestion: parsed.followUpQuestion || fallbackAsk({ query: transcript, language }).answer,
        usedFallback: false
      };
    }

    const fromStation = parsed.from ? matchStation(parsed.from) : (context.from ? matchStation(context.from) : null);
    const toStation = parsed.to ? matchStation(parsed.to) : (context.to ? matchStation(context.to) : null);
    const passengers = Math.max(1, Math.min(20, Number(parsed.passengers || context.passengers || 1)));
    const ticketType = parsed.ticket_type === 'return' ? 'return' : 'single';

    if (!fromStation || !toStation || fromStation.id === toStation.id) {
      const fb = fallbackParseBooking({
        transcript,
        context: {
          from: fromStation ? fromStation.name : null,
          to: toStation && (!fromStation || toStation.id !== fromStation.id) ? toStation.name : null,
          passengers,
          ticket_type: ticketType
        },
        language
      });
      return {
        ...fb,
        followUpQuestion: parsed.followUpQuestion || fb.followUpQuestion,
        usedFallback: false
      };
    }

    const fareCalc = calculateFare(fromStation, toStation, { passengers, ticketType });
    const fbReadback = fallbackParseBooking({
      transcript: `${fromStation.name} to ${toStation.name} ${passengers} ${ticketType}`,
      language
    });

    return {
      complete: true,
      booking: {
        from: fromStation.name,
        to: toStation.name,
        passengers,
        ticket_type: ticketType
      },
      fareDetails: fareCalc,
      readbackText: fbReadback.readbackText,
      followUpQuestion: null,
      usedFallback: false
    };
  } catch (err) {
    console.warn('Gemini parseBooking fallback:', err.message);
    return fallbackParseBooking({ transcript, context, language });
  }
}

async function askMetroAssistant({ query, language = 'en-IN', stationId = '' }) {
  const langLabel = LANGUAGE_LABELS[language] || 'English';
  const stations = listStations();
  const feeders = listAllFeeders();

  const systemInstruction = `You are Metro Mitra, a helpful Pune Metro prototype assistant.
Rules:
1. Respond ONLY in ${langLabel}, in short, friendly, plain sentences (under 60 words total).
2. Answer ONLY using the provided demo station and feeder JSON data. Never invent fares, timings, or facilities.
3. If the requested station or detail is not in the provided data, clearly say you do not have that information in the demo data.
4. Politely refuse off-topic requests (weather, jokes, coding, politics, etc.) and steer back to the Pune Metro journey or the driving game.
5. Remind subtly only when relevant that times/fares are demo data.`;

  try {
    const answer = await callGeminiRaw({
      systemInstruction,
      parts: [{
        text: `Selected station hint: "${stationId}"\nStations data: ${JSON.stringify(stations)}\nFeeders data: ${JSON.stringify(feeders)}\nUser question: "${query}"`
      }]
    });

    return {
      answer,
      usedFallback: false
    };
  } catch (err) {
    console.warn('Gemini ask fallback:', err.message);
    return fallbackAsk({ query, language, stationId });
  }
}

async function adviseFareWithGemini({ query = '', from, to, daysPerWeek, tripsPerDay, isStudent, language = 'en-IN' }) {
  // Always compute exact deterministic numbers from faresAdapter first so numbers are never hallucinated
  const deterministic = fallbackAdviseFare({
    query,
    from,
    to,
    daysPerWeek,
    tripsPerDay,
    isStudent,
    language
  });

  if (!deterministic.advice) {
    return deterministic;
  }

  const langLabel = LANGUAGE_LABELS[language] || 'English';
  const faresMeta = loadFaresData().discounts;

  try {
    const explanation = await callGeminiRaw({
      systemInstruction: `You are Metro Mitra's fare advisor.
Respond ONLY in ${langLabel}, in short, friendly, plain sentences under 60 words.
Use ONLY the exact calculated numbers provided below. Mention that these are demo prices.`,
      parts: [{
        text: `Calculated options: ${JSON.stringify(deterministic.advice)}\nDiscount rules: ${JSON.stringify(faresMeta)}\nUser query: "${query || `${deterministic.advice.from} to ${deterministic.advice.to}`}"`
      }]
    });

    return {
      advice: deterministic.advice,
      explanation,
      usedFallback: false
    };
  } catch (err) {
    console.warn('Gemini adviseFare fallback:', err.message);
    return deterministic;
  }
}

async function classifyIssueWithGemini({ description = '', stationHint = '', imageBase64 = '', imageMimeType = '' }) {
  const stations = listStations().map((s) => s.name);
  const hasPhoto = Boolean(imageBase64);

  const systemInstruction = `You classify Pune Metro rider issue reports.
Return STRICT JSON ONLY:
{
  "station": string,
  "category": "${ISSUE_CATEGORIES.join('" | "')}",
  "severity": "low" | "medium" | "high",
  "summary": string
}
Rules:
1. station must be one of: ${JSON.stringify(stations)} (use stationHint if unclear, default "Civil Court").
2. severity: "high" for out-of-order lifts/escalators, safety hazards, or severe overcrowding; "medium" for dirty platforms/toilets or staff behaviour; "low" for minor bench damage.
3. summary must be one concise factual line (max 18 words) describing the issue.`;

  const parts = [
    {
      text: `Station hint: "${stationHint || 'not provided'}"\nRider description: "${description || 'Photo submitted without text'}"`
    }
  ];

  if (imageBase64 && imageMimeType) {
    parts.push({
      inlineData: {
        mimeType: imageMimeType,
        data: imageBase64
      }
    });
  }

  try {
    const raw = await callGeminiRaw({
      systemInstruction,
      parts,
      expectJson: true
    });

    const parsed = JSON.parse(stripCodeFences(raw));
    const matchedStation = matchStation(parsed.station || stationHint);
    const category = ISSUE_CATEGORIES.find(
      (c) => c.toLowerCase() === String(parsed.category || '').toLowerCase()
    ) || 'Dirty platform';
    const severity = ['low', 'medium', 'high'].includes(String(parsed.severity).toLowerCase())
      ? String(parsed.severity).toLowerCase()
      : 'medium';

    return {
      station: matchedStation ? matchedStation.name : (stationHint || 'Civil Court'),
      category,
      severity,
      summary: String(parsed.summary || description || `${category} reported`).slice(0, 140),
      usedFallback: false
    };
  } catch (err) {
    console.warn('Gemini classifyIssue fallback:', err.message);
    return fallbackClassifyIssue({ description, stationHint, hasPhoto });
  }
}

async function generateWeeklyInsightWithGemini({ analytics, reports }) {
  const recentSummary = reports.slice(0, 20).map((r) => ({
    station: r.station,
    category: r.category,
    severity: r.severity,
    status: r.status,
    summary: r.summary
  }));

  try {
    const insight = await callGeminiRaw({
      systemInstruction: `You are an operations analyst for Pune Metro's prototype dashboard.
Write a short, plain-language weekly summary listing the TOP 5 problems and concrete suggested fixes.
Use ONLY the provided analytics and reports. Never invent metrics.`,
      parts: [{
        text: `Analytics: ${JSON.stringify(analytics)}\nRecent reports sample: ${JSON.stringify(recentSummary)}`
      }]
    });
    return { insight, usedFallback: false };
  } catch (err) {
    console.warn('Gemini insight fallback:', err.message);
    return fallbackWeeklyInsight({ analytics });
  }
}

async function generateGameFeedbackWithGemini({ stats, language = 'en-IN' }) {
  const langLabel = LANGUAGE_LABELS[language] || 'English';

  try {
    const feedback = await callGeminiRaw({
      systemInstruction: `You are the driving coach in the unofficial fan-made simulation "Drive Your Pune Metro".
Write a short, encouraging 1-2 sentence feedback message (under 40 words) ONLY in ${langLabel}, commenting on their braking, speed control, or station stops.`,
      parts: [{
        text: `Ride stats: ${JSON.stringify(stats)}`
      }]
    });
    return { feedback, usedFallback: false };
  } catch (err) {
    console.warn('Gemini game feedback fallback:', err.message);
    return fallbackGameFeedback({ stats, language });
  }
}

async function transcribeAudioWithGemini({ audioBase64, mimeType = 'audio/webm', language = 'en-IN' }) {
  const langName = language === 'mr-IN' ? 'Marathi' : language === 'hi-IN' ? 'Hindi' : 'English';
  const systemInstruction = `Transcribe the user's spoken Pune Metro voice request accurately.
Rules:
1. Primary expected language is ${langName} (or mixed English/Marathi/Hindi Pune station names like Civil Court, Shivajinagar, Maan, Vanaz, Swargate).
2. Output ONLY the exact transcribed text (no quotes, no commentary).
3. If the audio is silent or unintelligible, return empty string "".`;

  const raw = await callGeminiRaw({
    systemInstruction,
    parts: [
      { text: 'Transcribe this audio recording.' },
      { inlineData: { mimeType, data: audioBase64 } }
    ]
  });

  const clean = String(raw || '').replace(/^["']|["']$/g, '').trim();
  return { transcript: clean === '""' ? '' : clean };
}

module.exports = {
  parseBookingWithGemini,
  askMetroAssistant,
  adviseFareWithGemini,
  classifyIssueWithGemini,
  generateWeeklyInsightWithGemini,
  generateGameFeedbackWithGemini,
  transcribeAudioWithGemini
};
