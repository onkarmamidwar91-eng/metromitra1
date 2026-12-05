window.MetroJourney = (function () {
  const WALKTHROUGH_STEPS = {
    'en-IN': [
      'Step 1: Walk to the station entrance and check the gate sign or lift if needed.',
      'Step 2: Book your demo QR ticket in Metro Mitra or at the ticket counter.',
      'Step 3: Place your bags on the security scanner and walk through the metal detector.',
      'Step 4: Tap your QR code face-down on the AFC entry gate scanner until the green arrow opens.',
      'Step 5: Follow platform signs for your destination direction and stand behind the yellow safety line.',
      'Step 6: At your destination, tap the same QR code at the exit gate to leave the station.'
    ],
    'hi-IN': [
      'चरण 1: स्टेशन प्रवेश द्वार पर जाएं, जरूरत हो तो लिफ्ट या रैंप का उपयोग करें।',
      'चरण 2: Metro Mitra या टिकट काउंटर से अपना डेमो QR टिकट लें।',
      'चरण 3: सुरक्षा जांच के लिए बैग स्कैनर पर रखें और गेट से गुजरें।',
      'चरण 4: प्रवेश गेट पर QR कोड को स्कैनर पर रखें, हरा तीर दिखने पर अंदर जाएं।',
      'चरण 5: अपने गंतव्य की दिशा वाले प्लेटफॉर्म पर जाएं और पीली लाइन के पीछे खड़े रहें।',
      'चरण 6: गंतव्य स्टेशन पर बाहर निकलने के लिए उसी QR कोड को निकास गेट पर स्कैन करें।'
    ],
    'mr-IN': [
      'पायरी १: स्टेशन प्रवेशद्वारावर या, गरज असल्यास लिफ्ट किंवा रॅम्प वापरा.',
      'पायरी २: Metro Mitra वर किंवा तिकीट खिडकीवर तुमचे डेमो QR तिकीट घ्या.',
      'पायरी ३: सुरक्षा तपासणीसाठी बॅग स्कॅनरवर ठेवा आणि तपासणी पूर्ण करा.',
      'पायरी ४: प्रवेश गेटवर QR कोड स्कॅनरवर धरा, हिरवा बाण दिसल्यावर आत जा.',
      'पायरी ५: तुमच्या दिशेचा प्लॅटफॉर्म तपासा आणि पिवळ्या सुरक्षितता रेषेमागे उभे राहा.',
      'पायरी ६: पोहोचल्यावर बाहेर पडण्यासाठी तोच QR कोड एक्झिट गेटवर स्कॅन करा.'
    ]
  };

  let currentStepIdx = 0;
  let leafletMap = null;
  let routeLineLayer = null;

  function renderMap(fromStationName = '', toStationName = '') {
    const mapEl = document.getElementById('metroMap');
    if (!mapEl) return;
    if (typeof window.L === 'undefined') {
      mapEl.innerHTML = '<div style="padding:16px;">Map tiles unavailable offline. Station coordinates are still active for GPS lookup.</div>';
      return;
    }

    const stations = window.MetroApp.state.stations || [];
    if (!leafletMap) {
      leafletMap = window.L.map(mapEl).setView([18.528, 73.845], 12);
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(leafletMap);

      stations.forEach((s) => {
        if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) return;
        const color = s.line.includes('Aqua') ? '#0284c7' : s.line.includes('Purple') ? '#7e22ce' : '#db2777';
        window.L.circleMarker([s.lat, s.lng], {
          radius: 7,
          color: '#0f172a',
          weight: 2,
          fillColor: color,
          fillOpacity: 0.9
        })
          .bindPopup(`<strong>${window.MetroApp.escapeHtml(s.name)}</strong><br>${window.MetroApp.escapeHtml(s.line)}`)
          .addTo(leafletMap);
      });

      const userCoords = window.MetroApp.state.userCoords;
      if (userCoords) {
        window.L.circleMarker([userCoords.lat, userCoords.lng], {
          radius: 8,
          color: '#ffffff',
          weight: 2,
          fillColor: '#16a34a',
          fillOpacity: 1
        }).bindPopup('Your GPS Location').addTo(leafletMap);
      }
    } else {
      leafletMap.invalidateSize();
    }

    if (fromStationName && toStationName) {
      const fromSt = stations.find((s) => s.name === fromStationName);
      const toSt = stations.find((s) => s.name === toStationName);
      if (fromSt && toSt) {
        if (routeLineLayer) leafletMap.removeLayer(routeLineLayer);
        routeLineLayer = window.L.polyline(
          [[fromSt.lat, fromSt.lng], [toSt.lat, toSt.lng]],
          { color: '#005bbb', weight: 5, dashArray: '8, 6' }
        ).addTo(leafletMap);
        leafletMap.fitBounds(routeLineLayer.getBounds(), { padding: [30, 30] });
      }
    }
  }

  function renderWalkthrough() {
    const lang = window.MetroApp.state.language;
    const steps = WALKTHROUGH_STEPS[lang] || WALKTHROUGH_STEPS['en-IN'];
    const listEl = document.getElementById('firstTimerSteps');
    const esc = window.MetroApp.escapeHtml;
    listEl.innerHTML = steps.map((txt, idx) => `
      <li class="${idx === currentStepIdx ? 'current-step' : ''}">${esc(txt)}</li>
    `).join('');
  }

  function speakCurrentStep() {
    const lang = window.MetroApp.state.language;
    const steps = WALKTHROUGH_STEPS[lang] || WALKTHROUGH_STEPS['en-IN'];
    renderWalkthrough();
    window.MetroSpeech.speak(steps[currentStepIdx], lang);
  }

  async function buildDoorPlan() {
    const from = document.getElementById('jpFromSelect').value;
    const to = document.getElementById('jpToSelect').value;
    const resultEl = document.getElementById('doorPlanResult');
    const esc = window.MetroApp.escapeHtml;

    if (from === to) {
      resultEl.innerHTML = '<div class="alert-box alert-warning">Please choose two different stations.</div>';
      resultEl.classList.remove('hidden');
      return;
    }

    try {
      const [fareRes, feederRes] = await Promise.all([
        window.MetroApp.apiFetch('/api/fares/calculate', {
          method: 'POST',
          body: JSON.stringify({ from, to, passengers: 1, ticketType: 'single' })
        }),
        window.MetroApp.apiFetch(`/api/data/feeders?station=${encodeURIComponent(to)}`)
      ]);

      const estMetroMin = Math.max(6, Math.round((fareRes.distanceKm || 6) * 2.1));
      const bestFeeder = feederRes.options?.[0];

      resultEl.innerHTML = `
        <div class="stack-list">
          <div class="mini-ticket">
            <strong>1. First Mile (Walk to ${esc(fareRes.from.name)})</strong>
            <div class="helper-note">Use ${esc(fareRes.from.exits?.[0]?.gate || 'Gate A')} (${esc(fareRes.from.exits?.[0]?.landmark || 'Main Road')}). Lifts: ${esc(fareRes.from.lifts)}</div>
          </div>
          <div class="mini-ticket">
            <strong>2. Metro Ride (${esc(fareRes.from.name)} → ${esc(fareRes.to.name)})</strong>
            <div class="helper-note">Approx. ${fareRes.distanceKm} km • ~${estMetroMin} min (demo estimate) • Single demo fare: ₹${fareRes.totalFare}</div>
          </div>
          <div class="mini-ticket">
            <strong>3. Last Mile from ${esc(fareRes.to.name)}</strong>
            <div class="helper-note">${bestFeeder
              ? `${esc(bestFeeder.mode)} (${esc(bestFeeder.route)}) — ₹${bestFeeder.fare_inr}, ${bestFeeder.walk_min} min walk + ${bestFeeder.wait_min} min wait`
              : 'Check Last Mile tab for local auto/bus options.'}</div>
          </div>
        </div>
      `;
      resultEl.classList.remove('hidden');
      renderMap(fareRes.from.name, fareRes.to.name);
    } catch (err) {
      alert(err.message);
    }
  }

  async function askFacility(query) {
    const clean = String(query || '').trim();
    if (!clean) return;
    const lang = window.MetroApp.state.language;
    const box = document.getElementById('helpAnswerBox');
    try {
      const res = await window.MetroApp.apiFetch('/api/ask', {
        method: 'POST',
        body: JSON.stringify({ query: clean, language: lang })
      });
      box.textContent = res.answer;
      box.classList.remove('hidden');
      window.MetroSpeech.speak(res.answer, lang, { transcript: clean });
    } catch (err) {
      box.textContent = err.message;
      box.classList.remove('hidden');
    }
  }

  async function runMultimodalPlan(gpsOrigin = null) {
    const fromVal = document.getElementById('mmFromInput').value.trim();
    const toVal = document.getElementById('mmToInput').value.trim();
    const timeVal = document.getElementById('mmTimeInput').value.trim();
    const resultEl = document.getElementById('multimodalResult');
    const esc = window.MetroApp.escapeHtml;

    if ((!fromVal && !gpsOrigin) || !toVal) {
      resultEl.innerHTML = '<div class="alert-box alert-warning">Please enter both From and To locations.</div>';
      resultEl.classList.remove('hidden');
      return;
    }

    const btn = document.getElementById('planMultimodalBtn');
    btn.disabled = true;
    btn.textContent = 'Calculating All Modes...';

    try {
      const payload = {
        from: gpsOrigin ? '' : fromVal,
        to: toVal,
        departureTime: timeVal,
        ...(gpsOrigin ? { fromLat: gpsOrigin.lat, fromLng: gpsOrigin.lng } : {})
      };

      const data = await window.MetroApp.apiFetch('/api/plan-multimodal', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      const plansHtml = (data.recommendedPlans || []).map((p) => `
        <div class="mini-ticket" style="border-color:#047857; background:#ecfdf5;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
            <span class="badge badge-low">${esc(p.tag)}</span>
            <strong>₹${p.fareInr} • ~${p.totalMin} min</strong>
          </div>
          <div style="margin-top:4px;"><strong>${esc(p.title)}</strong></div>
          <div class="helper-note" style="margin:3px 0 0;">${esc(p.summary)}</div>
        </div>
      `).join('');

      const modesHtml = (data.modes || []).map((m) => {
        const gtfsList = Array.isArray(m.gtfsTrips) && m.gtfsTrips.length
          ? `<div class="helper-note" style="margin-top:4px;">Next scheduled GTFS buses: ${m.gtfsTrips.map((t) => `<strong>${esc(t.routeShortName)}</strong> @ ${esc(t.departureTime)}→${esc(t.arrivalTime)}`).join(' | ')}</div>`
          : '';
        return `
          <div class="mini-ticket" style="opacity:${m.available ? '1' : '0.72'}; border-left:4px solid ${m.available ? '#005bbb' : '#94a3b8'};">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
              <strong>${esc(m.mode)} <span class="badge ${m.available ? 'badge-live' : 'badge-high'}">${m.available ? 'AVAILABLE' : 'UNAVAILABLE'}</span></strong>
              <strong>₹${m.fareInr} • ${m.totalMin} min</strong>
            </div>
            <div class="helper-note" style="margin:4px 0 0;">${esc(m.availabilityNote)}</div>
            <div class="helper-note" style="margin:2px 0 0;">${esc(m.fareNote)} • Ride: ${m.rideMin} min, Wait: ${m.waitMin} min</div>
            ${gtfsList}
          </div>
        `;
      }).join('');

      resultEl.innerHTML = `
        <p class="helper-note">
          <strong>${esc(data.origin.label)} → ${esc(data.destination.label)}</strong> • Time: <strong>${esc(data.departureTime)}</strong> • Road distance: <strong>${data.roadDistanceKm} km</strong> (${esc(data.distanceSource)})
        </p>
        <h4>Recommended Journey Options</h4>
        <div class="stack-list" style="margin-bottom:12px;">${plansHtml || '<p class="helper-note">No plans available.</p>'}</div>
        <h4>All 4 Modes Comparison</h4>
        <div class="stack-list">${modesHtml}</div>
      `;
      resultEl.classList.remove('hidden');

      if (data.recommendedPlans?.[0]) {
        const best = data.recommendedPlans[0];
        const lang = window.MetroApp.state.language;
        const spokenPlan = lang === 'mr-IN'
          ? `सर्वोत्तम पर्याय: ${best.title}, भाडे ₹${best.fareInr}, अंदाजे ${best.totalMin} मिनिटे.`
          : lang === 'hi-IN'
            ? `सबसे अच्छा विकल्प: ${best.title}, किराया ₹${best.fareInr}, लगभग ${best.totalMin} मिनट।`
            : `${best.tag}: ${best.title}, fare ₹${best.fareInr}, about ${best.totalMin} minutes.`;
        window.MetroSpeech.speak(spokenPlan, lang);
      }
      renderMap(data.origin.label, data.destination.label);
    } catch (err) {
      resultEl.innerHTML = `<div class="alert-box alert-warning">${esc(err.message)}</div>`;
      resultEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Compare Metro, Bus, Auto & Cab';
    }
  }

  function init() {
    renderWalkthrough();

    // Default departure time to current HH:MM
    const mmTime = document.getElementById('mmTimeInput');
    if (mmTime && !mmTime.value) {
      const now = new Date();
      mmTime.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    }

    document.getElementById('planMultimodalBtn').addEventListener('click', () => runMultimodalPlan());
    document.getElementById('mmUseGpsBtn').addEventListener('click', () => {
      if (!navigator.geolocation) {
        alert('Geolocation is unavailable in this browser.');
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          document.getElementById('mmFromInput').value = 'Your GPS Location';
          runMultimodalPlan({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        },
        (err) => alert(`Location error: ${err.message}`),
        { enableHighAccuracy: true, timeout: 6000 }
      );
    });

    document.getElementById('buildDoorPlanBtn').addEventListener('click', buildDoorPlan);

    document.getElementById('helpMicBtn').addEventListener('click', () => {
      const btn = document.getElementById('helpMicBtn');
      window.MetroSpeech.startListening({
        lang: window.MetroApp.state.language,
        onStart: () => { btn.textContent = '🎤 Listening...'; },
        onResult: async (transcript) => {
          document.getElementById('helpAskInput').value = transcript;
          await askFacility(transcript);
        },
        onError: (msg) => window.MetroSpeech.showSpeechBanner({ text: msg }),
        onEnd: () => { btn.textContent = '🎤 Ask About Station'; }
      });
    });

    document.getElementById('helpAskForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      await askFacility(document.getElementById('helpAskInput').value);
    });

    document.querySelectorAll('.help-chip').forEach((chip) => {
      chip.addEventListener('click', async () => {
        document.getElementById('helpAskInput').value = chip.dataset.text;
        await askFacility(chip.dataset.text);
      });
    });

    document.getElementById('firstTimerPlayBtn').addEventListener('click', () => {
      currentStepIdx = 0;
      speakCurrentStep();
    });

    document.getElementById('firstTimerNextBtn').addEventListener('click', () => {
      const lang = window.MetroApp.state.language;
      const steps = WALKTHROUGH_STEPS[lang] || WALKTHROUGH_STEPS['en-IN'];
      currentStepIdx = (currentStepIdx + 1) % steps.length;
      speakCurrentStep();
    });
  }

  return { init, askFacility, renderWalkthrough, renderMap };
})();
