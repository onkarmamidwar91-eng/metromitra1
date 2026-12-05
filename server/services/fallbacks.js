const {
  listStations,
  matchStation,
  extractStationsFromText
} = require('../adapters/stationsAdapter');
const { calculateFare, advisePasses } = require('../adapters/faresAdapter');
const { getFeedersByStation } = require('../adapters/feedersAdapter');

function langPick(language, map) {
  return map[language] || map['en-IN'];
}

function parsePassengerCount(text) {
  const lower = String(text || '').toLowerCase();
  const digitMatch = lower.match(/\b([1-9]|1[0-9]|20)\b/);
  if (digitMatch) return Number(digitMatch[1]);

  const wordMap = {
    one: 1, single: 1, एक: 1,
    two: 2, couple: 2, दोनों: 2, दो: 2, दोन: 2,
    three: 3, तीन: 3,
    four: 4, चार: 4,
    five: 5, पांच: 5, पाच: 5, पाँच: 5,
    six: 6, छह: 6, सहा: 6
  };
  for (const [word, num] of Object.entries(wordMap)) {
    if (lower.includes(word)) return num;
  }
  return null;
}

function parseTicketType(text) {
  const lower = String(text || '').toLowerCase();
  if (/(return|round\s*trip|both\s*ways|वापसी|परतीचे|परतीचा|येणे\s*जाणे|आने\s*जाने)/.test(lower)) {
    return 'return';
  }
  if (/(single|one\s*way|एकेरी|सिंगल|एक\s*तरफा)/.test(lower)) {
    return 'single';
  }
  return null;
}

function stationDisplayName(station, language) {
  if (!station) return '';
  if (language === 'hi-IN' && station.name_hi) return station.name_hi;
  if (language === 'mr-IN' && station.name_mr) return station.name_mr;
  return station.name;
}

function fallbackParseBooking({ transcript, context = {}, language = 'en-IN' }) {
  const foundStations = extractStationsFromText(transcript);
  let fromStation = context.from ? matchStation(context.from) : null;
  let toStation = context.to ? matchStation(context.to) : null;

  if (foundStations.length >= 2) {
    fromStation = foundStations[0];
    toStation = foundStations[1];
  } else if (foundStations.length === 1) {
    if (!fromStation) {
      fromStation = foundStations[0];
    } else if (!toStation && foundStations[0].id !== fromStation.id) {
      toStation = foundStations[0];
    } else if (!toStation) {
      toStation = foundStations[0];
    }
  }

  const parsedPax = parsePassengerCount(transcript);
  const passengers = parsedPax || context.passengers || 1;
  const parsedType = parseTicketType(transcript);
  const ticketType = parsedType || context.ticket_type || 'single';

  if (!fromStation) {
    return {
      complete: false,
      booking: {
        from: null,
        to: toStation ? toStation.name : null,
        passengers,
        ticket_type: ticketType
      },
      followUpQuestion: langPick(language, {
        'en-IN': 'Which station would you like to board from? For example, Civil Court or Shivajinagar.',
        'hi-IN': 'आप किस स्टेशन से यात्रा शुरू करना चाहते हैं? जैसे सिविल कोर्ट या शिवाजीनगर।',
        'mr-IN': 'तुम्हाला कोणत्या स्टेशनवरून प्रवास सुरू करायचा आहे? जसे सिव्हिल कोर्ट किंवा शिवाजीनगर.'
      }),
      usedFallback: true
    };
  }

  if (!toStation || toStation.id === fromStation.id) {
    return {
      complete: false,
      booking: {
        from: fromStation.name,
        to: null,
        passengers,
        ticket_type: ticketType
      },
      followUpQuestion: langPick(language, {
        'en-IN': `Got it, starting from ${fromStation.name}. Which destination station are you travelling to?`,
        'hi-IN': `ठीक है, ${stationDisplayName(fromStation, 'hi-IN')} से। आपको किस स्टेशन जाना है?`,
        'mr-IN': `ठीक आहे, ${stationDisplayName(fromStation, 'mr-IN')} पासून. तुम्हाला कोणत्या स्टेशनवर जायचे आहे?`
      }),
      usedFallback: true
    };
  }

  const fareCalc = calculateFare(fromStation, toStation, { passengers, ticketType });
  const fromLabel = stationDisplayName(fromStation, language);
  const toLabel = stationDisplayName(toStation, language);
  const typeLabel = langPick(language, {
    'en-IN': ticketType === 'return' ? 'return' : 'single',
    'hi-IN': ticketType === 'return' ? 'रिटर्न' : 'सिंगल',
    'mr-IN': ticketType === 'return' ? 'परतीचे' : 'सिंगल'
  });

  const readbackText = langPick(language, {
    'en-IN': `Booking ${passengers} ${typeLabel} demo ticket from ${fromLabel} to ${toLabel}. Total fare is ₹${fareCalc.totalFare}. Say yes or tap Confirm to pay.`,
    'hi-IN': `${fromLabel} से ${toLabel} के लिए ${passengers} ${typeLabel} डेमो टिकट। कुल किराया ₹${fareCalc.totalFare} है। कन्फर्म करने के लिए हाँ बोलें या बटन दबाएं।`,
    'mr-IN': `${fromLabel} ते ${toLabel} साठी ${passengers} ${typeLabel} डेमो तिकीट. एकूण भाडे ₹${fareCalc.totalFare} आहे. कन्फर्म करण्यासाठी होय म्हणा किंवा बटण दाबा.`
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
    readbackText,
    followUpQuestion: null,
    usedFallback: true
  };
}

function isOffTopic(query) {
  const lower = String(query || '').toLowerCase();
  const metroKeywords = /(metro|station|ticket|fare|pass|train|bus|auto|bike|feeder|lift|elevator|escalator|toilet|restroom|exit|gate|platform|walk|sos|report|game|drive|pune|court|maan|shivaji|vanaz|deccan|pmc|wakad|hinjewadi|balewadi|university|swargate|ramwadi|मेट्रो|स्टेशन|तिकीट|टिकट|भाडे|किराया|लिफ्ट|टॉयलेट|बस|ऑटो|शिवाजीनगर|सिव्हिल|माण)/;
  if (metroKeywords.test(lower)) return false;
  if (/(weather|joke|movie|cricket|bitcoin|stock|recipe|cook|president|prime minister|homework|code|python|poem|song|love)/.test(lower)) {
    return true;
  }
  return false;
}

function fallbackAsk({ query, language = 'en-IN', stationId = '' }) {
  if (isOffTopic(query)) {
    return {
      answer: langPick(language, {
        'en-IN': 'I can only help with Pune Metro demo tickets, stations, fares, last-mile feeders, or the driving game. What would you like to check?',
        'hi-IN': 'मैं केवल पुणे मेट्रो डेमो टिकट, स्टेशन, किराया, फीडर या ड्राइविंग गेम में मदद कर सकता हूँ। आप क्या जानना चाहते हैं?',
        'mr-IN': 'मी फक्त पुणे मेट्रो डेमो तिकीट, स्टेशन, भाडे, फीडर किंवा गेमबद्दल मदत करू शकतो. तुम्हाला काय तपासायचे आहे?'
      }),
      usedFallback: true,
      outOfScope: true
    };
  }

  const lower = String(query || '').toLowerCase();
  const mentioned = extractStationsFromText(query);
  const station = (stationId ? matchStation(stationId) : null) || mentioned[0] || null;

  if (!station) {
    const sampleNames = listStations().slice(0, 5).map((s) => s.name).join(', ');
    return {
      answer: langPick(language, {
        'en-IN': `I do not have that exact station in our demo data. Try asking about ${sampleNames}, Hinjewadi Phase 1, or Maan.`,
        'hi-IN': `हमारे डेमो डेटा में यह स्टेशन नहीं मिला। कृपया Civil Court, Shivajinagar, Vanaz, या Maan के बारे में पूछें।`,
        'mr-IN': `आमच्या डेमो डेटामध्ये हे स्टेशन सापडले नाही. कृपया Civil Court, Shivajinagar, Vanaz, किंवा Maan बद्दल विचारा.`
      }),
      usedFallback: true
    };
  }

  const stName = stationDisplayName(station, language);

  // Last-mile / feeder question
  if (/(bus|auto|rickshaw|bike|feeder|stand|reach|get from|last mile|पुढे|बस|ऑटो|रिक्षा|कसे जाऊ|कैसे जाएं)/.test(lower)) {
    const feederData = getFeedersByStation(station);
    if (!feederData || !feederData.options.length) {
      return {
        answer: langPick(language, {
          'en-IN': `I don't have feeder details for ${stName} in the demo dataset.`,
          'hi-IN': `${stName} के लिए फीडर जानकारी डेमो डेटा में उपलब्ध नहीं है।`,
          'mr-IN': `${stName} साठी फीडर माहिती डेमो डेटामध्ये उपलब्ध नाही.`
        }),
        usedFallback: true
      };
    }

    // Check if query mentions a specific landmark/destination like "bus stand"
    const matchingOpt = feederData.options.find((opt) =>
      lower.includes('bus stand') && opt.destination.toLowerCase().includes('bus stand')
    ) || feederData.options[0];
    const altOpt = feederData.options[1];

    return {
      answer: langPick(language, {
        'en-IN': `From ${stName}: take ${matchingOpt.mode} (${matchingOpt.route}) for ₹${matchingOpt.fare_inr}, ${matchingOpt.walk_min} min walk + ${matchingOpt.wait_min} min wait.${altOpt ? ` Or ${altOpt.mode} at ₹${altOpt.fare_inr}.` : ''}`,
        'hi-IN': `${stName} से ${matchingOpt.mode} लें (किराया ₹${matchingOpt.fare_inr}, पैदल ${matchingOpt.walk_min} मिनट, प्रतीक्षा ${matchingOpt.wait_min} मिनट)।${altOpt ? ` या ₹${altOpt.fare_inr} में ${altOpt.mode} भी उपलब्ध है।` : ''}`,
        'mr-IN': `${stName} येथून ${matchingOpt.mode} घ्या (भाडे ₹${matchingOpt.fare_inr}, चालणे ${matchingOpt.walk_min} मिनिटे, प्रतीक्षा ${matchingOpt.wait_min} मिनिटे).${altOpt ? ` किंवा ₹${altOpt.fare_inr} मध्ये ${altOpt.mode} उपलब्ध आहे.` : ''}`
      }),
      station: station.name,
      feeders: feederData.options,
      usedFallback: true
    };
  }

  // Specific facility Q&A
  if (/(lift|elevator|लिफ्ट)/.test(lower)) {
    return {
      answer: langPick(language, {
        'en-IN': `${stName} lifts (demo data): ${station.lifts}.`,
        'hi-IN': `${stName} लिफ्ट (डेमो डेटा): ${station.lifts}।`,
        'mr-IN': `${stName} लिफ्ट (डेमो डेटा): ${station.lifts}.`
      }),
      station: station.name,
      usedFallback: true
    };
  }

  if (/(toilet|washroom|restroom|bathroom|शौचालय|टॉयलेट)/.test(lower)) {
    return {
      answer: langPick(language, {
        'en-IN': `${stName} toilets (demo data): ${station.toilets}.`,
        'hi-IN': `${stName} शौचालय (डेमो डेटा): ${station.toilets}।`,
        'mr-IN': `${stName} स्वच्छतागृह (डेमो डेटा): ${station.toilets}.`
      }),
      station: station.name,
      usedFallback: true
    };
  }

  if (/(exit|gate|entry|बाहर|गेट|प्रवेश)/.test(lower)) {
    const exitsText = station.exits.map((e) => `${e.gate}: ${e.landmark}`).join('; ');
    return {
      answer: langPick(language, {
        'en-IN': `${stName} exits (demo data): ${exitsText}.`,
        'hi-IN': `${stName} निकास द्वार (डेमो डेटा): ${exitsText}।`,
        'mr-IN': `${stName} बाहेर पडण्याचे मार्ग (डेमो डेटा): ${exitsText}.`
      }),
      station: station.name,
      usedFallback: true
    };
  }

  if (/(platform|प्लॅटफॉर्म|प्लेटफॉर्म)/.test(lower)) {
    return {
      answer: langPick(language, {
        'en-IN': `${stName} platforms (demo data): ${station.platforms}.`,
        'hi-IN': `${stName} प्लेटफॉर्म (डेमो डेटा): ${station.platforms}।`,
        'mr-IN': `${stName} प्लॅटफॉर्म (डेमो डेटा): ${station.platforms}.`
      }),
      station: station.name,
      usedFallback: true
    };
  }

  return {
    answer: langPick(language, {
      'en-IN': `${stName} (demo data): ${station.lifts}. Toilets: ${station.toilets}. Exits: ${station.exits.map((e) => e.gate).join(', ')}.`,
      'hi-IN': `${stName} (डेमो डेटा): ${station.lifts}। शौचालय: ${station.toilets}।`,
      'mr-IN': `${stName} (डेमो डेटा): ${station.lifts}. स्वच्छतागृह: ${station.toilets}.`
    }),
    station: station.name,
    usedFallback: true
  };
}

function fallbackAdviseFare({ query = '', from, to, daysPerWeek, tripsPerDay, isStudent, language = 'en-IN' }) {
  const stationsInQuery = extractStationsFromText(query);
  const resolvedFrom = from ? matchStation(from) : stationsInQuery[0];
  const resolvedTo = to ? matchStation(to) : stationsInQuery[1];

  const daysMatch = String(query).match(/([1-7])\s*(?:days|day|दिवस|दिन)/i);
  const resolvedDays = daysPerWeek || (daysMatch ? Number(daysMatch[1]) : 5);
  const resolvedStudent = typeof isStudent === 'boolean'
    ? isStudent
    : /(student|college|विद्यार्थी|छात्र)/i.test(query);

  if (!resolvedFrom || !resolvedTo) {
    return {
      error: false,
      advice: null,
      explanation: langPick(language, {
        'en-IN': 'Please mention both start and destination stations (for example, Civil Court to Maan, 5 days a week).',
        'hi-IN': 'कृपया शुरुआती और गंतव्य दोनों स्टेशन बताएं (जैसे सिविल कोर्ट से माण, हफ्ते में 5 दिन)।',
        'mr-IN': 'कृपया सुरुवात आणि गंतव्य दोन्ही स्टेशन सांगा (उदा. सिव्हिल कोर्ट ते माण, आठवड्यातून ५ दिवस).'
      }),
      usedFallback: true
    };
  }

  const advice = advisePasses({
    from: resolvedFrom,
    to: resolvedTo,
    daysPerWeek: resolvedDays,
    tripsPerDay: tripsPerDay || 2,
    isStudent: resolvedStudent
  });

  const c = advice.cheapest;
  const explanation = langPick(language, {
    'en-IN': `For ${advice.from} to ${advice.to} (${advice.daysPerWeek} days/week, demo prices), ${c.label} is cheapest at ₹${c.monthlyCost}/month—saving ₹${advice.savingsVsSingle} vs single tickets.`,
    'hi-IN': `${advice.from} से ${advice.to} (${advice.daysPerWeek} दिन/हफ्ता, डेमो दर) के लिए ${c.label} सबसे सस्ता है: ₹${c.monthlyCost}/माह। सिंगल टिकट से ₹${advice.savingsVsSingle} की बचत होगी।`,
    'mr-IN': `${advice.from} ते ${advice.to} (${advice.daysPerWeek} दिवस/आठवडा, डेमो दर) साठी ${c.label} सर्वात स्वस्त आहे: ₹${c.monthlyCost}/महिना. सिंगल तिकिटापेक्षा ₹${advice.savingsVsSingle} वाचतील.`
  });

  return {
    advice,
    explanation,
    usedFallback: true
  };
}

function fallbackClassifyIssue({ description = '', stationHint = '', hasPhoto = false }) {
  const combined = `${stationHint} ${description}`.trim();
  const matchedStations = extractStationsFromText(combined);
  const station = (stationHint ? matchStation(stationHint) : null) || matchedStations[0] || matchStation('Civil Court');
  const lower = combined.toLowerCase();

  let category = 'Dirty platform';
  let severity = 'medium';

  if (/(escalator|lift|elevator|सरकता जिना|एस्केलेटर|लिफ्ट)/.test(lower)) {
    category = 'Escalator or lift out of order';
    severity = 'high';
  } else if (/(crowd|rush|packed|queue|overcrowd|गर्दी|भीड़)/.test(lower)) {
    category = 'Overcrowding';
    severity = 'high';
  } else if (/(bench|seat|chair|बेंच|बाक)/.test(lower)) {
    category = 'Broken bench';
    severity = 'low';
  } else if (/(staff|guard|attendant|rude|behaviour|behavior|कर्मचारी)/.test(lower)) {
    category = 'Staff behaviour';
    severity = 'medium';
  } else if (/(dirty|trash|garbage|spill|wet|clean|toilet|कचरा|घाण|गंदगी)/.test(lower)) {
    category = 'Dirty platform';
    severity = 'medium';
  } else if (hasPhoto && !description.trim()) {
    category = 'Escalator or lift out of order';
    severity = 'high';
  }

  const rawSummary = description.trim()
    ? description.trim().slice(0, 120)
    : `${category} spotted in uploaded photo at ${station.name}`;

  return {
    station: station.name,
    category,
    severity,
    summary: rawSummary,
    usedFallback: true
  };
}

function fallbackWeeklyInsight({ analytics }) {
  const topStations = analytics.stationStats.slice(0, 3).map((s) => `${s.station} (${s.total})`).join(', ');
  const topCats = analytics.topCategories.slice(0, 3).map((c) => `${c.category} (${c.count})`).join(', ');
  const weakFeeders = analytics.weakSpots.weakestFeeders.map((s) => `${s.station} (${s.feederCoverage}/100)`).join(', ');
  const highOpen = analytics.totals.openHighSeverityCount;

  return {
    insight: [
      `1. High-complaint hubs: ${topStations}. Prioritize rapid technician dispatch for ${highOpen} open high-severity alerts.`,
      `2. Dominant categories: ${topCats}. Preventive lift/escalator checks before peak hours can cut 4-hour SLA breaches.`,
      `3. Peak crowding pressure: ${analytics.weakSpots.highestCrowding.map((s) => s.station).join(', ')} — open extra QR AFC lanes during 9–10:30 AM and 6–8 PM.`,
      `4. Weakest last-mile feeders: ${weakFeeders}. Coordinate PMPML shuttle frequency and shared auto bays outside these gates.`,
      `5. SLA performance: Average resolution is ${analytics.totals.avgResolutionHours}h vs ${analytics.totals.avgSlaTargetHours}h target (${analytics.totals.slaCompliancePct}% compliance).`
    ].join('\n'),
    usedFallback: true
  };
}

function fallbackGameFeedback({ stats, language = 'en-IN' }) {
  const { score = 0, accuracyAvg = 0, harshBrakes = 0, speedViolations = 0, stationsStopped = 0 } = stats || {};

  if (speedViolations > 1) {
    return {
      feedback: langPick(language, {
        'en-IN': `You stopped at ${stationsStopped} stations and scored ${score}! Watch the yellow speed signs between stations to avoid speed penalties.`,
        'hi-IN': `आपने ${stationsStopped} स्टेशनों पर ट्रेन रोकी और ${score} अंक पाए! बेहतर स्कोर के लिए स्पीड साइन पर ध्यान दें।`,
        'mr-IN': `तुम्ही ${stationsStopped} स्टेशनवर गाडी थांबवली आणि ${score} गुण मिळवले! अधिक गुणांसाठी वेग मर्यादेकडे लक्ष द्या.`
      }),
      usedFallback: true
    };
  }

  if (harshBrakes > 2) {
    return {
      feedback: langPick(language, {
        'en-IN': `Good run (${score} pts across ${stationsStopped} stations)! Try braking a little earlier for smoother passenger comfort.`,
        'hi-IN': `बढ़िया ड्राइविंग (${score} अंक)! यात्रियों के आराम के लिए थोड़ा पहले धीरे ब्रेक लगाना शुरू करें।`,
        'mr-IN': `छान चालवले (${score} गुण)! प्रवाशांच्या सोयीसाठी थोडे आधीच हळू ब्रेक लावायला सुरुवात करा.`
      }),
      usedFallback: true
    };
  }

  return {
    feedback: langPick(language, {
      'en-IN': `Smooth Pune Metro driving! You scored ${score} points with ${Math.round(accuracyAvg)}% platform alignment across ${stationsStopped} stations.`,
      'hi-IN': `शानदार ड्राइविंग! आपने ${stationsStopped} स्टेशनों पर ${Math.round(accuracyAvg)}% सटीक स्टॉप के साथ ${score} अंक हासिल किए।`,
      'mr-IN': `उत्कृष्ट मेट्रो ड्रायव्हिंग! तुम्ही ${stationsStopped} स्टेशनवर ${Math.round(accuracyAvg)}% अचूक थांब्यांसह ${score} गुण मिळवले.`
    }),
    usedFallback: true
  };
}

module.exports = {
  fallbackParseBooking,
  fallbackAsk,
  fallbackAdviseFare,
  fallbackClassifyIssue,
  fallbackWeeklyInsight,
  fallbackGameFeedback
};
