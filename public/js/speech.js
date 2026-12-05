window.MetroSpeech = (function () {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const synthesis = window.speechSynthesis || null;

  let activeRecognition = null;
  let activeRecorder = null;
  let activeStream = null;
  let recorderTimer = null;
  let lastSpokenText = '';
  let lastSpokenLang = 'en-IN';
  let cachedVoices = [];

  function refreshVoices() {
    if (!synthesis) return;
    cachedVoices = synthesis.getVoices() || [];
  }
  if (synthesis) {
    refreshVoices();
    if (typeof synthesis.addEventListener === 'function') {
      synthesis.addEventListener('voiceschanged', refreshVoices);
    } else {
      synthesis.onvoiceschanged = refreshVoices;
    }
  }

  function isRecognitionSupported() {
    return Boolean(SpeechRecognition || (navigator.mediaDevices && window.MediaRecorder));
  }

  function stopSpeaking() {
    if (synthesis) {
      synthesis.cancel();
    }
  }

  function showSpeechBanner({ transcript = '', text = '' }) {
    const card = document.getElementById('speechOutputCard');
    const transcriptEl = document.getElementById('recognizedTranscriptLine');
    const spokenEl = document.getElementById('spokenTextDisplay');
    if (!card || !spokenEl) return;

    if (transcript) {
      transcriptEl.textContent = `🎙️ "${transcript}"`;
      transcriptEl.classList.remove('hidden');
    } else {
      transcriptEl.classList.add('hidden');
    }

    spokenEl.textContent = text || '';
    if (text || transcript) {
      card.classList.remove('hidden');
    }
  }

  function pickVoice(lang) {
    refreshVoices();
    const list = cachedVoices;
    if (!list.length) return null;

    const lower = String(lang || 'en-IN').toLowerCase();
    const shortCode = lower.split('-')[0];

    // Exact match -> prefix match -> Devanagari fallback (hi-IN speaks Marathi Devanagari reliably)
    let voice =
      list.find((v) => v.lang && v.lang.toLowerCase() === lower) ||
      list.find((v) => v.lang && v.lang.toLowerCase().startsWith(shortCode));

    if (!voice && shortCode === 'mr') {
      voice =
        list.find((v) => v.lang && v.lang.toLowerCase().startsWith('hi')) ||
        list.find((v) => /hindi/i.test(v.name || ''));
    }

    if (!voice && shortCode === 'en') {
      voice = list.find((v) => v.lang && v.lang.toLowerCase().startsWith('en'));
    }

    return voice || null;
  }

  function speak(text, lang = 'en-IN', { transcript = '' } = {}) {
    lastSpokenText = text || '';
    lastSpokenLang = lang || 'en-IN';
    showSpeechBanner({ transcript, text: lastSpokenText });

    if (!synthesis || !text) return;
    try {
      synthesis.cancel();
      synthesis.resume();
    } catch (_) {}

    const utter = new SpeechSynthesisUtterance(text);
    const voice = pickVoice(lang);
    utter.lang = voice?.lang || lang;
    if (voice) utter.voice = voice;
    utter.rate = 0.95;
    utter.volume = 1;

    synthesis.speak(utter);
  }

  function replay() {
    if (lastSpokenText) {
      speak(lastSpokenText, lastSpokenLang);
    }
  }

  function cleanupRecorder() {
    if (recorderTimer) {
      clearTimeout(recorderTimer);
      recorderTimer = null;
    }
    if (activeStream) {
      activeStream.getTracks().forEach((t) => t.stop());
      activeStream = null;
    }
    activeRecorder = null;
  }

  async function startGeminiAudioFallback({ lang = 'en-IN', onResult, onError, onStart, onEnd } = {}) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      if (onError) onError('Microphone recording is unavailable in this browser. Please type your request.');
      if (onEnd) onEnd();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      activeStream = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : (MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : '');

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      activeRecorder = recorder;
      const chunks = [];

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      recorder.onstop = async () => {
        const usedMime = recorder.mimeType || mimeType || 'audio/webm';
        cleanupRecorder();
        try {
          const blob = new Blob(chunks, { type: usedMime });
          if (blob.size < 300) {
            if (onError) onError('No audio captured. Please speak clearly or type your request.');
            if (onEnd) onEnd();
            return;
          }
          showSpeechBanner({ text: 'Transcribing your voice with Gemini...' });
          const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });

          const res = await fetch('/api/transcribe-audio', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: base64, mimeType: usedMime.split(';')[0], language: lang })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Transcription failed');

          if (data.transcript) {
            showSpeechBanner({ transcript: data.transcript, text: lastSpokenText });
            if (onResult) onResult(data.transcript);
          } else {
            if (onError) onError('Could not hear clear speech. Please try again or type your request.');
          }
        } catch (err) {
          if (onError) onError(err.message || 'Voice transcription error. Please type your request.');
        } finally {
          if (onEnd) onEnd();
        }
      };

      if (onStart) onStart();
      recorder.start();
      // Auto-stop after 5.5 seconds if user doesn't tap stop
      recorderTimer = setTimeout(() => {
        if (activeRecorder && activeRecorder.state === 'recording') {
          activeRecorder.stop();
        }
      }, 5500);
    } catch (err) {
      cleanupRecorder();
      const msg = err.name === 'NotAllowedError'
        ? 'Microphone permission denied. Allow mic access in browser settings or type below.'
        : 'Could not access microphone. Please use the typed input below.';
      if (onError) onError(msg);
      if (onEnd) onEnd();
    }
  }

  function startListening({ lang = 'en-IN', onResult, onError, onStart, onEnd } = {}) {
    // Toggle off if already recording/listening
    if (activeRecorder && activeRecorder.state === 'recording') {
      activeRecorder.stop();
      return null;
    }
    if (activeRecognition) {
      try { activeRecognition.stop(); } catch (_) {}
      activeRecognition = null;
      return null;
    }

    stopSpeaking();

    if (!SpeechRecognition) {
      startGeminiAudioFallback({ lang, onResult, onError, onStart, onEnd });
      return null;
    }

    let gotResult = false;
    let fellBackToRecorder = false;
    const recognition = new SpeechRecognition();
    recognition.lang = lang;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    activeRecognition = recognition;

    recognition.onstart = () => {
      if (onStart) onStart();
    };

    recognition.onresult = (event) => {
      gotResult = true;
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        showSpeechBanner({ transcript, text: lastSpokenText });
      }
      if (onResult) onResult(transcript);
    };

    recognition.onerror = (event) => {
      const code = event.error || '';
      // If browser Web Speech service is blocked/offline (common in Edge/Brave/custom Chromium), use Gemini audio fallback!
      if (['network', 'service-not-allowed', 'language-not-supported'].includes(code)) {
        fellBackToRecorder = true;
        activeRecognition = null;
        startGeminiAudioFallback({ lang, onResult, onError, onStart, onEnd });
        return;
      }

      const msg = code === 'not-allowed'
        ? 'Microphone permission denied. Please allow mic access or type your request.'
        : code === 'no-speech'
          ? 'No speech detected. Tap the mic and speak clearly, or type below.'
          : `Voice input error (${code || 'unknown'}). Switching to typed fallback.`;
      if (onError) onError(msg);
    };

    recognition.onend = () => {
      activeRecognition = null;
      if (!fellBackToRecorder && onEnd) {
        onEnd();
      }
      if (!gotResult && !fellBackToRecorder) {
        // nothing else needed
      }
    };

    try {
      recognition.start();
      return recognition;
    } catch (_) {
      activeRecognition = null;
      startGeminiAudioFallback({ lang, onResult, onError, onStart, onEnd });
      return null;
    }
  }

  function stopListening() {
    if (activeRecognition) {
      try { activeRecognition.stop(); } catch (_) {}
      activeRecognition = null;
    }
    if (activeRecorder && activeRecorder.state === 'recording') {
      activeRecorder.stop();
    }
  }

  return {
    isRecognitionSupported,
    startListening,
    stopListening,
    speak,
    replay,
    stopSpeaking,
    showSpeechBanner
  };
})();
