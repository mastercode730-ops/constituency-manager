/* ============================= GLOBAL STATE & API ============================= */
let AUTH_TOKEN = localStorage.getItem('inld_auth_token') || '';
let CURRENT_USER = null;
let BOOT = {
  org: { partyName: 'Indian National Lok Dal', portalName: 'INLD One Portal', state: 'Haryana' },
  targets: { turnoutPct: 70, targetPct: 38, formula: 'total', locked: true },
  roles: [],
  master: { posts: [], cells: [], categories: [], castes: [] },
  areas: { states: [], districts: [], constituencies: [] }
};

// Active top-bar area & cell scope filter (locked automatically for lower roles)
let AREA_CTX = {
  district_id: '',
  constituency_id: '',
  zone_id: '',
  cell_id: '',
  zonesList: []
};

let ACTIVE_TAB = 'dashboard';
const PANEL_RENDERERS = {};
let ACTIVE_CHARTS = [];

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function fmt(n) {
  if (n === undefined || n === null || isNaN(n)) return '0';
  return Math.round(Number(n)).toLocaleString('en-IN');
}
function pct(a, b) {
  if (!b) return 0;
  return Math.round((a / b) * 1000) / 10;
}
function hasPerm(permKey) {
  if (!CURRENT_USER) return false;
  if (CURRENT_USER.role_key === 'admin') return true;
  return Boolean(CURRENT_USER.role_permissions && CURRENT_USER.role_permissions[permKey]);
}

async function api(url, options = {}) {
  const cleanUrl = url.startsWith('/') ? url.slice(1) : url;
  const isFormData = options.body instanceof FormData;
  const headers = isFormData ? { ...(options.headers || {}) } : { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (AUTH_TOKEN) headers['Authorization'] = `Bearer ${AUTH_TOKEN}`;

  const res = await fetch(cleanUrl, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    AUTH_TOKEN = '';
    localStorage.removeItem('inld_auth_token');
    showLoginScreen();
    if (data.error) showToast(data.error);
    throw new Error(data.error || 'Session expired');
  }
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => t.classList.remove('show'), 3200);
}

function openModal(html, large = false) {
  const mb = document.getElementById('modalBody');
  mb.classList.toggle('lg', large);
  mb.innerHTML = html;
  document.getElementById('modalBg').classList.add('show');
}
function closeModal() {
  document.getElementById('modalBg').classList.remove('show');
  document.getElementById('modalBody').innerHTML = '';
}
document.getElementById('modalBg').addEventListener('click', (e) => {
  if (e.target.id === 'modalBg') closeModal();
});

function fileToBase64(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}

// Crop & compress photo to passport size (US-5.3 AC1)
function processPassportPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      return reject(new Error('Only JPG or PNG images are allowed'));
    }
    if (file.size > 2 * 1024 * 1024) {
      return reject(new Error('Photo must be under 2 MB'));
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const tw = 240, th = 300;
        canvas.width = tw; canvas.height = th;
        const ctx = canvas.getContext('2d');
        const scale = Math.max(tw / img.width, th / img.height);
        const w = img.width * scale, h = img.height * scale;
        ctx.drawImage(img, (tw - w) / 2, (th - h) / 2, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => reject(new Error('Invalid image file'));
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Watermark helper for all PDF exports (US-7.3 AC4, US-13.3 AC3)
function stampPdfWatermark(doc) {
  const totalPages = doc.internal.getNumberOfPages();
  const stamp = `Downloaded by ${CURRENT_USER?.name || 'User'} (${CURRENT_USER?.role_label || ''}) — ${new Date().toLocaleString('en-IN')}`;
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    const pw = doc.internal.pageSize.getWidth();
    const ph = doc.internal.pageSize.getHeight();
    doc.setFontSize(8);
    doc.setTextColor(145);
    doc.text(stamp, 14, ph - 7);
    doc.text(`Page ${i} of ${totalPages}`, pw - 30, ph - 7);
    doc.setTextColor(20);
  }
}

async function logExportAudit(format, mod, filters, rowCount) {
  try {
    await api('/api/audit-logs/export', { method: 'POST', body: JSON.stringify({ format, module: mod, filters, rowCount }) });
  } catch (_) {}
}

/* ============================= 30-MIN IDLE LOGOUT (US-1.3 AC5) ============================= */
let _idleTimer = null;
function resetIdleTimer() {
  clearTimeout(_idleTimer);
  if (!AUTH_TOKEN) return;
  _idleTimer = setTimeout(() => {
    showToast('Logged out due to 30 minutes of inactivity');
    handleLogout();
  }, 30 * 60 * 1000);
}
['click', 'keydown', 'mousemove', 'touchstart'].forEach(ev => window.addEventListener(ev, resetIdleTimer, { passive: true }));

/* ============================= AUTH FLOWS (US-1.2, US-1.3) ============================= */
function showLoginScreen() {
  document.getElementById('app').classList.add('hidden');
  document.getElementById('firstLoginScreen').classList.add('hidden');
  document.getElementById('loginScreen').classList.remove('hidden');
}
function showFirstLoginScreen() {
  document.getElementById('app').classList.add('hidden');
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('firstLoginScreen').classList.remove('hidden');
}
function showMainApp() {
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('firstLoginScreen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
}

function toggleForgotView(showForgot) {
  document.getElementById('loginForm').classList.toggle('hidden', showForgot);
  document.getElementById('forgotForm').classList.toggle('hidden', !showForgot);
}

async function handleLogin(e) {
  e.preventDefault();
  const identifier = document.getElementById('loginIdentifier').value.trim();
  const password = document.getElementById('loginPassword').value;
  try {
    const res = await fetch('api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password })
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Login failed'); return; }
    AUTH_TOKEN = data.token;
    localStorage.setItem('inld_auth_token', AUTH_TOKEN);
    CURRENT_USER = data.user;
    resetIdleTimer();
    if (data.mustChangePassword) {
      showFirstLoginScreen();
      showToast('Please set your permanent password to continue.');
      return;
    }
    await enterPortal();
  } catch (err) {
    showToast(err.message || 'Login failed');
  }
}

async function requestFirstLoginOtp() {
  try {
    const r = await api('/api/auth/request-otp', { method: 'POST', body: JSON.stringify({ purpose: 'first_login' }) });
    document.getElementById('flOtpHint').textContent = r.message + (r.devOtp ? ` (OTP: ${r.devOtp})` : '');
    showToast(r.message);
  } catch (err) { showToast(err.message); }
}

async function handleFirstLoginComplete(e) {
  e.preventDefault();
  const newPassword = document.getElementById('flNewPass').value;
  const confirmPass = document.getElementById('flConfirmPass').value;
  const otp = document.getElementById('flOtp').value.trim();
  if (newPassword !== confirmPass) { showToast('Passwords do not match'); return; }
  try {
    await api('/api/auth/first-login-complete', { method: 'POST', body: JSON.stringify({ newPassword, otp }) });
    showToast('Password updated! Entering portal...');
    await enterPortal();
  } catch (err) { showToast(err.message); }
}

async function requestForgotOtp() {
  const mobile = document.getElementById('fpMobile').value.trim();
  try {
    const res = await fetch('api/auth/forgot-password/request-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile })
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Could not send OTP'); return; }
    document.getElementById('fpOtpHint').textContent = data.message + (data.devOtp ? ` (OTP: ${data.devOtp})` : '');
    showToast(data.message);
  } catch (err) { showToast(err.message); }
}

async function handleForgotReset(e) {
  e.preventDefault();
  const mobile = document.getElementById('fpMobile').value.trim();
  const otp = document.getElementById('fpOtp').value.trim();
  const newPassword = document.getElementById('fpNewPass').value;
  try {
    const res = await fetch('api/auth/forgot-password/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mobile, otp, newPassword })
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Reset failed'); return; }
    showToast('Password updated! Please sign in.');
    toggleForgotView(false);
  } catch (err) { showToast(err.message); }
}

async function handleLogout() {
  try { if (AUTH_TOKEN) await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
  AUTH_TOKEN = '';
  CURRENT_USER = null;
  localStorage.removeItem('inld_auth_token');
  showLoginScreen();
}

/* ============================= PORTAL BOOTSTRAP & AREA CONTEXT ============================= */
async function enterPortal() {
  const data = await api('/api/bootstrap');
  BOOT = data;
  CURRENT_USER = data.user;

  // Apply top-right Admin profile with photo + top-left Settings menu for Admin
  document.getElementById('topUserName').textContent = CURRENT_USER.name;
  let areaBadge = CURRENT_USER.role_label;
  if (CURRENT_USER.booth_no) areaBadge += ` · Booth ${CURRENT_USER.booth_no}`;
  else if (CURRENT_USER.zone_name) areaBadge += ` · ${CURRENT_USER.zone_name}`;
  else if (CURRENT_USER.constituency_name) areaBadge += ` · ${CURRENT_USER.constituency_name}`;
  else if (CURRENT_USER.district_name) areaBadge += ` · ${CURRENT_USER.district_name}`;
  else if (CURRENT_USER.cell_name) areaBadge += ` · ${CURRENT_USER.cell_name}`;
  document.getElementById('topUserRole').textContent = areaBadge;

  const avatarWrap = document.getElementById('topAdminAvatarWrap');
  if (avatarWrap) {
    if (CURRENT_USER.photo) {
      avatarWrap.innerHTML = `<img src="${CURRENT_USER.photo}" class="top-admin-avatar" alt="User">`;
    } else {
      const initChar = (CURRENT_USER.name || 'A').trim().charAt(0).toUpperCase();
      avatarWrap.innerHTML = `<div class="top-admin-avatar">${esc(initChar)}</div>`;
    }
  }

  // Show top-left Settings dropdown when Admin / user has any Settings permission
  const hasAnySettings = hasPerm('users_manage') || hasPerm('master_settings') || hasPerm('import_manage') || hasPerm('audit_view');
  const setWrap = document.getElementById('topSettingsWrap');
  if (setWrap) setWrap.classList.toggle('hidden', !hasAnySettings);

  document.querySelectorAll('#navTabs button[data-perm]').forEach(btn => {
    btn.style.display = hasPerm(btn.dataset.perm) ? 'flex' : 'none';
  });
  // Hide empty menu group headings
  document.querySelectorAll('#navTabs .grp').forEach(grp => {
    let next = grp.nextElementSibling;
    let hasVisible = false;
    while (next && !next.classList.contains('grp')) {
      if (next.tagName === 'BUTTON' && next.style.display !== 'none') hasVisible = true;
      next = next.nextElementSibling;
    }
    grp.style.display = hasVisible ? 'block' : 'none';
  });

  // Pre-fill & lock top-bar area selector per user scope (3-level hierarchy: State, District, Constituency)
  AREA_CTX.district_id = CURRENT_USER.district_id ? String(CURRENT_USER.district_id) : '';
  AREA_CTX.constituency_id = CURRENT_USER.constituency_id ? String(CURRENT_USER.constituency_id) : '';
  AREA_CTX.zone_id = CURRENT_USER.zone_id ? String(CURRENT_USER.zone_id) : '';
  AREA_CTX.cell_id = AREA_CTX.cell_id || '';

  // For Admin on initial load, default to Fatehabad if it has booths so dashboard is immediately rich (user can switch to All Haryana anytime!)
  if (CURRENT_USER.role_key === 'admin' && !AREA_CTX.district_id) {
    AREA_CTX.district_id = '';
    AREA_CTX.constituency_id = '';
  }

  await populateTopAreaSelectors();
  showMainApp();
  await switchTab('dashboard');
}

async function populateTopAreaSelectors() {
  const distSel = document.getElementById('topDistrict');
  const constSel = document.getElementById('topConstituency');
  const zoneSel = document.getElementById('topZone');
  const cellSel = document.getElementById('topCell');

  const isState = CURRENT_USER.role_key === 'admin' || CURRENT_USER.role_scope === 'state';
  const isLockedDist = !isState && Boolean(CURRENT_USER.district_id);
  const isLockedConst = !isState && Boolean(CURRENT_USER.constituency_id);
  const isLockedZone = !isState && Boolean(CURRENT_USER.zone_id);

  distSel.innerHTML = (isLockedDist ? '' : '<option value="">All Districts (22)</option>') +
    BOOT.areas.districts.map(d => `<option value="${d.id}" ${String(d.id) === AREA_CTX.district_id ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
  distSel.disabled = isLockedDist;

  const filteredConsts = AREA_CTX.district_id
    ? BOOT.areas.constituencies.filter(c => String(c.district_id) === AREA_CTX.district_id)
    : BOOT.areas.constituencies;
  constSel.innerHTML = (isLockedConst ? '' : '<option value="">All Constituencies (90)</option>') +
    filteredConsts.map(c => `<option value="${c.id}" ${String(c.id) === AREA_CTX.constituency_id ? 'selected' : ''}>${c.ac_no ? c.ac_no + ' - ' : ''}${esc(c.name)}</option>`).join('');
  constSel.disabled = isLockedConst;

  if (AREA_CTX.constituency_id) {
    const zRes = await api(`/api/areas/zones?constituency_id=${AREA_CTX.constituency_id}`);
    AREA_CTX.zonesList = zRes.zones || [];
  } else {
    AREA_CTX.zonesList = [];
  }
  zoneSel.innerHTML = (isLockedZone ? '' : '<option value="">All Zones</option>') +
    AREA_CTX.zonesList.map(z => `<option value="${z.id}" ${String(z.id) === AREA_CTX.zone_id ? 'selected' : ''}>${esc(z.name)}</option>`).join('');
  zoneSel.disabled = isLockedZone;

  if (cellSel) {
    const activeCells = (BOOT.master.cells || []).filter(c => !c.is_hidden);
    cellSel.innerHTML = '<option value="">All Cells</option>' +
      activeCells.map(c => `<option value="${c.id}" ${String(c.id) === String(AREA_CTX.cell_id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  }
}

async function onTopDistrictChange(val) {
  AREA_CTX.district_id = val;
  AREA_CTX.constituency_id = '';
  AREA_CTX.zone_id = '';
  await populateTopAreaSelectors();
  await switchTab(ACTIVE_TAB);
}
async function onTopConstChange(val) {
  AREA_CTX.constituency_id = val;
  AREA_CTX.zone_id = '';
  await populateTopAreaSelectors();
  await switchTab(ACTIVE_TAB);
}
async function onTopZoneChange(val) {
  AREA_CTX.zone_id = val;
  await switchTab(ACTIVE_TAB);
}
async function onTopCellChange(val) {
  AREA_CTX.cell_id = val;
  // When user picks a specific Cell from top bar while on Dashboard or Workers, jump directly into 3-Level Cell Office Bearers view
  if (val && (ACTIVE_TAB === 'workers' || ACTIVE_TAB === 'cell_view')) {
    await switchTab('cell_view');
  } else {
    await switchTab(ACTIVE_TAB);
  }
}

/* ============================= NAVIGATION ============================= */
function toggleTopSettingsMenu(e) {
  e.stopPropagation();
  document.getElementById('topSettingsMenu')?.classList.toggle('hidden');
}
function openTopSettingTab(tab) {
  document.getElementById('topSettingsMenu')?.classList.add('hidden');
  switchTab(tab);
}
document.addEventListener('click', () => {
  document.getElementById('topSettingsMenu')?.classList.add('hidden');
});

document.getElementById('navTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tab]');
  if (!btn) return;
  document.getElementById('sidebar').classList.remove('open');
  switchTab(btn.dataset.tab);
});

async function switchTab(tab) {
  ACTIVE_TAB = tab;
  ACTIVE_CHARTS.forEach(c => { try { c.destroy(); } catch (_) {} });
  ACTIVE_CHARTS = [];
  document.querySelectorAll('#navTabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));

  const el = document.getElementById('content');
  el.innerHTML = '<div class="empty">Loading…</div>';

  const fn = PANEL_RENDERERS[tab];
  if (!fn) {
    el.innerHTML = '<div class="empty">Screen coming soon.</div>';
    return;
  }
  try {
    await fn(el);
  } catch (err) {
    console.error('Render tab error:', err);
    el.innerHTML = `<div class="card"><h3 style="color:var(--red)">Error</h3><p>${esc(err.message)}</p></div>`;
  }
}

/* ============================= EPIC 12: ROLE-SCOPED ANALYTICAL DASHBOARD ============================= */
PANEL_RENDERERS.dashboard = async function (el) {
  const qs = new URLSearchParams();
  if (AREA_CTX.district_id) qs.set('district_id', AREA_CTX.district_id);
  if (AREA_CTX.constituency_id) qs.set('constituency_id', AREA_CTX.constituency_id);
  if (AREA_CTX.zone_id) qs.set('zone_id', AREA_CTX.zone_id);
  if (AREA_CTX.cell_id) qs.set('cell_id', AREA_CTX.cell_id);

  const data = await api(`/api/dashboard?${qs.toString()}`);
  const c = data.counts;
  const isBooth = CURRENT_USER.role_scope === 'booth';

  // Update topbar counters
  document.getElementById('topStatBooths').textContent = fmt(c.booths);
  document.getElementById('topStatVoters').textContent = fmt(c.totalVoters);
  document.getElementById('topStatGreen').textContent = fmt(c.totalGreen);
  document.getElementById('topStatPeople').textContent = fmt(c.totalPeople);

  const greenPct = pct(c.totalGreen, c.totalVoters);
  const targetPctDone = pct(c.totalGreen, c.totalTarget);

  el.innerHTML = `
  <div class="section-head">
    <div>
      <h2>${isBooth ? `Booth ${CURRENT_USER.booth_no} Dashboard` : 'MY INLD — Dashboard'}</h2>
      <p>Digital Organisation &amp; Management System · ${CURRENT_USER.role_label} · Fixed target: ${data.settings.turnoutPct}% Poll · ${data.settings.targetPct}% of Total</p>
    </div>
    <div class="head-actions">
      ${AREA_CTX.cell_id && hasPerm('people_view') ? `<button class="btn sm gold" onclick="switchTab('cell_view')">❖ View Cell 3-Level Bearers →</button>` : ''}
      ${hasPerm('voters_view') ? `<button class="btn sm" onclick="switchTab('voters')">☰ Voter Marking →</button>` : ''}
      ${hasPerm('people_add') ? `<button class="btn sm gold" onclick="openPersonFormModal()">＋ Add Worker / OB</button>` : ''}
    </div>
  </div>

  <!-- Compact Dashboard Number Squares -->
  <div class="grid cols-kpi" style="margin-bottom:14px;">
    <div class="kpi clickable" onclick="openUnifiedPeople('office_bearer')">
      <div class="n">${fmt(c.officeBearers)}</div>
      <div class="l">Office Bearers</div>
    </div>
    <div class="kpi clickable" onclick="openUnifiedPeople('worker')">
      <div class="n">${fmt(c.workers)}</div>
      <div class="l">Workers</div>
    </div>
    <div class="kpi clickable" onclick="switchTab('voters')">
      <div class="n">${fmt(c.totalVoters)}</div>
      <div class="l">Total Voters (${fmt(c.booths)} booths)</div>
    </div>
    <div class="kpi clickable" onclick="switchTab('targetsheet')">
      <div class="n" style="color:var(--primary)">${fmt(c.totalGreen)} <span style="font-size:12px;color:var(--ink-soft)">/ ${fmt(c.totalTarget)}</span></div>
      <div class="l">Green vs 38% Target (${targetPctDone}%)</div>
      <div class="barbg"><div class="barfill" style="width:${Math.min(100, targetPctDone)}%; background:var(--primary)"></div></div>
    </div>
    ${!isBooth ? `
    <div class="kpi clickable" onclick="switchTab('targetsheet')">
      <div class="n" style="color:${c.totalShortfall > 0 ? 'var(--red)' : 'var(--primary)'}">${fmt(c.totalShortfall)}</div>
      <div class="l">Supporter Shortfall</div>
    </div>
    <div class="kpi clickable" onclick="switchTab('booths')">
      <div class="n" style="color:var(--amber)">${fmt(c.boothsWithoutWorker)}</div>
      <div class="l">No-Worker Booths</div>
    </div>
    <div class="kpi clickable" onclick="openTopSettingTab('users')">
      <div class="n" style="color:var(--amber)">${fmt(c.boothsWithoutAdmin)}</div>
      <div class="l">No-Admin Booths</div>
    </div>
    <div class="kpi clickable" onclick="switchTab('drilldown')">
      <div class="n">${c.districts} / ${c.constituencies}</div>
      <div class="l">Districts / Seats · ${c.zones} Zones</div>
    </div>` : ''}
  </div>

  <!-- Charts Row for Admin / District / Constituency -->
  ${!isBooth && CURRENT_USER.role_scope !== 'zone' ? `
  <div class="grid cols-3" style="margin-bottom:16px;">
    <div class="card">
      <h3 style="margin:0 0 10px; font-size:15px;">Green Marking % by Zone</h3>
      <canvas id="chartZoneGreen" height="190"></canvas>
    </div>
    <div class="card">
      <h3 style="margin:0 0 10px; font-size:15px;">Party Team by Category</h3>
      <canvas id="chartCategory" height="190"></canvas>
    </div>
    <div class="card">
      <h3 style="margin:0 0 10px; font-size:15px;">Party Team by Gender</h3>
      <canvas id="chartGender" height="190"></canvas>
    </div>
  </div>` : ''}

  <div class="grid cols-2">
    <!-- Left Column: Shortfall Booths (US-12.2) or Zone Progress -->
    <div class="card">
      <h3 style="margin:0 0 10px; font-size:16px;">${isBooth ? 'My Open Campaign Tasks' : 'Priority Shortfall Booths (Worst First)'}</h3>
      ${isBooth ? renderDashboardTasksHtml(data.tasks) : `
        <div class="table-wrap">
          <table>
            <thead><tr><th>Booth</th><th>Village</th><th>Zone</th><th>Target 38%</th><th>Green</th><th>Shortfall</th></tr></thead>
            <tbody>
              ${data.shortfallBooths.slice(0, 10).map(b => `
                <tr style="cursor:pointer" onclick="openBoothVoterList(${b.id}, ${b.booth_no})">
                  <td><b>${b.booth_no}</b></td>
                  <td>${esc(b.village_name || '—')}</td>
                  <td>${esc(b.zone_name || '—')}</td>
                  <td>${fmt(b.target38)}</td>
                  <td>${fmt(b.green)}</td>
                  <td><span class="badge red">${fmt(b.shortfall)}</span></td>
                </tr>
              `).join('') || '<tr><td colspan="6" class="empty">All booths are on target!</td></tr>'}
            </tbody>
          </table>
        </div>
      `}
    </div>

    <!-- Right Column: Zone Progress + Open Tasks / Recently Added -->
    <div class="card">
      <h3 style="margin:0 0 10px; font-size:16px;">${!isBooth ? 'Zone-wise Progress' : 'Booth Supporter Progress'}</h3>
      ${!isBooth ? `
        <div class="table-wrap" style="margin-bottom:16px;">
          <table>
            <thead><tr><th>Zone</th><th>Prabhari</th><th>Booths</th><th>Voters</th><th>Green</th><th>%</th></tr></thead>
            <tbody>
              ${data.zoneProgress.map(z => `
                <tr>
                  <td><b>${esc(z.name)}</b></td>
                  <td>${esc(z.prabhari || '—')}</td>
                  <td>${z.booths}</td>
                  <td>${fmt(z.total_voters)}</td>
                  <td>${fmt(z.green)}</td>
                  <td><span class="badge ${z.greenPct >= 38 ? 'green' : 'amber'}">${z.greenPct}%</span></td>
                </tr>
              `).join('') || '<tr><td colspan="6" class="empty">No zones configured yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      ` : `
        <p><b>Target to win (38%):</b> ${fmt(c.totalTarget)} voters</p>
        <p><b>Confirmed Green Supporters:</b> ${fmt(c.totalGreen)} (${greenPct}% of total)</p>
        <p><b>Remaining Shortfall:</b> <span style="color:${c.totalShortfall > 0 ? 'var(--red)' : 'var(--primary)'}; font-weight:700;">${fmt(c.totalShortfall)}</span></p>
        <button class="btn" style="margin-top:8px;" onclick="switchTab('voters')">Start Green Marking →</button>
      `}

      ${CURRENT_USER.role_key === 'admin' && data.recentlyAdded.length ? `
        <h3 style="margin:14px 0 8px; font-size:14.5px;">Recently Added People (All Levels)</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Type</th><th>Seat</th><th>Added By</th></tr></thead>
            <tbody>
              ${data.recentlyAdded.map(p => `
                <tr>
                  <td><b>${esc(p.name)}</b></td>
                  <td><span class="badge ${p.person_type === 'office_bearer' ? 'gold' : 'gray'}">${p.post_name || 'Worker'}</span></td>
                  <td>${esc(p.constituency_name || '—')}</td>
                  <td>${esc(p.created_by_name || '—')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}
    </div>
  </div>
  `;

  // Render Chart.js charts
  if (window.Chart && !isBooth && CURRENT_USER.role_scope !== 'zone') {
    const zEl = document.getElementById('chartZoneGreen');
    if (zEl && data.charts.greenByZone.length) {
      ACTIVE_CHARTS.push(new Chart(zEl, {
        type: 'bar',
        data: {
          labels: data.charts.greenByZone.map(z => z.label.slice(0, 12)),
          datasets: [{ label: 'Green %', data: data.charts.greenByZone.map(z => z.pct), backgroundColor: '#0B5D2E', borderRadius: 5 }]
        },
        options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, max: 50 } } }
      }));
    }
    const catEl = document.getElementById('chartCategory');
    if (catEl && data.charts.byCategory.length) {
      ACTIVE_CHARTS.push(new Chart(catEl, {
        type: 'doughnut',
        data: {
          labels: data.charts.byCategory.map(x => x.label),
          datasets: [{ data: data.charts.byCategory.map(x => x.count), backgroundColor: ['#0B5D2E', '#E29B2B', '#2563EB', '#D97706', '#7C3AED', '#9CA3AF'] }]
        },
        options: { plugins: { legend: { position: 'bottom', labels: { boxWidth: 11, font: { size: 11 } } } } }
      }));
    }
    const genEl = document.getElementById('chartGender');
    if (genEl && data.charts.byGender.length) {
      ACTIVE_CHARTS.push(new Chart(genEl, {
        type: 'pie',
        data: {
          labels: data.charts.byGender.map(x => x.label),
          datasets: [{ data: data.charts.byGender.map(x => x.count), backgroundColor: ['#0B5D2E', '#E29B2B', '#6B7280'] }]
        },
        options: { plugins: { legend: { position: 'bottom', labels: { boxWidth: 11, font: { size: 11 } } } } }
      }));
    }
  }
};

function renderDashboardTasksHtml(tasks) {
  if (!tasks || !tasks.length) return '<div class="empty">No campaign tasks assigned yet.</div>';
  const today = new Date().toISOString().slice(0, 10);
  return tasks.map(t => {
    const due = t.due_date ? new Date(t.due_date).toISOString().slice(0, 10) : '';
    const overdue = t.status !== 'Done' && due && due < today;
    return `
      <div style="border:1px solid ${overdue ? 'var(--red)' : 'var(--line)'}; border-radius:8px; padding:11px; margin-bottom:9px; background:${overdue ? 'var(--red-soft)' : '#fff'};">
        <div style="display:flex; justify-content:space-between; gap:8px; align-items:center;">
          <b>${esc(t.title)}</b>
          <span class="badge ${t.status === 'Done' ? 'green' : overdue ? 'red' : 'amber'}">${overdue ? 'Overdue' : esc(t.status)}</span>
        </div>
        <div class="hint">${esc(t.details || '')} · Due: <b>${due || '—'}</b></div>
        ${t.status !== 'Done' && hasPerm('campaign_done') ? `<button class="btn sm green" style="margin-top:8px;" onclick="openCompleteTaskModal('${t.id}')">✓ Mark Done</button>` : ''}
      </div>
    `;
  }).join('');
}

/* ============================= EPIC 7 (US-7.1): AREA DRILL-DOWN ============================= */
let DRILL_STACK = [];
PANEL_RENDERERS.drilldown = async function (el) {
  if (!DRILL_STACK.length) {
    const startLevel = CURRENT_USER.role_scope === 'district' ? 'constituencies'
      : CURRENT_USER.role_scope === 'constituency' ? 'zones'
      : CURRENT_USER.role_scope === 'zone' ? 'villages'
      : CURRENT_USER.role_scope === 'booth' ? 'booths' : 'districts';
    DRILL_STACK = [{ level: startLevel, parentId: null, label: 'Haryana' }];
  }
  const cur = DRILL_STACK[DRILL_STACK.length - 1];
  const qs = new URLSearchParams({ level: cur.level });
  if (cur.parentId) qs.set('parent_id', cur.parentId);
  const res = await api(`/api/areas/drilldown?${qs.toString()}`);

  const nextLevelMap = { districts: 'constituencies', constituencies: 'zones', zones: 'villages', villages: 'booths' };
  const nextLvl = nextLevelMap[cur.level];

  el.innerHTML = `
  <div class="section-head">
    <div>
      <h2>Area Drill-Down</h2>
      <p>Click any area to drill from State → District → Constituency → Zone → Village → Booth.</p>
    </div>
  </div>
  <div class="card" style="margin-bottom:14px; padding:11px 16px;">
    <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
      ${DRILL_STACK.map((s, idx) => `
        <button class="btn sm ${idx === DRILL_STACK.length - 1 ? '' : 'outline'}" onclick="jumpDrill(${idx})">${esc(s.label)}</button>
        ${idx < DRILL_STACK.length - 1 ? '<span>/</span>' : ''}
      `).join('')}
    </div>
  </div>
  <div class="drill-grid">
    ${res.items.map(it => `
      <div class="drill-card" onclick="${nextLvl ? `pushDrill('${nextLvl}', ${it.id}, '${esc(it.name).replace(/'/g, "\\'")}')` : `openBoothPeople(${it.id})`}">
        <h4>${esc(it.name)}</h4>
        <div class="drill-metrics">
          <div>Office Bearers: <b>${fmt(it.office_bearers)}</b></div>
          <div>Workers: <b>${fmt(it.workers)}</b></div>
          <div>Voters: <b>${fmt(it.total_voters)}</b></div>
          <div>Green: <b style="color:var(--primary)">${fmt(it.green_count)}</b></div>
          <div>38% Target: <b>${fmt(it.target)}</b></div>
          <div>Shortfall: <b style="color:${it.shortfall > 0 ? 'var(--red)' : 'var(--primary)'}">${fmt(it.shortfall)}</b></div>
        </div>
      </div>
    `).join('') || '<div class="empty">No sub-areas found here.</div>'}
  </div>
  `;
};
function pushDrill(level, parentId, label) {
  DRILL_STACK.push({ level, parentId, label });
  switchTab('drilldown');
}
function jumpDrill(idx) {
  DRILL_STACK = DRILL_STACK.slice(0, idx + 1);
  switchTab('drilldown');
}
function openBoothPeople(boothId) {
  PEOPLE_FILTERS.booth_id = String(boothId);
  switchTab('workers');
}

/* ============================= INIT ============================= */
(async function init() {
  if (!AUTH_TOKEN) {
    showLoginScreen();
    return;
  }
  try {
    const me = await api('/api/auth/me');
    CURRENT_USER = me.user;
    resetIdleTimer();
    if (me.mustChangePassword) {
      showFirstLoginScreen();
      return;
    }
    await enterPortal();
  } catch (_) {
    showLoginScreen();
  }
})();
