(function () {
  let adminPassword = sessionStorage.getItem('metro_mitra_admin_pw') || '';
  let cachedReports = [];
  let pollHandle = null;

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function adminFetch(url, options = {}) {
    const res = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        'x-admin-password': adminPassword,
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

  function heatColor(ratio) {
    if (ratio >= 0.75) return '#dc2626';
    if (ratio >= 0.45) return '#ea580c';
    if (ratio >= 0.2) return '#d97706';
    return '#0284c7';
  }

  function renderSosAlerts(sosAlerts) {
    const el = document.getElementById('adminSosList');
    if (!el) return;
    if (!sosAlerts || !sosAlerts.length) {
      el.innerHTML = '<p class="muted">No SOS alerts recorded yet.</p>';
      return;
    }

    el.innerHTML = sosAlerts.map((a) => {
      const gpsText = Number.isFinite(a.lat) && Number.isFinite(a.lng)
        ? `<a href="https://www.openstreetmap.org/?mlat=${a.lat}&mlon=${a.lng}#map=16/${a.lat}/${a.lng}" target="_blank" rel="noopener">GPS (${a.lat.toFixed(4)}, ${a.lng.toFixed(4)})</a>`
        : 'GPS unavailable';
      return `
        <div class="weak-group" style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; border-color:${a.status === 'Active' ? '#fca5a5' : '#cbd5e1'}; background:${a.status === 'Active' ? '#fef2f2' : '#f8fafc'};">
          <div>
            <strong>${esc(a.id)}</strong> • Station: ${esc(a.station || 'Unspecified')} • ${gpsText}
            <div class="muted" style="font-size:0.85rem;">${esc(a.note)} (${new Date(a.createdAt).toLocaleString()})</div>
          </div>
          <select class="status-select sos-status-select" data-id="${esc(a.id)}" aria-label="SOS status for ${esc(a.id)}">
            <option value="Active" ${a.status === 'Active' ? 'selected' : ''}>Active</option>
            <option value="Acknowledged" ${a.status === 'Acknowledged' ? 'selected' : ''}>Acknowledged</option>
            <option value="Resolved" ${a.status === 'Resolved' ? 'selected' : ''}>Resolved</option>
          </select>
        </div>
      `;
    }).join('');

    el.querySelectorAll('.sos-status-select').forEach((sel) => {
      sel.addEventListener('change', async () => {
        try {
          await adminFetch(`/api/sos/${encodeURIComponent(sel.dataset.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: sel.value })
          });
          await loadDashboard();
        } catch (err) {
          alert(err.message);
        }
      });
    });
  }

  function renderDashboard(data) {
    const { analytics, reports, sosAlerts } = data;
    cachedReports = reports || [];
    renderSosAlerts(sosAlerts || []);
    const t = analytics.totals;

    document.getElementById('kpiGrid').innerHTML = `
      <div class="kpi-card"><span>Total Reports</span><strong>${t.totalReports}</strong></div>
      <div class="kpi-card"><span>Open / In Progress</span><strong>${t.openReports} / ${t.inProgressReports}</strong></div>
      <div class="kpi-card"><span>Open High-Severity</span><strong style="color:#b91c1c;">${t.openHighSeverityCount}</strong></div>
      <div class="kpi-card"><span>Avg Resolution vs SLA</span><strong>${t.avgResolutionHours}h / ${t.avgSlaTargetHours}h</strong></div>
      <div class="kpi-card"><span>SLA Compliance</span><strong>${t.slaCompliancePct}%</strong></div>
    `;

    // Station Heatmap / Ranked Bars
    const maxStation = Math.max(1, ...analytics.stationStats.map((s) => s.total));
    document.getElementById('stationHeatmap').innerHTML = analytics.stationStats.map((s) => {
      const ratio = s.total / maxStation;
      const pct = Math.round(ratio * 100);
      return `
        <div class="bar-row">
          <div class="bar-label">
            <span>${esc(s.station)}</span>
            <span>${s.total} reports (${s.open} open)</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${pct}%; background:${heatColor(ratio)};"></div>
          </div>
        </div>
      `;
    }).join('');

    // Top Categories
    const maxCat = Math.max(1, ...analytics.topCategories.map((c) => c.count));
    document.getElementById('categoryBars').innerHTML = analytics.topCategories.map((c) => {
      const pct = Math.round((c.count / maxCat) * 100);
      return `
        <div class="bar-row">
          <div class="bar-label">
            <span>${esc(c.category)}</span>
            <span>${c.count}</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${pct}%; background:#005bbb;"></div>
          </div>
        </div>
      `;
    }).join('');

    // Weak spots
    const ws = analytics.weakSpots;
    document.getElementById('weakSpotsPanel').innerHTML = `
      <div class="weak-group">
        <h3>Most Complaints</h3>
        <ul>${ws.mostComplaints.map((s) => `<li><strong>${esc(s.station)}</strong>: ${s.total} reports (${s.open} open)</li>`).join('')}</ul>
      </div>
      <div class="weak-group">
        <h3>Highest Mock Crowding</h3>
        <ul>${ws.highestCrowding.map((s) => `<li><strong>${esc(s.station)}</strong>: crowding index ${s.crowdingScore}/100</li>`).join('')}</ul>
      </div>
      <div class="weak-group">
        <h3>Weakest Feeder Coverage</h3>
        <ul>${ws.weakestFeeders.map((s) => `<li><strong>${esc(s.station)}</strong>: feeder score ${s.feederCoverage}/100</li>`).join('')}</ul>
      </div>
    `;

    // Open high severity
    const hsList = analytics.openHighSeverity;
    document.getElementById('highSeverityList').innerHTML = hsList.length
      ? hsList.map((r) => `
          <div class="weak-group" style="border-color:#fca5a5; background:#fef2f2;">
            <div style="display:flex; justify-content:space-between;">
              <strong>${esc(r.id)} • ${esc(r.station)}</strong>
              <span class="badge badge-high">${esc(r.status)} (SLA ${r.slaHours}h)</span>
            </div>
            <div style="margin-top:4px; font-size:0.9rem;">${esc(r.category)}: ${esc(r.summary)}</div>
          </div>
        `).join('')
      : '<p class="muted">No open high-severity issues.</p>';

    renderReportsTable();
  }

  function renderReportsTable() {
    const statusFilter = document.getElementById('filterStatus').value;
    const filtered = statusFilter
      ? cachedReports.filter((r) => r.status === statusFilter)
      : cachedReports;

    const tbody = document.getElementById('reportsTableBody');
    tbody.innerHTML = filtered.map((r) => `
      <tr>
        <td><strong>${esc(r.id)}</strong></td>
        <td>${esc(r.station)}</td>
        <td>${esc(r.category)}</td>
        <td><span class="badge badge-${esc(r.severity)}">${esc(r.severity)}</span></td>
        <td>${esc(r.summary)}</td>
        <td>${r.photoUrl ? `<a href="${esc(r.photoUrl)}" target="_blank" rel="noopener"><img src="${esc(r.photoUrl)}" alt="Issue photo" style="width:54px; height:40px; object-fit:cover; border-radius:6px; border:1px solid #cbd5e1;"></a>` : '<span class="muted">—</span>'}</td>
        <td>${r.slaHours}h</td>
        <td>
          <select class="status-select" data-id="${esc(r.id)}" aria-label="Status for ${esc(r.id)}">
            <option value="Open" ${r.status === 'Open' ? 'selected' : ''}>Open</option>
            <option value="In progress" ${r.status === 'In progress' ? 'selected' : ''}>In progress</option>
            <option value="Resolved" ${r.status === 'Resolved' ? 'selected' : ''}>Resolved</option>
          </select>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('.status-select').forEach((sel) => {
      sel.addEventListener('change', async () => {
        try {
          await adminFetch(`/api/reports/${encodeURIComponent(sel.dataset.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: sel.value })
          });
          await loadDashboard();
        } catch (err) {
          alert(err.message);
        }
      });
    });
  }

  async function loadDashboard() {
    const data = await adminFetch('/api/admin/analytics');
    document.getElementById('adminLoginCard').classList.add('hidden');
    document.getElementById('adminDashboard').classList.remove('hidden');
    document.getElementById('adminLogoutBtn').classList.remove('hidden');
    renderDashboard(data);
    if (!pollHandle) {
      pollHandle = setInterval(() => {
        if (adminPassword) loadDashboard().catch(() => {});
      }, 10000);
    }
  }

  async function handleLogin(pw) {
    const errEl = document.getElementById('adminLoginError');
    errEl.classList.add('hidden');
    try {
      const res = await fetch('/api/admin/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pw })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Incorrect password');
      }
      adminPassword = pw;
      sessionStorage.setItem('metro_mitra_admin_pw', pw);
      await loadDashboard();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    document.getElementById('adminLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      await handleLogin(document.getElementById('adminPasswordInput').value);
    });

    document.getElementById('adminLogoutBtn').addEventListener('click', () => {
      adminPassword = '';
      sessionStorage.removeItem('metro_mitra_admin_pw');
      document.getElementById('adminDashboard').classList.add('hidden');
      document.getElementById('adminLoginCard').classList.remove('hidden');
      document.getElementById('adminLogoutBtn').classList.add('hidden');
    });

    document.getElementById('filterStatus').addEventListener('change', renderReportsTable);
    document.getElementById('refreshDashboardBtn').addEventListener('click', loadDashboard);

    document.getElementById('generateInsightBtn').addEventListener('click', async () => {
      const btn = document.getElementById('generateInsightBtn');
      const box = document.getElementById('insightOutput');
      btn.disabled = true;
      btn.textContent = 'Generating...';
      try {
        const res = await adminFetch('/api/insight', { method: 'POST' });
        box.textContent = res.insight;
      } catch (err) {
        box.textContent = err.message;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Generate weekly insight';
      }
    });

    if (adminPassword) {
      try {
        await loadDashboard();
      } catch (_) {
        adminPassword = '';
        sessionStorage.removeItem('metro_mitra_admin_pw');
      }
    }
  });
})();
