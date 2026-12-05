window.MetroSafety = (function () {
  let activeShareToken = null;
  let gpsWatchId = null;
  let trackerPollTimer = null;

  function getCoordsQuick() {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 4000 }
      );
    });
  }

  async function triggerSosAlert() {
    const btn = document.getElementById('sosAlertBtn');
    const box = document.getElementById('sosConfirmationBox');
    btn.disabled = true;
    btn.textContent = 'Sending SOS Alert...';

    try {
      const coords = await getCoordsQuick();
      const fromSt = document.getElementById('shareFromSelect')?.value || '';
      const res = await window.MetroApp.apiFetch('/api/sos', {
        method: 'POST',
        body: JSON.stringify({
          station: fromSt,
          lat: coords?.lat ?? null,
          lng: coords?.lng ?? null,
          note: 'Rider triggered SOS alert from Metro Mitra'
        })
      });

      const a = res.alert;
      const esc = window.MetroApp.escapeHtml;
      const time = new Date(a.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      box.innerHTML = `
        <strong>SOS Alert Logged (${esc(a.id)}) at ${time}</strong>
        <p style="margin:6px 0 0;">Saved to Operator Dashboard (/admin) with ${a.lat ? `GPS (${a.lat.toFixed(4)}, ${a.lng.toFixed(4)})` : 'no GPS coordinates'}. In a real emergency, also call 112 immediately.</p>
      `;
      box.classList.remove('hidden');

      const lang = window.MetroApp.state.language;
      const msg = lang === 'mr-IN'
        ? 'एसओएस अलर्ट ऑपरेटर डॅशबोर्डवर नोंदवला आहे. प्रत्यक्ष आपत्कालीन स्थितीत ११२ वर कॉल करा.'
        : lang === 'hi-IN'
          ? 'एसओएस अलर्ट ऑपरेटर डैशबोर्ड पर दर्ज हो गया है। असली आपातकाल में 112 डायल करें।'
          : 'SOS alert saved to the operator dashboard. In a real emergency, also call 112 immediately.';
      window.MetroSpeech.speak(msg, lang);
    } catch (err) {
      box.textContent = err.message;
      box.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = '🆘 SEND PROTOTYPE SOS TO STATION CONTROL';
    }
  }

  async function startLiveShare() {
    const fromStation = document.getElementById('shareFromSelect')?.value || 'Civil Court';
    const toStation = document.getElementById('shareToSelect')?.value || 'Maan';
    const coords = await getCoordsQuick();

    try {
      const res = await window.MetroApp.apiFetch('/api/journeys', {
        method: 'POST',
        body: JSON.stringify({
          fromStation,
          toStation,
          lat: coords?.lat ?? null,
          lng: coords?.lng ?? null,
          riderNote: `Metro trip ${fromStation} to ${toStation}`
        })
      });

      activeShareToken = res.journey.token;
      const url = `${window.location.origin}/?track=${encodeURIComponent(activeShareToken)}`;
      document.getElementById('shareLinkInput').value = url;
      const waBtn = document.getElementById('whatsappShareBtn');
      if (waBtn) {
        waBtn.href = `https://wa.me/?text=${encodeURIComponent(`Track my live Pune Metro journey (${fromStation} to ${toStation}) on Metro Mitra: ${url}`)}`;
      }
      document.getElementById('shareLinkWrap').classList.remove('hidden');

      const statusEl = document.getElementById('liveGpsShareStatus');
      if (navigator.geolocation) {
        statusEl.textContent = 'Live GPS tracking active — updating shared link automatically.';
        if (gpsWatchId !== null) navigator.geolocation.clearWatch(gpsWatchId);
        gpsWatchId = navigator.geolocation.watchPosition(
          async (pos) => {
            if (!activeShareToken) return;
            try {
              await window.MetroApp.apiFetch(`/api/journeys/${encodeURIComponent(activeShareToken)}`, {
                method: 'PATCH',
                body: JSON.stringify({
                  lat: pos.coords.latitude,
                  lng: pos.coords.longitude
                })
              });
              statusEl.textContent = `Live GPS updated (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`;
            } catch (_) {}
          },
          () => {
            statusEl.textContent = 'Trip link active (GPS unavailable — static route shared).';
          },
          { enableHighAccuracy: true, maximumAge: 10000 }
        );
      } else {
        statusEl.textContent = 'Trip link active in database.';
      }
    } catch (err) {
      alert(err.message);
    }
  }

  async function endLiveShare() {
    if (gpsWatchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(gpsWatchId);
      gpsWatchId = null;
    }
    if (activeShareToken) {
      try {
        await window.MetroApp.apiFetch(`/api/journeys/${encodeURIComponent(activeShareToken)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'Arrived' })
        });
      } catch (_) {}
      activeShareToken = null;
    }
    document.getElementById('liveGpsShareStatus').textContent = 'Trip marked as Arrived / Ended.';
  }

  async function openLiveTracker(token) {
    const card = document.getElementById('liveTrackerCard');
    const esc = window.MetroApp.escapeHtml;

    const refresh = async () => {
      try {
        const res = await window.MetroApp.apiFetch(`/api/journeys/${encodeURIComponent(token)}`);
        const j = res.journey;
        const updated = new Date(j.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const mapsUrl = Number.isFinite(j.lat) && Number.isFinite(j.lng)
          ? `https://www.openstreetmap.org/?mlat=${j.lat}&mlon=${j.lng}#map=15/${j.lat}/${j.lng}`
          : '';

        card.innerHTML = `
          <h3>Shared Metro Journey (${esc(j.token)})</h3>
          <div class="summary-grid">
            <div class="summary-box"><span>Route</span><strong>${esc(j.fromStation)} → ${esc(j.toStation)}</strong></div>
            <div class="summary-box"><span>Status</span><strong>${esc(j.status)}</strong></div>
            <div class="summary-box"><span>Last GPS</span><strong>${Number.isFinite(j.lat) ? `${j.lat.toFixed(4)}, ${j.lng.toFixed(4)}` : 'Waiting for GPS'}</strong></div>
            <div class="summary-box"><span>Last Updated</span><strong>${updated}</strong></div>
          </div>
          ${mapsUrl ? `<a href="${esc(mapsUrl)}" target="_blank" rel="noopener" class="btn btn-primary btn-block" style="margin-top:8px;">Open Location on OpenStreetMap</a>` : ''}
          <p class="helper-note" style="margin-top:8px;">Auto-refreshing every 5 seconds from server SQLite database.</p>
        `;
      } catch (err) {
        card.innerHTML = `<div class="alert-box alert-warning">${esc(err.message)}</div>`;
      }
    };

    await refresh();
    if (trackerPollTimer) clearInterval(trackerPollTimer);
    trackerPollTimer = setInterval(refresh, 5000);
  }

  function init() {
    document.getElementById('sosAlertBtn').addEventListener('click', triggerSosAlert);
    document.getElementById('generateShareLinkBtn').addEventListener('click', startLiveShare);
    document.getElementById('endJourneyShareBtn').addEventListener('click', endLiveShare);

    document.getElementById('copyShareLinkBtn').addEventListener('click', async () => {
      const input = document.getElementById('shareLinkInput');
      try {
        await navigator.clipboard.writeText(input.value);
        document.getElementById('copyShareLinkBtn').textContent = 'Copied Link!';
        setTimeout(() => {
          document.getElementById('copyShareLinkBtn').textContent = 'Copy Link';
        }, 2000);
      } catch (_) {
        input.select();
      }
    });

    document.getElementById('nativeShareBtn').addEventListener('click', async () => {
      const url = document.getElementById('shareLinkInput').value;
      const fromSt = document.getElementById('shareFromSelect')?.value || 'Metro';
      const toSt = document.getElementById('shareToSelect')?.value || 'Destination';
      const text = `Track my live Pune Metro journey (${fromSt} to ${toSt}) on Metro Mitra: ${url}`;
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Metro Mitra Live Journey', text, url });
          return;
        } catch (_) {}
      }
      window.location.href = `sms:?body=${encodeURIComponent(text)}`;
    });
  }

  return { init, openLiveTracker };
})();
