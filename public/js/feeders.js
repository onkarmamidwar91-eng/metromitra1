window.MetroFeeders = (function () {
  function renderFeeders(data) {
    const listEl = document.getElementById('feederOptionsList');
    const esc = window.MetroApp.escapeHtml;
    if (!data || !data.options || !data.options.length) {
      listEl.innerHTML = '<div class="card"><p>No mock feeder options found for this station.</p></div>';
      return;
    }

    const pmpmlHtml = Array.isArray(data.pmpmlStops) && data.pmpmlStops.length
      ? `
        <div class="card" style="border-left: 4px solid #0284c7;">
          <h3>Real PMPML Bus Stops &amp; Routes <span class="badge badge-live">PMPML GTFS</span></h3>
          <div class="stack-list">
            ${data.pmpmlStops.map((s) => `
              <div class="feeder-item">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <strong>${esc(s.stopName)}</strong>
                  <span>${s.distanceKm} km (~${s.walkMin} min walk)</span>
                </div>
                <div class="helper-note" style="margin:4px 0 0;">
                  Routes: ${s.routes && s.routes.length
                    ? s.routes.map((r) => `<strong>${esc(r.shortName)}</strong> (${esc(r.longName)})`).join(' • ')
                    : 'Local PMPML stop'}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `
      : '';

    const livePlacesHtml = Array.isArray(data.liveNearbyPlaces) && data.liveNearbyPlaces.length
      ? `
        <div class="card" style="border-left: 4px solid #16a34a;">
          <h3>Live Nearby Transit Stops <span class="badge badge-live">Google Places</span></h3>
          <div class="stack-list">
            ${data.liveNearbyPlaces.map((p) => `
              <div class="feeder-item">
                <strong>${esc(p.name)}</strong>
                <div class="helper-note" style="margin:3px 0 0;">${esc(p.address)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `
      : '';

    listEl.innerHTML = `
      ${pmpmlHtml}
      ${livePlacesHtml}
      <div class="card">
        <h3>Feeders near ${esc(data.station.name)} <span class="badge badge-demo">Sample fares</span></h3>
        <p class="helper-note">Feeder coverage score (mock): <strong>${data.coverageScore}/100</strong></p>
        <div class="stack-list">
          ${data.options.map((opt) => `
            <div class="feeder-item">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <strong>${esc(opt.mode)}</strong>
                <strong>₹${opt.fare_inr}</strong>
              </div>
              <div style="font-size:0.92rem; margin-top:4px;">${esc(opt.route)}</div>
              <div class="helper-note" style="margin:4px 0 0;">
                To: ${esc(opt.destination)} • Walk: ${opt.walk_min} min • Est. wait: ${opt.wait_min} min
              </div>
              ${opt.notes ? `<div class="helper-note" style="margin:2px 0 0;">Note: ${esc(opt.notes)}</div>` : ''}
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  async function loadStation(stationName) {
    const select = document.getElementById('feederStationSelect');
    if (stationName && select) select.value = stationName;
    const target = stationName || select.value;
    if (!target) return;

    try {
      const data = await window.MetroApp.apiFetch(`/api/data/feeders?station=${encodeURIComponent(target)}`);
      renderFeeders(data);
    } catch (err) {
      alert(err.message);
    }
  }

  async function ask(query) {
    const clean = String(query || '').trim();
    if (!clean) return;
    const lang = window.MetroApp.state.language;
    const answerBox = document.getElementById('feederAnswerBox');

    try {
      const res = await window.MetroApp.apiFetch('/api/ask', {
        method: 'POST',
        body: JSON.stringify({ query: clean, language: lang })
      });

      const esc = window.MetroApp.escapeHtml;
      answerBox.innerHTML = `<div class="alert-box">${esc(res.answer)}</div>`;
      answerBox.classList.remove('hidden');
      window.MetroSpeech.speak(res.answer, lang, { transcript: clean });

      if (res.station) {
        await loadStation(res.station);
      }
    } catch (err) {
      alert(err.message);
    }
  }

  function init() {
    document.getElementById('loadFeedersBtn').addEventListener('click', () => loadStation());

    document.getElementById('feederMicBtn').addEventListener('click', () => {
      const btn = document.getElementById('feederMicBtn');
      window.MetroSpeech.startListening({
        lang: window.MetroApp.state.language,
        onStart: () => { btn.textContent = '🎤 Listening...'; },
        onResult: async (transcript) => {
          document.getElementById('feederAskInput').value = transcript;
          await ask(transcript);
        },
        onError: (msg) => window.MetroSpeech.showSpeechBanner({ text: msg }),
        onEnd: () => { btn.textContent = '🎤 Ask Last-Mile'; }
      });
    });

    document.getElementById('feederAskForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      await ask(document.getElementById('feederAskInput').value);
    });

    document.querySelectorAll('.feeder-chip').forEach((chip) => {
      chip.addEventListener('click', async () => {
        document.getElementById('feederAskInput').value = chip.dataset.text;
        await ask(chip.dataset.text);
      });
    });
  }

  return { init, loadStation, ask };
})();
