window.MetroApp = (function () {
  const state = {
    language: 'en-IN',
    demoMode: true,
    stations: [],
    gameStations: [],
    textSizeIndex: 0
  };

  const TEXT_SIZE_CLASSES = ['text-size-md', 'text-size-lg', 'text-size-xl'];

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function apiFetch(url, options = {}) {
    const res = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function navigate(viewName) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('.bottom-nav .nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === viewName);
    });

    if (viewName === 'game' && window.MetroGame) {
      window.MetroGame.loadLeaderboard();
    }
    if (viewName === 'journey' && window.MetroJourney && typeof window.MetroJourney.renderMap === 'function') {
      setTimeout(() => window.MetroJourney.renderMap(), 60);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setLanguage(lang) {
    state.language = lang;
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      const isActive = btn.dataset.lang === lang;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    });
    if (window.MetroI18n) {
      window.MetroI18n.applyLanguage(lang);
    }
    if (window.MetroJourney && typeof window.MetroJourney.renderWalkthrough === 'function') {
      window.MetroJourney.renderWalkthrough();
    }
  }

  function updateDemoModeUI() {
    const chipContainers = [
      'homeDemoChips',
      'bookDemoChips',
      'fareDemoChips',
      'feederDemoChips',
      'helpDemoChips',
      'reportDemoChips'
    ];
    chipContainers.forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('hidden', !state.demoMode);
    });
  }

  function populateStationSelects() {
    document.querySelectorAll('.station-select').forEach((select) => {
      const currentVal = select.value;
      select.innerHTML = '';
      if (select.id === 'reportStationHint') {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'Auto-detect from description / photo';
        select.appendChild(opt);
      }
      state.stations.forEach((s) => {
        const opt = document.createElement('option');
        opt.value = s.name;
        opt.textContent = `${s.name} (${s.name_mr})`;
        select.appendChild(opt);
      });
      if (currentVal) {
        select.value = currentVal;
      } else if (select.id === 'calcFromSelect' || select.id === 'jpFromSelect' || select.id === 'feederStationSelect' || select.id === 'shareFromSelect') {
        select.value = 'Civil Court';
      } else if (select.id === 'calcToSelect' || select.id === 'jpToSelect' || select.id === 'shareToSelect') {
        select.value = 'Maan';
      }
    });

    const datalist = document.getElementById('punePlaceSuggestions');
    if (datalist) {
      datalist.innerHTML = state.stations
        .map((s) => `<option value="${escapeHtml(s.name)}">${escapeHtml(s.line)}</option>`)
        .join('');
    }
  }

  function refreshMetroMasterBadge() {
    const badge = document.getElementById('metroMasterBadge');
    if (!badge) return;
    const earned = localStorage.getItem('metro_mitra_master') === '1';
    badge.classList.toggle('hidden', !earned);
  }

  async function routeHomeInput(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return;
    const lower = text.toLowerCase();

    if (/(rickshaw|riksha|cab|taxi|compare|all mode|bus.*metro|metro.*bus)/.test(lower)) {
      navigate('journey');
      document.getElementById('planMultimodalBtn')?.click();
      return;
    }

    if (/(pass|days a week|days\/week|monthly|daily pass|student|हफ्ते|आठवडा)/.test(lower)) {
      navigate('fares');
      await window.MetroFares.advise(text);
      return;
    }

    if (/(bus stand|feeder|auto|e-bike|ebike|last mile|get from|कसे जाऊ|कैसे जाएं)/.test(lower)) {
      navigate('feeders');
      await window.MetroFeeders.ask(text);
      return;
    }

    if (/(lift|toilet|washroom|restroom|exit|gate|platform|escalator|where is|लिफ्ट|टॉयलेट|शौचालय)/.test(lower)) {
      navigate('journey');
      await window.MetroJourney.askFacility(text);
      return;
    }

    if (/(broken|dirty|out of order|overcrowd|complaint|issue|report)/.test(lower)) {
      navigate('report');
      document.getElementById('reportDescInput').value = text;
      await window.MetroReport.classify();
      return;
    }

    // Default to Voice Ticket Booking
    navigate('book');
    await window.MetroBooking.processTranscript(text);
  }

  async function init() {
    // Load stations once
    try {
      const data = await apiFetch('/api/data/stations');
      state.stations = data.stations || [];
      state.gameStations = data.gameStations || [];
      populateStationSelects();
    } catch (err) {
      console.error('Failed to load stations:', err);
    }

    // Navigation bindings
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => navigate(btn.dataset.nav));
    });

    // Language picker
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.addEventListener('click', () => setLanguage(btn.dataset.lang));
    });

    // Text size accessibility toggle
    const textSizeBtn = document.getElementById('textSizeBtn');
    textSizeBtn.addEventListener('click', () => {
      document.body.classList.remove(...TEXT_SIZE_CLASSES);
      state.textSizeIndex = (state.textSizeIndex + 1) % TEXT_SIZE_CLASSES.length;
      document.body.classList.add(TEXT_SIZE_CLASSES[state.textSizeIndex]);
      textSizeBtn.textContent = ['A+', 'A++', 'A'][state.textSizeIndex];
    });

    // Demo mode toggle
    const demoToggle = document.getElementById('demoModeToggle');
    demoToggle.addEventListener('change', () => {
      state.demoMode = demoToggle.checked;
      updateDemoModeUI();
    });
    updateDemoModeUI();

    // Global Replay & Stop speech controls
    document.getElementById('replaySpeechBtn').addEventListener('click', () => window.MetroSpeech.replay());
    document.getElementById('stopSpeechBtn').addEventListener('click', () => window.MetroSpeech.stopSpeaking());

    // Home mic & typed fallback
    const micBtn = document.getElementById('homeMicBtn');
    const micLabel = document.getElementById('micBtnLabel');
    const micSupportNote = document.getElementById('micSupportNote');
    if (!window.MetroSpeech.isRecognitionSupported()) {
      micSupportNote.textContent = 'Browser mic unavailable here — typed input and Demo chips always work!';
    }

    micBtn.addEventListener('click', () => {
      window.MetroSpeech.startListening({
        lang: state.language,
        onStart: () => {
          micBtn.classList.add('listening');
          micLabel.textContent = window.MetroI18n ? window.MetroI18n.t('listening', state.language) : 'Listening...';
        },
        onResult: async (transcript) => {
          document.getElementById('homeTextInput').value = transcript;
          await routeHomeInput(transcript);
        },
        onError: (msg) => {
          micSupportNote.textContent = msg;
          window.MetroSpeech.showSpeechBanner({ text: msg });
        },
        onEnd: () => {
          micBtn.classList.remove('listening');
          micLabel.textContent = window.MetroI18n ? window.MetroI18n.t('tapToSpeak', state.language) : 'Tap to Speak';
        }
      });
    });

    document.getElementById('homeTextForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = document.getElementById('homeTextInput').value;
      await routeHomeInput(val);
    });

    // Home demo chips
    document.querySelectorAll('#homeDemoChips .chip').forEach((chip) => {
      chip.addEventListener('click', async () => {
        if (chip.dataset.lang) setLanguage(chip.dataset.lang);
        const text = chip.dataset.text;
        document.getElementById('homeTextInput').value = text;
        window.MetroSpeech.showSpeechBanner({ transcript: text, text: 'Processing demo request...' });
        await routeHomeInput(text);
      });
    });

    // Initialize feature modules
    window.MetroBooking.init();
    window.MetroFares.init();
    window.MetroFeeders.init();
    window.MetroJourney.init();
    window.MetroReport.init();
    window.MetroSafety.init();
    window.MetroGame.init();

    // Real GPS Nearest Station Finder on Home screen
    const nearestBtn = document.getElementById('findNearestBtn');
    const nearestBox = document.getElementById('nearestStationResult');
    if (nearestBtn) {
      nearestBtn.addEventListener('click', () => {
        if (!navigator.geolocation) {
          nearestBox.innerHTML = '<div class="alert-box alert-warning">Geolocation is not supported by this browser.</div>';
          nearestBox.classList.remove('hidden');
          return;
        }
        nearestBtn.disabled = true;
        nearestBtn.textContent = 'Locating...';
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            try {
              const { latitude, longitude } = pos.coords;
              state.userCoords = { lat: latitude, lng: longitude };
              const res = await apiFetch(`/api/stations/nearest?lat=${latitude}&lng=${longitude}`);
              const top = res.nearest?.[0];
              if (!top) throw new Error('No station coordinates found.');

              nearestBox.innerHTML = res.nearest.map((item, idx) => `
                <div class="mini-ticket" style="${idx === 0 ? 'border-color:#0284c7; background:#f0f9ff;' : ''}">
                  <div style="display:flex; justify-content:space-between; align-items:center;">
                    <strong>${idx === 0 ? '📍 Nearest: ' : ''}${escapeHtml(item.station.name)}</strong>
                    <strong>${item.distanceKm} km (~${item.walkMinutes} min walk)</strong>
                  </div>
                  <div class="helper-note" style="margin:4px 0;">${escapeHtml(item.station.line)}</div>
                  <button type="button" class="btn btn-sm btn-outline use-nearest-btn" data-name="${escapeHtml(item.station.name)}">Book from here</button>
                </div>
              `).join('');
              nearestBox.classList.remove('hidden');

              nearestBox.querySelectorAll('.use-nearest-btn').forEach((b) => {
                b.addEventListener('click', () => {
                  navigate('book');
                  document.getElementById('bookTextInput').value = `From ${b.dataset.name} to `;
                  document.getElementById('bookTextInput').focus();
                });
              });
            } catch (err) {
              nearestBox.innerHTML = `<div class="alert-box alert-warning">${escapeHtml(err.message)}</div>`;
              nearestBox.classList.remove('hidden');
            } finally {
              nearestBtn.disabled = false;
              nearestBtn.textContent = '📍 Find Nearest (GPS)';
            }
          },
          (err) => {
            nearestBox.innerHTML = `<div class="alert-box alert-warning">Location permission denied or unavailable (${escapeHtml(err.message)}).</div>`;
            nearestBox.classList.remove('hidden');
            nearestBtn.disabled = false;
            nearestBtn.textContent = '📍 Find Nearest (GPS)';
          },
          { enableHighAccuracy: true, timeout: 8000 }
        );
      });
    }

    // Check if opened via live journey tracking link (/?track=TOKEN)
    const params = new URLSearchParams(window.location.search);
    const trackToken = params.get('track');
    if (trackToken && window.MetroSafety && typeof window.MetroSafety.openLiveTracker === 'function') {
      navigate('track');
      window.MetroSafety.openLiveTracker(trackToken);
    }

    refreshMetroMasterBadge();
  }

  document.addEventListener('DOMContentLoaded', init);

  return {
    state,
    escapeHtml,
    apiFetch,
    navigate,
    setLanguage,
    refreshMetroMasterBadge
  };
})();
