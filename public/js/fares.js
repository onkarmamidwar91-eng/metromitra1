window.MetroFares = (function () {
  function renderFareResult(data) {
    const card = document.getElementById('fareResultCard');
    const esc = window.MetroApp.escapeHtml;

    if (!data.advice) {
      card.innerHTML = `<p>${esc(data.explanation || 'Could not calculate fare.')}</p>`;
      card.classList.remove('hidden');
      return;
    }

    const adv = data.advice;
    const rowsHtml = adv.options.map((opt) => {
      const isBest = opt.id === adv.cheapest.id;
      return `
        <div class="mini-ticket" style="${isBest ? 'border-color:#047857; background:#ecfdf5;' : ''}">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong>${esc(opt.label)} ${isBest ? '<span class="badge badge-low">CHEAPEST</span>' : ''}</strong>
            <strong>₹${opt.monthlyCost}/mo</strong>
          </div>
          <div class="helper-note" style="margin:4px 0 0;">${esc(opt.details)}</div>
        </div>
      `;
    }).join('');

    card.innerHTML = `
      <h3>Pass Comparison <span class="badge badge-demo">Demo data</span></h3>
      <div class="alert-box" style="margin-bottom:10px;">${esc(data.explanation)}</div>
      <p class="helper-note">Route: <strong>${esc(adv.from)} → ${esc(adv.to)}</strong> • Single base fare: ₹${adv.baseSingleFare} • ${adv.daysPerWeek} days/week (${adv.monthlyTrips} trips/month)</p>
      <div class="stack-list">${rowsHtml}</div>
      <p class="helper-note" style="margin-top:8px;">${esc(adv.todoNotice)}</p>
    `;
    card.classList.remove('hidden');
  }

  async function advise(queryOrOptions) {
    const lang = window.MetroApp.state.language;
    const payload = typeof queryOrOptions === 'string'
      ? { query: queryOrOptions, language: lang }
      : { ...queryOrOptions, language: lang };

    try {
      const res = await window.MetroApp.apiFetch('/api/advise-fare', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      renderFareResult(res);
      if (res.explanation) {
        window.MetroSpeech.speak(res.explanation, lang, {
          transcript: typeof queryOrOptions === 'string' ? queryOrOptions : ''
        });
      }
    } catch (err) {
      alert(err.message);
    }
  }

  function init() {
    document.getElementById('fareMicBtn').addEventListener('click', () => {
      const btn = document.getElementById('fareMicBtn');
      window.MetroSpeech.startListening({
        lang: window.MetroApp.state.language,
        onStart: () => { btn.textContent = '🎤 Listening...'; },
        onResult: async (transcript) => {
          document.getElementById('fareQueryInput').value = transcript;
          await advise(transcript);
        },
        onError: (msg) => window.MetroSpeech.showSpeechBanner({ text: msg }),
        onEnd: () => { btn.textContent = '🎤 Speak Commute'; }
      });
    });

    document.getElementById('fareAdvisorForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      await advise(document.getElementById('fareQueryInput').value);
    });

    document.querySelectorAll('.fare-chip').forEach((chip) => {
      chip.addEventListener('click', async () => {
        document.getElementById('fareQueryInput').value = chip.dataset.text;
        await advise(chip.dataset.text);
      });
    });

    document.getElementById('calcCompareBtn').addEventListener('click', async () => {
      await advise({
        from: document.getElementById('calcFromSelect').value,
        to: document.getElementById('calcToSelect').value,
        daysPerWeek: Number(document.getElementById('calcDaysInput').value || 5),
        tripsPerDay: 2,
        isStudent: document.getElementById('calcStudentCheck').checked
      });
    });
  }

  return { init, advise };
})();
