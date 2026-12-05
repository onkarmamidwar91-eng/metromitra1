window.MetroGame = (function () {
  const LEVEL_CONFIG = {
    Easy: { zoneWidth: 130, stationCount: 4, events: false, baseLimit: 65, targetSecPerHop: 16 },
    Normal: { zoneWidth: 96, stationCount: 5, events: true, baseLimit: 60, targetSecPerHop: 14 },
    Expert: { zoneWidth: 68, stationCount: 6, events: true, baseLimit: 60, targetSecPerHop: 12 }
  };

  let canvas, ctx;
  let rafId = null;
  let lastTs = 0;
  let voiceActive = false;
  let voiceRecognition = null;

  let gameState = null;

  function createInitialState(levelName) {
    const cfg = LEVEL_CONFIG[levelName] || LEVEL_CONFIG.Normal;
    const allStations = (window.MetroApp.state.gameStations || []).length
      ? window.MetroApp.state.gameStations
      : [
          { name: 'Vanaz', fun_fact: 'Vanaz serves as the western terminal of the Aqua corridor in Kothrud.' },
          { name: 'Deccan Gymkhana', fun_fact: 'Deccan Gymkhana connects riders to JM Road and FC Road.' },
          { name: 'PMC', fun_fact: 'PMC sits beside the Pune Municipal Corporation headquarters.' },
          { name: 'Civil Court', fun_fact: 'Civil Court is Pune Metro’s central interchange hub.' },
          { name: 'Shivajinagar', fun_fact: 'Shivajinagar connects to MSRTC intercity buses and trains.' },
          { name: 'University Chowk', fun_fact: 'University Chowk sits outside Savitribai Phule Pune University.' }
        ];

    const routeStations = allStations.slice(0, Math.min(cfg.stationCount, allStations.length));
    const hopDistance = 1250; // world pixels between stations

    const stations = routeStations.map((st, idx) => ({
      ...st,
      worldX: 220 + idx * hopDistance,
      zoneWidth: cfg.zoneWidth,
      isRush: cfg.events && idx === 2,
      stopped: false
    }));

    // Build speed limit signs & events between stations
    const signs = [];
    let redSignal = null;
    for (let i = 0; i < stations.length - 1; i++) {
      const midX = stations[i].worldX + hopDistance * 0.45;
      const isCaution = cfg.events && i === 1;
      signs.push({
        worldX: midX,
        limit: isCaution ? 35 : cfg.baseLimit,
        caution: isCaution
      });

      if (levelName === 'Expert' && i === 2) {
        redSignal = {
          worldX: stations[i].worldX + hopDistance * 0.65,
          active: true,
          cleared: false,
          waitTimer: 0
        };
      }
    }

    return {
      level: levelName,
      cfg,
      running: true,
      paused: false,
      trainX: stations[0].worldX, // start at station 0 ready to depart or drive from 0? Start just before station 1!
      speed: 0, // km/h (0..80)
      accelInput: false,
      brakeInput: false,
      voiceBrakePulse: 0,
      speedLimit: cfg.baseLimit,
      stations,
      currentTargetIdx: 1, // First target stop is station index 1
      signs,
      redSignal,
      doorState: 'closed', // 'closed' | 'open' | 'ready_to_close'
      boardingProgress: 0,
      boardingRequiredSec: 2.2,
      score: 0,
      elapsedSec: 0,
      segmentSec: 0,
      harshBrakes: 0,
      speedViolations: 0,
      speedPenaltyCooldown: 0,
      harshBrakeCooldown: 0,
      accuracySum: 0,
      stationsStopped: 0,
      bestStation: { name: '', acc: -1 },
      worstStation: { name: '', acc: 101 },
      bannerMsg: 'Accelerate toward ' + stations[1].name + '!'
    };
  }

  function showBanner(msg) {
    const el = document.getElementById('gameEventBanner');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      return;
    }
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function showFact(station) {
    const el = document.getElementById('gameFactCard');
    if (!el || !station) return;
    el.innerHTML = `<strong>Did you know (${window.MetroApp.escapeHtml(station.name)})?</strong> ${window.MetroApp.escapeHtml(station.fun_fact)}`;
    el.classList.remove('hidden');
  }

  function updateHud() {
    if (!gameState) return;
    document.getElementById('hudSpeed').textContent = `${Math.round(gameState.speed)} km/h`;
    document.getElementById('hudLimit').textContent = `${gameState.speedLimit} km/h`;
    const nextSt = gameState.stations[gameState.currentTargetIdx];
    document.getElementById('hudNextStation').textContent = nextSt ? nextSt.name : 'Terminal';
    document.getElementById('hudTimer').textContent = `${Math.floor(gameState.elapsedSec)}s`;
    document.getElementById('hudScore').textContent = String(Math.round(gameState.score));

    const doorsBtn = document.getElementById('btnDoors');
    const st = gameState.stations[gameState.currentTargetIdx];
    const dist = st ? Math.abs(gameState.trainX - st.worldX) : 999;
    const isStoppedAtPlatform = gameState.speed < 0.8 && dist <= st.zoneWidth * 1.1;

    if (gameState.doorState === 'closed') {
      doorsBtn.textContent = '🚪 OPEN DOORS';
      doorsBtn.disabled = !isStoppedAtPlatform;
    } else if (gameState.doorState === 'open') {
      doorsBtn.textContent = '⏳ BOARDING...';
      doorsBtn.disabled = true;
    } else {
      doorsBtn.textContent = '🚪 CLOSE DOORS';
      doorsBtn.disabled = false;
    }
  }

  function handleDoorButton() {
    if (!gameState || !gameState.running || gameState.paused) return;
    const st = gameState.stations[gameState.currentTargetIdx];
    if (!st) return;

    if (gameState.doorState === 'closed' && gameState.speed < 0.8) {
      const dist = Math.abs(gameState.trainX - st.worldX);
      if (dist > st.zoneWidth * 1.1) {
        showBanner('Stop closer to the green STOP ZONE to open doors!');
        return;
      }

      // Score stopping accuracy
      const accuracyPct = Math.max(0, Math.round((1 - dist / (st.zoneWidth * 1.1)) * 100));
      const accuracyPts = dist <= st.zoneWidth * 0.5 ? 150 : Math.round(accuracyPct * 1.2);
      const onTimeBonus = gameState.segmentSec <= gameState.cfg.targetSecPerHop ? 30 : 0;
      gameState.score += accuracyPts + onTimeBonus;
      gameState.stationsStopped += 1;
      gameState.accuracySum += accuracyPct;

      if (accuracyPct > gameState.bestStation.acc) {
        gameState.bestStation = { name: st.name, acc: accuracyPct };
      }
      if (accuracyPct < gameState.worstStation.acc) {
        gameState.worstStation = { name: st.name, acc: accuracyPct };
      }

      gameState.doorState = 'open';
      gameState.boardingProgress = 0;
      gameState.boardingRequiredSec = st.isRush ? 4.2 : 2.2;
      showFact(st);
      showBanner(
        st.isRush
          ? `Passenger rush at ${st.name}! Accuracy ${accuracyPct}% (+${accuracyPts} pts). Boarding...`
          : `Stopped at ${st.name}! Accuracy ${accuracyPct}% (+${accuracyPts + onTimeBonus} pts). Boarding...`
      );
      updateHud();
    } else if (gameState.doorState === 'ready_to_close') {
      gameState.doorState = 'closed';
      gameState.stations[gameState.currentTargetIdx].stopped = true;
      gameState.currentTargetIdx += 1;
      gameState.segmentSec = 0;

      if (gameState.currentTargetIdx >= gameState.stations.length) {
        finishGame();
        return;
      }
      showBanner(`Doors closed! Next stop: ${gameState.stations[gameState.currentTargetIdx].name}`);
      updateHud();
    }
  }

  function stepPhysics(dt) {
    if (!gameState || !gameState.running || gameState.paused) return;

    gameState.elapsedSec += dt;
    gameState.segmentSec += dt;
    if (gameState.speedPenaltyCooldown > 0) gameState.speedPenaltyCooldown -= dt;
    if (gameState.harshBrakeCooldown > 0) gameState.harshBrakeCooldown -= dt;
    if (gameState.voiceBrakePulse > 0) gameState.voiceBrakePulse -= dt;

    // Handle boarding timer
    if (gameState.doorState === 'open') {
      gameState.boardingProgress += dt;
      if (gameState.boardingProgress >= gameState.boardingRequiredSec) {
        gameState.doorState = 'ready_to_close';
        showBanner('Boarding complete! Press CLOSE DOORS to depart.');
      }
      updateHud();
      return;
    }

    if (gameState.doorState === 'ready_to_close') {
      updateHud();
      return;
    }

    // Acceleration / Braking
    const braking = gameState.brakeInput || gameState.voiceBrakePulse > 0;
    if (gameState.accelInput && !braking) {
      gameState.speed = Math.min(82, gameState.speed + 26 * dt);
    } else if (braking) {
      if (gameState.speed > 45 && gameState.harshBrakeCooldown <= 0) {
        gameState.harshBrakes += 1;
        gameState.score = Math.max(0, gameState.score - 5);
        gameState.harshBrakeCooldown = 1.6;
        showBanner('Harsh braking! (-5 pts) Brake smoothly before platforms.');
      }
      gameState.speed = Math.max(0, gameState.speed - 42 * dt);
    } else {
      // Gentle rolling friction
      gameState.speed = Math.max(0, gameState.speed - 5.5 * dt);
    }

    // Move train (scale km/h to world px/sec)
    const worldPxPerSec = gameState.speed * 3.1;
    gameState.trainX += worldPxPerSec * dt;

    // Update speed limit from passed signs
    for (const sign of gameState.signs) {
      if (gameState.trainX >= sign.worldX - 20 && gameState.trainX <= sign.worldX + 220) {
        if (gameState.speedLimit !== sign.limit) {
          gameState.speedLimit = sign.limit;
          if (sign.caution) {
            showBanner('⚠ Caution Zone: Speed limit 35 km/h!');
          }
        }
      } else if (gameState.trainX > sign.worldX + 240 && sign.caution && gameState.speedLimit === 35) {
        gameState.speedLimit = gameState.cfg.baseLimit;
      }
    }

    // Check speed limit compliance
    if (gameState.speed > gameState.speedLimit + 3 && gameState.speedPenaltyCooldown <= 0) {
      gameState.speedViolations += 1;
      gameState.score = Math.max(0, gameState.score - 15);
      gameState.speedPenaltyCooldown = 2.0;
      showBanner(`Speeding! Limit ${gameState.speedLimit} km/h (-15 pts)`);
    }

    // Check Red Signal event (Expert)
    if (gameState.redSignal && gameState.redSignal.active && !gameState.redSignal.cleared) {
      const distToSignal = gameState.redSignal.worldX - gameState.trainX;
      if (distToSignal < 230 && distToSignal > 0) {
        showBanner('🔴 SIGNAL RED AHEAD! Stop immediately!');
        if (gameState.speed < 0.8) {
          gameState.redSignal.waitTimer += dt;
          if (gameState.redSignal.waitTimer >= 1.2) {
            gameState.redSignal.cleared = true;
            gameState.redSignal.active = false;
            gameState.score += 40;
            showBanner('🟢 Signal cleared! (+40 pts) Proceed.');
          }
        }
      } else if (distToSignal < -25) {
        // Ran red light
        gameState.redSignal.cleared = true;
        gameState.redSignal.active = false;
        gameState.score = Math.max(0, gameState.score - 40);
        showBanner('Signal red passed without stopping! (-40 pts)');
      }
    }

    // Prevent overshooting final station infinitely
    const target = gameState.stations[gameState.currentTargetIdx];
    if (target && gameState.trainX > target.worldX + target.zoneWidth * 1.35) {
      gameState.trainX = target.worldX + target.zoneWidth * 1.1;
      gameState.speed = 0;
      showBanner(`Overshot ${target.name} platform! Stopped safely—open doors.`);
    }

    updateHud();
  }

  function drawScene() {
    if (!ctx || !gameState) return;
    const w = canvas.width;
    const h = canvas.height;

    // Sky background
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#bae6fd');
    sky.addColorStop(1, '#f0f9ff');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const cameraX = gameState.trainX - 180;

    // Distant Pune hills (parallax)
    ctx.fillStyle = '#93c5fd';
    ctx.beginPath();
    ctx.moveTo(0, 210);
    for (let x = 0; x <= w; x += 95) {
      const hillY = 165 + Math.sin((x + cameraX * 0.15) * 0.012) * 24;
      ctx.lineTo(x, hillY);
    }
    ctx.lineTo(w, 250);
    ctx.lineTo(0, 250);
    ctx.closePath();
    ctx.fill();

    // Elevated viaduct pillars & deck
    const trackY = 235;
    ctx.fillStyle = '#64748b';
    const firstPillar = Math.floor(cameraX / 160) * 160;
    for (let wx = firstPillar; wx < cameraX + w + 160; wx += 160) {
      const sx = wx - cameraX;
      ctx.fillRect(sx - 10, trackY + 14, 20, h - trackY);
    }
    ctx.fillStyle = '#334155';
    ctx.fillRect(0, trackY, w, 16);
    // Rail line
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, trackY - 3, w, 4);

    // Draw stations & colour-blind-friendly green/striped stopping zones
    for (const st of gameState.stations) {
      const sx = st.worldX - cameraX;
      if (sx < -260 || sx > w + 260) continue;

      // Platform structure
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(sx - 120, trackY - 12, 240, 12);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(sx - 115, trackY - 96, 230, 8); // Roof
      ctx.fillStyle = '#475569';
      ctx.fillRect(sx - 95, trackY - 88, 6, 76);
      ctx.fillRect(sx + 89, trackY - 88, 6, 76);

      // Station nameplate
      ctx.fillStyle = '#005bbb';
      ctx.fillRect(sx - 85, trackY - 124, 170, 26);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(st.name, sx, trackY - 106);

      // Stopping zone (Okabe-Ito bluish green + diagonal stripes + text)
      const zw = st.zoneWidth;
      ctx.fillStyle = 'rgba(0, 158, 115, 0.28)';
      ctx.fillRect(sx - zw / 2, trackY - 58, zw, 56);
      ctx.strokeStyle = '#009e73';
      ctx.lineWidth = 3;
      ctx.strokeRect(sx - zw / 2, trackY - 58, zw, 56);

      ctx.fillStyle = '#065f46';
      ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.fillText('STOP ZONE', sx, trackY - 64);

      // Boarding passengers animation when doors open at this station
      if (gameState.doorState === 'open' && Math.abs(gameState.trainX - st.worldX) < zw) {
        const t = gameState.boardingProgress / gameState.boardingRequiredSec;
        for (let p = 0; p < 4; p++) {
          const px = sx - 45 + p * 28 + Math.sin(t * 8 + p) * 6;
          const py = trackY - 22;
          ctx.fillStyle = '#0072b2';
          ctx.beginPath();
          ctx.arc(px, py - 10, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillRect(px - 4, py - 5, 8, 11);
        }
      }
    }

    // Draw speed limit signs
    for (const sign of gameState.signs) {
      const sx = sign.worldX - cameraX;
      if (sx < -60 || sx > w + 60) continue;
      ctx.fillStyle = '#475569';
      ctx.fillRect(sx - 2, trackY - 72, 4, 72);
      ctx.beginPath();
      ctx.arc(sx, trackY - 82, 18, 0, Math.PI * 2);
      ctx.fillStyle = sign.caution ? '#f59e0b' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#d55e00';
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(sign.limit), sx, trackY - 78);
    }

    // Draw red signal (Expert)
    if (gameState.redSignal && !gameState.redSignal.cleared) {
      const sx = gameState.redSignal.worldX - cameraX;
      if (sx > -40 && sx < w + 40) {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(sx - 3, trackY - 95, 6, 95);
        ctx.fillRect(sx - 12, trackY - 115, 24, 34);
        ctx.beginPath();
        ctx.arc(sx, trackY - 98, 8, 0, Math.PI * 2);
        ctx.fillStyle = '#d55e00';
        ctx.fill();
        ctx.fillStyle = '#991b1b';
        ctx.font = 'bold 11px system-ui, sans-serif';
        ctx.fillText('STOP', sx, trackY - 122);
      }
    }

    // Draw Pune Metro-inspired train (screen X = 180)
    const trainScreenX = 180;
    const trainW = 148;
    const trainH = 38;
    const trainY = trackY - trainH - 3;

    // Body
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.fillRect(trainScreenX - trainW / 2, trainY, trainW, trainH);
    ctx.strokeRect(trainScreenX - trainW / 2, trainY, trainW, trainH);

    // Accent stripe (Aqua / Blue)
    ctx.fillStyle = '#0072b2';
    ctx.fillRect(trainScreenX - trainW / 2, trainY + 24, trainW, 8);

    // Windows / Doors
    for (let i = 0; i < 4; i++) {
      const wx = trainScreenX - 60 + i * 32;
      ctx.fillStyle = gameState.doorState === 'open' && (i === 1 || i === 2) ? '#fef3c7' : '#38bdf8';
      ctx.fillRect(wx, trainY + 6, 20, 14);
    }

    // Front cab nose & headlight
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(trainScreenX + trainW / 2 - 12, trainY + 4, 10, 18);
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(trainScreenX + trainW / 2 - 3, trainY + 30, 3, 0, Math.PI * 2);
    ctx.fill();

    // Paused overlay
    if (gameState.paused) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('PAUSED', w / 2, h / 2);
    }
  }

  function loop(ts) {
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;

    stepPhysics(dt);
    drawScene();

    if (gameState && gameState.running) {
      rafId = requestAnimationFrame(loop);
    }
  }

  async function finishGame() {
    if (!gameState) return;
    gameState.running = false;
    if (rafId) cancelAnimationFrame(rafId);
    stopGameVoice();

    const finalScore = Math.round(gameState.score);
    const accuracyAvg = gameState.stationsStopped
      ? Math.round(gameState.accuracySum / gameState.stationsStopped)
      : 0;

    const earnedMaster = finalScore >= 450;
    if (earnedMaster) {
      localStorage.setItem('metro_mitra_master', '1');
      window.MetroApp.refreshMetroMasterBadge();
    }

    document.getElementById('gameArenaCard').classList.add('hidden');
    const endCard = document.getElementById('gameEndCard');
    const esc = window.MetroApp.escapeHtml;

    endCard.innerHTML = `
      <h3>Ride Complete! ${earnedMaster ? '<span class="badge badge-gold">★ Metro Master Unlocked!</span>' : ''}</h3>
      <div class="summary-grid">
        <div class="summary-box"><span>Final Score</span><strong>${finalScore}</strong></div>
        <div class="summary-box"><span>Level</span><strong>${esc(gameState.level)}</strong></div>
        <div class="summary-box"><span>Avg Alignment</span><strong>${accuracyAvg}%</strong></div>
        <div class="summary-box"><span>Stations Stopped</span><strong>${gameState.stationsStopped}</strong></div>
      </div>
      <div id="gameFeedbackBox" class="alert-box" style="margin:10px 0;">Loading driving coach feedback...</div>
      <form id="saveScoreForm" class="fallback-form">
        <label for="driverNicknameInput" class="sr-only">Your nickname</label>
        <input id="driverNicknameInput" type="text" class="input-lg" maxlength="20" placeholder="Enter nickname for leaderboard" required>
        <button type="submit" class="btn btn-primary">Save Score</button>
      </form>
      <button type="button" id="playAgainBtn" class="btn btn-outline btn-block" style="margin-top:10px;">Play Again</button>
    `;
    endCard.classList.remove('hidden');

    document.getElementById('playAgainBtn').addEventListener('click', () => {
      endCard.classList.add('hidden');
      document.getElementById('gameSetupCard').classList.remove('hidden');
    });

    document.getElementById('saveScoreForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const nick = document.getElementById('driverNicknameInput').value.trim();
      if (!nick) return;
      try {
        const res = await window.MetroApp.apiFetch('/api/game/scores', {
          method: 'POST',
          body: JSON.stringify({
            nickname: nick,
            level: gameState.level,
            score: finalScore,
            stationsStopped: gameState.stationsStopped
          })
        });
        renderLeaderboard(res.leaderboard);
        document.getElementById('saveScoreForm').innerHTML = '<div class="alert-box alert-success" style="width:100%;">Score saved to leaderboard!</div>';
      } catch (err) {
        alert(err.message);
      }
    });

    try {
      const fb = await window.MetroApp.apiFetch('/api/game/feedback', {
        method: 'POST',
        body: JSON.stringify({
          language: window.MetroApp.state.language,
          level: gameState.level,
          score: finalScore,
          stationsStopped: gameState.stationsStopped,
          accuracyAvg,
          harshBrakes: gameState.harshBrakes,
          speedViolations: gameState.speedViolations,
          bestStation: gameState.bestStation.name,
          worstStation: gameState.worstStation.name
        })
      });
      document.getElementById('gameFeedbackBox').textContent = fb.feedback;
      window.MetroSpeech.speak(fb.feedback, window.MetroApp.state.language);
    } catch (_) {
      document.getElementById('gameFeedbackBox').textContent = `Great run! You scored ${finalScore} points across ${gameState.stationsStopped} stations.`;
    }
  }

  function renderLeaderboard(scores) {
    const el = document.getElementById('gameLeaderboardList');
    if (!el) return;
    const esc = window.MetroApp.escapeHtml;
    if (!scores || !scores.length) {
      el.innerHTML = '<p class="helper-note">No scores recorded yet.</p>';
      return;
    }
    el.innerHTML = `
      <table class="leaderboard-table">
        <thead><tr><th>#</th><th>Driver</th><th>Level</th><th>Score</th></tr></thead>
        <tbody>
          ${scores.map((s, idx) => `
            <tr>
              <td>${idx + 1}</td>
              <td><strong>${esc(s.nickname)}</strong></td>
              <td>${esc(s.level)}</td>
              <td><strong>${s.score}</strong></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }

  async function loadLeaderboard() {
    try {
      const res = await window.MetroApp.apiFetch('/api/game/scores');
      renderLeaderboard(res.scores);
    } catch (_) {}
  }

  function startGame() {
    const level = document.getElementById('gameLevelSelect').value || 'Normal';
    gameState = createInitialState(level);
    lastTs = 0;

    document.getElementById('gameSetupCard').classList.add('hidden');
    document.getElementById('gameEndCard').classList.add('hidden');
    document.getElementById('gameFactCard').classList.add('hidden');
    document.getElementById('gameArenaCard').classList.remove('hidden');
    showBanner(gameState.bannerMsg);
    updateHud();

    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(loop);
  }

  function stopGameVoice() {
    voiceActive = false;
    if (voiceRecognition) {
      try { voiceRecognition.stop(); } catch (_) {}
      voiceRecognition = null;
    }
    const btn = document.getElementById('gameVoiceToggleBtn');
    if (btn) {
      btn.textContent = '🎤 Voice Commands: OFF';
      btn.setAttribute('aria-pressed', 'false');
    }
  }

  function toggleGameVoice() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      alert('Voice commands are unavailable in this browser. Use the large buttons or keyboard arrows.');
      return;
    }

    if (voiceActive) {
      stopGameVoice();
      return;
    }

    voiceActive = true;
    const btn = document.getElementById('gameVoiceToggleBtn');
    btn.textContent = '🎤 Voice Commands: ON';
    btn.setAttribute('aria-pressed', 'true');

    const startRec = () => {
      if (!voiceActive) return;
      const rec = new SpeechRec();
      rec.lang = window.MetroApp.state.language;
      rec.continuous = true;
      rec.interimResults = false;
      voiceRecognition = rec;

      rec.onresult = (event) => {
        const last = event.results[event.results.length - 1]?.[0]?.transcript?.toLowerCase() || '';
        if (!gameState || !gameState.running) return;
        if (/(brake|stop|थांब|ब्रेक|रुको)/.test(last)) {
          gameState.voiceBrakePulse = 1.4;
          gameState.accelInput = false;
        } else if (/(open|उघडा|खोलो)/.test(last)) {
          if (gameState.doorState === 'closed') handleDoorButton();
        } else if (/(close|बंद)/.test(last)) {
          if (gameState.doorState === 'ready_to_close') handleDoorButton();
        }
      };

      rec.onend = () => {
        if (voiceActive) {
          setTimeout(startRec, 300);
        }
      };
      rec.onerror = () => {};
      try { rec.start(); } catch (_) {}
    };

    startRec();
  }

  function bindHoldButton(btn, onDown, onUp) {
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); onDown(); });
    btn.addEventListener('pointerup', onUp);
    btn.addEventListener('pointerleave', onUp);
    btn.addEventListener('pointercancel', onUp);
  }

  function init() {
    canvas = document.getElementById('metroGameCanvas');
    ctx = canvas ? canvas.getContext('2d') : null;

    document.getElementById('startGameBtn').addEventListener('click', startGame);
    document.getElementById('gameVoiceToggleBtn').addEventListener('click', toggleGameVoice);

    bindHoldButton(
      document.getElementById('btnAccel'),
      () => { if (gameState) gameState.accelInput = true; },
      () => { if (gameState) gameState.accelInput = false; }
    );
    bindHoldButton(
      document.getElementById('btnBrake'),
      () => { if (gameState) gameState.brakeInput = true; },
      () => { if (gameState) gameState.brakeInput = false; }
    );
    document.getElementById('btnDoors').addEventListener('click', handleDoorButton);

    document.getElementById('gamePauseBtn').addEventListener('click', () => {
      if (!gameState) return;
      gameState.paused = !gameState.paused;
      document.getElementById('gamePauseBtn').textContent = gameState.paused ? 'Resume' : 'Pause';
    });

    const quitGame = () => {
      if (gameState) gameState.running = false;
      if (rafId) cancelAnimationFrame(rafId);
      stopGameVoice();
      document.getElementById('gameArenaCard').classList.add('hidden');
      document.getElementById('gameSetupCard').classList.remove('hidden');
    };
    document.getElementById('gameQuitBtn').addEventListener('click', quitGame);
    document.getElementById('gameExitHomeBtn').addEventListener('click', quitGame);

    document.addEventListener('keydown', (e) => {
      if (!gameState || !gameState.running) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        gameState.accelInput = true;
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        gameState.brakeInput = true;
      } else if (e.key === ' ') {
        const activeView = document.getElementById('view-game');
        if (activeView && activeView.classList.contains('active')) {
          e.preventDefault();
          handleDoorButton();
        }
      }
    });

    document.addEventListener('keyup', (e) => {
      if (!gameState) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') gameState.accelInput = false;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') gameState.brakeInput = false;
    });

    loadLeaderboard();
  }

  return { init, loadLeaderboard };
})();
