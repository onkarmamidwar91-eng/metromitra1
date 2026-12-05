window.MetroBooking = (function () {
  let bookingContext = {};
  let pendingBooking = null;
  let sessionTickets = [];

  async function loadSessionTickets() {
    try {
      const res = await window.MetroApp.apiFetch('/api/tickets');
      sessionTickets = Array.isArray(res.tickets) ? res.tickets : [];
    } catch (_) {
      sessionTickets = [];
    }
    renderMyTickets();
  }

  function renderMyTickets() {
    const container = document.getElementById('myTicketsList');
    if (!container) return;
    if (!sessionTickets.length) {
      container.innerHTML = '<p class="helper-note">Checkout stops at the payment step (no tickets are issued without payment).</p>';
      return;
    }

    const esc = window.MetroApp.escapeHtml;
    container.innerHTML = sessionTickets.map((t) => `
      <div class="mini-ticket">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <strong>${esc(t.from)} → ${esc(t.to)}</strong>
          <span class="badge badge-demo">RECORD</span>
        </div>
        <div class="helper-note" style="margin:4px 0;">
          ${t.passengers} × ${esc(t.ticketType)} • ₹${t.totalFare} • ID: ${esc(t.id)}
        </div>
      </div>
    `).join('');
  }

  function openPaymentStep(bookingData) {
    const target = bookingData || pendingBooking;
    if (!target || !target.fareDetails) return;
    const upiCard = document.getElementById('mockUpiCard');
    const fd = target.fareDetails;
    document.getElementById('upiAmountText').textContent = `Total Payable: ₹${fd.totalFare}`;
    const breakdownEl = document.getElementById('upiBreakdownText');
    if (breakdownEl) {
      breakdownEl.textContent = `${fd.passengers} × ${fd.ticketType} ticket(s) from ${fd.from.name} to ${fd.to.name} (₹${fd.perPassengerFare} each, ~${fd.distanceKm} km).`;
    }
    upiCard.classList.remove('hidden');
    upiCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function processTranscript(transcript) {
    const clean = String(transcript || '').trim();
    if (!clean) return;

    const draftCard = document.getElementById('bookingDraftCard');
    const followBox = document.getElementById('bookingFollowUpBox');
    const summaryEl = document.getElementById('bookingSummaryDetails');
    const actionsEl = document.getElementById('bookingConfirmActions');
    const upiCard = document.getElementById('mockUpiCard');
    upiCard.classList.add('hidden');

    try {
      const lang = window.MetroApp.state.language;
      const res = await window.MetroApp.apiFetch('/api/parse-booking', {
        method: 'POST',
        body: JSON.stringify({ transcript: clean, context: bookingContext, language: lang })
      });

      bookingContext = res.booking || {};
      draftCard.classList.remove('hidden');

      if (!res.complete) {
        pendingBooking = null;
        followBox.textContent = res.followUpQuestion || 'Please specify both origin and destination stations.';
        followBox.classList.remove('hidden');
        summaryEl.classList.add('hidden');
        actionsEl.classList.add('hidden');
        window.MetroSpeech.speak(followBox.textContent, lang, { transcript: clean });
        return;
      }

      pendingBooking = res;
      followBox.classList.add('hidden');

      const esc = window.MetroApp.escapeHtml;
      const fd = res.fareDetails;
      summaryEl.innerHTML = `
        <div class="summary-box"><span>From</span><strong>${esc(fd.from.name)}</strong></div>
        <div class="summary-box"><span>To</span><strong>${esc(fd.to.name)}</strong></div>
        <div class="summary-box"><span>Tickets</span><strong>${fd.passengers} (${esc(fd.ticketType)})</strong></div>
        <div class="summary-box"><span>Ticket Pricing</span><strong>₹${fd.perPassengerFare} × ${fd.passengers} = ₹${fd.totalFare}</strong></div>
      `;
      summaryEl.classList.remove('hidden');
      actionsEl.classList.remove('hidden');

      // Automatically advance to the Payment Step (and stop there — no payment happens)
      openPaymentStep(res);

      const spokenCheckoutMsg = lang === 'mr-IN'
        ? `${fd.from.name} ते ${fd.to.name} साठी ${fd.passengers} तिकिटांचे एकूण भाडे ₹${fd.totalFare} आहे. पेमेंट टप्प्यावर थांबवले आहे—प्रत्यक्ष पेमेंट होणार नाही.`
        : lang === 'hi-IN'
          ? `${fd.from.name} से ${fd.to.name} के ${fd.passengers} टिकट का कुल किराया ₹${fd.totalFare} है। पेमेंट स्क्रीन पर रुक गए हैं—कोई पेमेंट नहीं होगा।`
          : `${fd.passengers} ${fd.ticketType} ticket(s) from ${fd.from.name} to ${fd.to.name}, ₹${fd.perPassengerFare} each, total ₹${fd.totalFare}. Reached the payment step—no payment will be processed.`;
      window.MetroSpeech.speak(spokenCheckoutMsg, lang, { transcript: clean });
    } catch (err) {
      followBox.textContent = err.message;
      followBox.classList.remove('hidden');
      draftCard.classList.remove('hidden');
    }
  }

  function resetBooking() {
    bookingContext = {};
    pendingBooking = null;
    document.getElementById('bookTextInput').value = '';
    document.getElementById('bookingDraftCard').classList.add('hidden');
    document.getElementById('mockUpiCard').classList.add('hidden');
  }

  function init() {
    loadSessionTickets();

    document.getElementById('bookMicBtn').addEventListener('click', () => {
      const btn = document.getElementById('bookMicBtn');
      window.MetroSpeech.startListening({
        lang: window.MetroApp.state.language,
        onStart: () => { btn.textContent = '🎤 Listening...'; },
        onResult: async (transcript) => {
          document.getElementById('bookTextInput').value = transcript;
          await processTranscript(transcript);
        },
        onError: (msg) => window.MetroSpeech.showSpeechBanner({ text: msg }),
        onEnd: () => { btn.textContent = '🎤 Speak Booking'; }
      });
    });

    document.getElementById('bookTextForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      await processTranscript(document.getElementById('bookTextInput').value);
    });

    document.getElementById('bookResetBtn').addEventListener('click', resetBooking);

    document.querySelectorAll('.book-chip').forEach((chip) => {
      chip.addEventListener('click', async () => {
        document.getElementById('bookTextInput').value = chip.dataset.text;
        await processTranscript(chip.dataset.text);
      });
    });

    document.getElementById('confirmBookingBtn').addEventListener('click', () => openPaymentStep());

    document.getElementById('listenConfirmBtn').addEventListener('click', () => {
      const btn = document.getElementById('listenConfirmBtn');
      window.MetroSpeech.startListening({
        lang: window.MetroApp.state.language,
        onStart: () => { btn.textContent = '🎤 Say Yes / होय / हाँ...'; },
        onResult: (transcript) => {
          const lower = transcript.toLowerCase();
          if (/(yes|yeah|confirm|ok|book|होय|हो|हाँ|हां|ठीक)/.test(lower)) {
            openPaymentStep();
          } else {
            window.MetroSpeech.showSpeechBanner({
              transcript,
              text: 'Did not hear confirmation. Tap Proceed to Payment Step.'
            });
          }
        },
        onError: (msg) => window.MetroSpeech.showSpeechBanner({ text: msg }),
        onEnd: () => { btn.textContent = '🎤 Say "Yes / होय / हाँ"'; }
      });
    });

    document.getElementById('upiCancelBtn').addEventListener('click', () => {
      document.getElementById('mockUpiCard').classList.add('hidden');
    });
  }

  return {
    init,
    processTranscript
  };
})();
