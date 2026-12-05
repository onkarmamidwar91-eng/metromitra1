window.MetroReport = (function () {
  const MAX_BYTES = 4 * 1024 * 1024;
  let imageBase64 = '';
  let imageMimeType = '';

  function clearPhoto() {
    imageBase64 = '';
    imageMimeType = '';
    const input = document.getElementById('reportPhotoInput');
    if (input) input.value = '';
    document.getElementById('reportPhotoPreviewWrap').classList.add('hidden');
  }

  function handlePhotoSelect(event) {
    const file = event.target.files?.[0];
    if (!file) {
      clearPhoto();
      return;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      alert('Please select a JPG, PNG, or WEBP image.');
      clearPhoto();
      return;
    }
    if (file.size > MAX_BYTES) {
      alert('Photo must be 4 MB or smaller.');
      clearPhoto();
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const parts = dataUrl.split(',');
      imageMimeType = file.type;
      imageBase64 = parts[1] || '';
      document.getElementById('reportPhotoPreview').src = dataUrl;
      document.getElementById('reportPhotoPreviewWrap').classList.remove('hidden');
    };
    reader.readAsDataURL(file);
  }

  async function classify() {
    const description = document.getElementById('reportDescInput').value.trim();
    const stationHint = document.getElementById('reportStationHint').value;
    if (!description && !imageBase64) {
      alert('Please describe the problem or upload a photo first.');
      return;
    }

    const btn = document.getElementById('classifyIssueBtn');
    btn.disabled = true;
    btn.textContent = 'Analyzing...';

    try {
      const res = await window.MetroApp.apiFetch('/api/classify-issue', {
        method: 'POST',
        body: JSON.stringify({
          description,
          stationHint,
          imageBase64,
          imageMimeType
        })
      });

      document.getElementById('confirmReportStation').value = res.station;
      document.getElementById('confirmReportCategory').value = res.category;
      document.getElementById('confirmReportSeverity').value = res.severity;
      document.getElementById('confirmReportSummary').value = res.summary;
      document.getElementById('reportReviewCard').classList.remove('hidden');
      document.getElementById('reportSubmittedCard').classList.add('hidden');
      document.getElementById('reportReviewCard').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Analyze & Review Issue';
    }
  }

  async function submitConfirmedReport() {
    const station = document.getElementById('confirmReportStation').value;
    const category = document.getElementById('confirmReportCategory').value;
    const severity = document.getElementById('confirmReportSeverity').value;
    const summary = document.getElementById('confirmReportSummary').value.trim();

    if (!summary) {
      alert('Summary cannot be empty.');
      return;
    }

    const btn = document.getElementById('submitReportBtn');
    btn.disabled = true;
    try {
      const res = await window.MetroApp.apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          station,
          category,
          severity,
          summary,
          imageBase64,
          imageMimeType,
          hasPhoto: Boolean(imageBase64)
        })
      });

      const r = res.report;
      const esc = window.MetroApp.escapeHtml;
      const submittedCard = document.getElementById('reportSubmittedCard');
      submittedCard.innerHTML = `
        <strong>Report Submitted!</strong>
        <p style="margin:6px 0;">Tracking ID: <strong>${esc(r.id)}</strong> • Status: <strong>${esc(r.status)}</strong></p>
        <p class="helper-note" style="margin:0;">${esc(r.station)} • ${esc(r.category)} • Severity: ${esc(r.severity)} (SLA target: ${r.slaHours}h)</p>
      `;
      submittedCard.classList.remove('hidden');
      document.getElementById('reportReviewCard').classList.add('hidden');
      document.getElementById('trackReportIdInput').value = r.id;
      document.getElementById('reportDescInput').value = '';
      clearPhoto();
      const lang = window.MetroApp.state.language;
      const msg = lang === 'mr-IN'
        ? `तुमची तक्रार ${r.station} साठी नोंदवली आहे. ट्रॅकिंग आयडी ${r.id}.`
        : lang === 'hi-IN'
          ? `आपकी शिकायत ${r.station} के लिए दर्ज हो गई है। ट्रैकिंग आईडी ${r.id} है।`
          : `Report submitted for ${r.station}. Tracking ID is ${r.id}.`;
      window.MetroSpeech.speak(msg, lang);
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function trackReport(id) {
    const cleanId = String(id || '').trim();
    if (!cleanId) return;
    const resultEl = document.getElementById('trackReportResult');
    const esc = window.MetroApp.escapeHtml;

    try {
      const res = await window.MetroApp.apiFetch(`/api/reports/${encodeURIComponent(cleanId)}`);
      const r = res.report;
      resultEl.innerHTML = `
        <div class="mini-ticket">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong>${esc(r.id)} — ${esc(r.station)}</strong>
            <span class="badge badge-${esc(r.severity)}">${esc(r.status)}</span>
          </div>
          <div style="margin-top:4px;">${esc(r.category)} (${esc(r.severity)}, SLA: ${r.slaHours}h)</div>
          <div class="helper-note" style="margin:4px 0 0;">${esc(r.summary)}</div>
          ${r.photoUrl ? `<img src="${esc(r.photoUrl)}" alt="Uploaded issue photo" style="max-width:100%; max-height:180px; margin-top:8px; border-radius:8px; border:1px solid #cbd5e1;">` : ''}
        </div>
      `;
      resultEl.classList.remove('hidden');
    } catch (err) {
      resultEl.innerHTML = `<div class="alert-box alert-warning">${esc(err.message)}</div>`;
      resultEl.classList.remove('hidden');
    }
  }

  function init() {
    document.getElementById('reportPhotoInput').addEventListener('change', handlePhotoSelect);
    document.getElementById('clearPhotoBtn').addEventListener('click', clearPhoto);
    document.getElementById('classifyIssueBtn').addEventListener('click', classify);
    document.getElementById('submitReportBtn').addEventListener('click', submitConfirmedReport);

    document.getElementById('reportMicBtn').addEventListener('click', () => {
      const btn = document.getElementById('reportMicBtn');
      window.MetroSpeech.startListening({
        lang: window.MetroApp.state.language,
        onStart: () => { btn.textContent = '🎤 Listening...'; },
        onResult: (transcript) => {
          document.getElementById('reportDescInput').value = transcript;
          window.MetroSpeech.showSpeechBanner({ transcript, text: 'Description captured. Tap Analyze & Review Issue.' });
        },
        onError: (msg) => window.MetroSpeech.showSpeechBanner({ text: msg }),
        onEnd: () => { btn.textContent = '🎤 Speak Problem'; }
      });
    });

    document.querySelectorAll('.report-chip').forEach((chip) => {
      chip.addEventListener('click', async () => {
        document.getElementById('reportDescInput').value = chip.dataset.text;
        await classify();
      });
    });

    document.getElementById('trackReportForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      await trackReport(document.getElementById('trackReportIdInput').value);
    });
  }

  return { init, classify, trackReport };
})();
