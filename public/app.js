/* ============================= API & AUTH STATE ============================= */
let AUTH_TOKEN = localStorage.getItem('cm_auth_token') || '';
let CURRENT_USER = null;

let DB = {
  meta: { state: 'Haryana', district: 'Fatehabad', constituency: 'Fatehabad', constNo: '40' },
  zones: [],
  villages: [],
  booths: [],
  workers: [],
  campaign: [],
  maps: { constituency: null, villages: {} },
  users: [],
  voterSummary: { totalImported: 0, totalGreenVoters: 0 }
};

let CURRENT_VOTERS_PAGE = {
  voters: [],
  total: 0,
  page: 1,
  pageSize: 50,
  pages: 1,
  contextTotal: 0,
  contextGreen: 0,
  loading: false
};

let SELECTED_VOTER_IDS = new Set();

async function api(url, options = {}) {
  const cleanUrl = url.startsWith('/') ? url.slice(1) : url;
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (AUTH_TOKEN) headers['Authorization'] = `Bearer ${AUTH_TOKEN}`;
  const res = await fetch(cleanUrl, { ...options, headers });
  if (res.status === 401) {
    showLoginScreen();
    throw new Error('Unauthorized');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => t.classList.remove('show'), 2600);
}

function openModal(html) {
  document.getElementById('modalBody').innerHTML = html;
  document.getElementById('modalBg').classList.add('show');
}
function closeModal() {
  document.getElementById('modalBg').classList.remove('show');
  document.getElementById('modalBody').innerHTML = '';
}
document.getElementById('modalBg').addEventListener('click', (e) => {
  if (e.target.id === 'modalBg') closeModal();
});

/* ============================= AUTHENTICATION ============================= */
function showLoginScreen() {
  document.getElementById('loginScreen').classList.remove('hidden');
}
function hideLoginScreen() {
  document.getElementById('loginScreen').classList.add('hidden');
}
function fillDemoLogin(u, p) {
  document.getElementById('loginUsername').value = u;
  document.getElementById('loginPassword').value = p;
}

async function handleLogin(e) {
  e.preventDefault();
  const username = document.getElementById('loginUsername').value.trim();
  const password = document.getElementById('loginPassword').value;
  try {
    const res = await fetch('api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Login failed');
      return;
    }
    AUTH_TOKEN = data.token;
    localStorage.setItem('cm_auth_token', AUTH_TOKEN);
    CURRENT_USER = data.user;
    applyRoleRestrictions();
    hideLoginScreen();
    await loadAll();
    showToast(`Welcome, ${CURRENT_USER.name}`);
  } catch (err) {
    showToast(err.message || 'Could not sign in');
  }
}

async function handleLogout() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch (_) {}
  AUTH_TOKEN = '';
  CURRENT_USER = null;
  localStorage.removeItem('cm_auth_token');
  showLoginScreen();
}

function roleLabel(role) {
  if (role === 'admin') return 'Chief Election Admin';
  if (role === 'zone_parbhari') return 'Zone Parbhari';
  if (role === 'booth_worker') return 'Booth Karyakarta';
  return role;
}

function applyRoleRestrictions() {
  if (!CURRENT_USER) return;
  document.getElementById('sidebarUserName').textContent = CURRENT_USER.name;
  let rText = roleLabel(CURRENT_USER.role);
  if (CURRENT_USER.assignedZone) rText += ` · ${CURRENT_USER.assignedZone}`;
  if (CURRENT_USER.assignedBooth) rText += ` · Booth ${CURRENT_USER.assignedBooth}`;
  document.getElementById('sidebarUserRole').textContent = rText;

  const usersBtn = document.getElementById('navUsersBtn');
  if (usersBtn) {
    usersBtn.style.display = CURRENT_USER.role === 'admin' ? 'flex' : 'none';
  }
  if (CURRENT_USER.assignedBooth && !VOTER_FILTER.boothNo) {
    VOTER_FILTER.boothNo = String(CURRENT_USER.assignedBooth);
  }
  if (CURRENT_USER.assignedZone && !BOOTH_FILTER.zone) {
    BOOTH_FILTER.zone = CURRENT_USER.assignedZone;
  }
}

/* ============================= LOAD & REFRESH ============================= */
async function loadAll() {
  const data = await api('/api/bootstrap');
  DB.meta = data.meta || DB.meta;
  DB.zones = data.zones || [];
  DB.villages = data.villages || [];
  DB.booths = data.booths || [];
  DB.workers = data.workers || [];
  DB.campaign = data.campaign || [];
  DB.maps = data.maps || { constituency: null, villages: {} };
  DB.voterSummary = data.voterSummary || { totalImported: 0, totalGreenVoters: 0 };

  if (CURRENT_USER && CURRENT_USER.role === 'admin') {
    try {
      const uRes = await api('/api/users');
      DB.users = uRes.users || [];
    } catch (_) {}
  }

  refreshTopbar();
  if (ACTIVE_TAB === 'voters') {
    await fetchVotersPage();
  } else {
    renderContent();
  }
}

/* ============================= HELPERS ============================= */
function fmt(n) {
  if (n === undefined || n === null || isNaN(n)) return '0';
  return Math.round(n).toLocaleString('en-IN');
}
function pct(a, b) {
  if (!b) return 0;
  return Math.round((a / b) * 1000) / 10;
}
function boothLabel(b) {
  return `${b.boothNo} — ${b.village}`;
}
function totalGreenAcrossBooths() {
  return DB.booths.reduce((s, b) => s + (b.green || 0), 0);
}
function totalVotersAcrossBooths() {
  return DB.booths.reduce((s, b) => s + (b.totalVoters || 0), 0);
}
function fileToBase64(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}
function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* ============================= TOPBAR & NAVIGATION ============================= */
function refreshTopbar() {
  document.getElementById('crumbState').value = DB.meta.state || '';
  document.getElementById('crumbDistrict').value = DB.meta.district || '';
  document.getElementById('crumbConst').value = DB.meta.constituency || '';
  document.getElementById('sidebarConstituency').textContent = (DB.meta.constituency || 'CONSTITUENCY').toUpperCase();
  document.getElementById('topBooths').textContent = fmt(DB.booths.length);
  document.getElementById('topVoters').textContent = fmt(totalVotersAcrossBooths());
  document.getElementById('topGreen').textContent = fmt(totalGreenAcrossBooths());
  document.getElementById('topWorkers').textContent = fmt(DB.workers.length);
}

['crumbState', 'crumbDistrict', 'crumbConst'].forEach(id => {
  document.getElementById(id).addEventListener('change', async (e) => {
    const map = { crumbState: 'state', crumbDistrict: 'district', crumbConst: 'constituency' };
    DB.meta[map[id]] = e.target.value;
    await api('/api/meta', { method: 'PUT', body: JSON.stringify(DB.meta) });
    refreshTopbar();
    showToast('Constituency saved');
  });
});

const PANEL_RENDERERS = {};
let ACTIVE_TAB = 'dashboard';

document.getElementById('navTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tab]');
  if (!btn) return;
  switchTab(btn.dataset.tab);
});

async function switchTab(tab) {
  ACTIVE_TAB = tab;
  document.querySelectorAll('#navTabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  if (tab === 'voters') {
    await fetchVotersPage();
  } else if (tab === 'greensheet' && GREEN_SHEET_BOOTH) {
    await loadGreenSheetBoothVoters(GREEN_SHEET_BOOTH);
  } else {
    renderContent();
  }
}

function renderContent() {
  const el = document.getElementById('content');
  const fn = PANEL_RENDERERS[ACTIVE_TAB];
  el.innerHTML = fn ? fn() : '<div class="empty">Not built yet.</div>';
  const post = PANEL_RENDERERS[ACTIVE_TAB + '_after'];
  if (post) post();
  refreshTopbar();
}

/* ============================= DASHBOARD ============================= */
PANEL_RENDERERS.dashboard = function () {
  const totalVoters = totalVotersAcrossBooths();
  const totalGreen = totalGreenAcrossBooths();
  const shortfallTarget = DB.booths.reduce((s, b) => s + (b.target38 || 0), 0);
  const shortfall = Math.max(0, shortfallTarget - totalGreen);
  const zoneRows = DB.zones.map(z => {
    const bs = DB.booths.filter(b => b.zone === z.name);
    const tv = bs.reduce((s, b) => s + (b.totalVoters || 0), 0);
    const g = bs.reduce((s, b) => s + (b.green || 0), 0);
    return { name: z.name, parbhari: z.parbhari, booths: bs.length, tv, g };
  }).sort((a, b) => b.tv - a.tv);

  return `
  <div class="section-head">
    <div><h2>Dashboard</h2><p>Live overview of ${esc(DB.meta.constituency || 'your constituency')} — ${DB.villages.length} villages, ${DB.booths.length} booths, ${fmt(DB.voterSummary.totalImported)} individual voter records loaded.</p></div>
    <div class="head-actions">
      <button class="btn outline" onclick="switchTab('comparison')">Comparison Sheet</button>
      <button class="btn gold" onclick="switchTab('voters')">Open Voter List →</button>
    </div>
  </div>

  <div class="grid cols-4" style="margin-bottom:16px;">
    <div class="kpi"><div class="n">${fmt(totalVoters)}</div><div class="l">Total constituency voters</div></div>
    <div class="kpi"><div class="n" style="color:var(--green)">${fmt(totalGreen)}</div><div class="l">Green marked (supporters)</div>
      <div class="barbg"><div class="barfill" style="width:${Math.min(100, pct(totalGreen, totalVoters))}%; background:var(--green)"></div></div></div>
    <div class="kpi"><div class="n" style="color:var(--marigold)">${fmt(shortfallTarget)}</div><div class="l">38% win target votes</div></div>
    <div class="kpi"><div class="n" style="color:${shortfall > 0 ? 'var(--red)' : 'var(--green)'}">${fmt(shortfall)}</div><div class="l">Shortfall vs target</div></div>
  </div>

  <div class="grid cols-2">
    <div class="card">
      <h3 style="margin-top:0;font-size:16px;">Zone-wise progress</h3>
      <div class="table-wrap">
        <table><thead><tr><th>Zone</th><th>Parbhari</th><th>Booths</th><th>Voters</th><th>Green</th><th>%</th></tr></thead>
        <tbody>
        ${zoneRows.length ? zoneRows.map(z => `
          <tr><td><b>${esc(z.name)}</b></td><td>${esc(z.parbhari || '—')}</td><td>${z.booths}</td><td>${fmt(z.tv)}</td><td>${fmt(z.g)}</td>
          <td><span class="badge ${pct(z.g, z.tv) >= 38 ? 'green' : 'marigold'}">${pct(z.g, z.tv)}%</span></td></tr>
        `).join('') : '<tr><td colspan="6" class="empty">No zones yet — add one in Villages &amp; Zones.</td></tr>'}
        </tbody></table>
      </div>
    </div>
    <div class="card">
      <h3 style="margin-top:0;font-size:16px;">Quick actions</h3>
      <div style="display:flex; flex-direction:column; gap:8px;">
        <button class="btn outline" onclick="switchTab('booths')">＋ Add or Import Booths</button>
        <button class="btn outline" onclick="switchTab('villages')">＋ Manage Villages &amp; Zones</button>
        <button class="btn outline" onclick="switchTab('workers')">＋ Manage Karyakartas / Workers</button>
        <button class="btn outline" onclick="switchTab('comparison')">⇩ Export Comparison Sheet (Excel / PDF)</button>
        <button class="btn outline" onclick="switchTab('greensheet')">⇩ Export Green Mark Sheet (PDF)</button>
      </div>
      <h3 style="font-size:14px; margin:18px 0 8px;">Top booths by green supporters</h3>
      <div class="table-wrap">
        <table><thead><tr><th>Booth</th><th>Green</th><th>Target 38%</th></tr></thead><tbody>
        ${DB.booths.slice().sort((a, b) => (b.green || 0) - (a.green || 0)).slice(0, 5).map(b => `
          <tr><td>${b.boothNo} — ${esc(b.village)}</td><td style="font-weight:600;color:var(--green)">${fmt(b.green)}</td><td>${fmt(b.target38)}</td></tr>
        `).join('') || '<tr><td class="empty">No booths yet.</td></tr>'}
        </tbody></table>
      </div>
    </div>
  </div>
  `;
};

/* ============================= SETUP PANEL ============================= */
PANEL_RENDERERS.setup = function () {
  return `
  <div class="section-head">
    <div><h2>State / District / Constituency</h2><p>Set the top of your hierarchy once — it appears on every sheet, ID card, and export.</p></div>
  </div>
  <div class="card" style="max-width:640px;">
    <div class="row">
      <div class="field"><label>State</label><input type="text" id="setupState" value="${esc(DB.meta.state || '')}"></div>
      <div class="field"><label>District</label><input type="text" id="setupDistrict" value="${esc(DB.meta.district || '')}"></div>
    </div>
    <div class="field"><label>Constituency / Vidhan Sabha Seat</label><input type="text" id="setupConst" value="${esc(DB.meta.constituency || '')}"></div>
    <div class="field"><label>Constituency number (optional)</label><input type="text" id="setupConstNo" value="${esc(DB.meta.constNo || '')}"></div>
    <button class="btn gold" onclick="saveSetupMeta()">Save Details</button>
  </div>

  <div class="card" style="margin-top:16px;">
    <h3 style="margin-top:0; font-size:16px;">Database &amp; Structure Summary</h3>
    <div class="grid cols-4">
      <div class="kpi"><div class="n">${DB.zones.length}</div><div class="l">Zones</div></div>
      <div class="kpi"><div class="n">${DB.villages.length}</div><div class="l">Villages</div></div>
      <div class="kpi"><div class="n">${DB.booths.length}</div><div class="l">Booths</div></div>
      <div class="kpi"><div class="n">${DB.workers.length}</div><div class="l">Workers</div></div>
    </div>
    <p class="hint" style="margin-top:12px;">All records are persisted in your local SQLite database (<code>data/constituency.db</code>).</p>
  </div>
  `;
};

async function saveSetupMeta() {
  DB.meta.state = document.getElementById('setupState').value.trim();
  DB.meta.district = document.getElementById('setupDistrict').value.trim();
  DB.meta.constituency = document.getElementById('setupConst').value.trim();
  DB.meta.constNo = document.getElementById('setupConstNo').value.trim();
  await api('/api/meta', { method: 'PUT', body: JSON.stringify(DB.meta) });
  refreshTopbar();
  showToast('Constituency details saved');
}

/* ============================= VILLAGES & ZONES ============================= */
let VIL_TAB = 'villages';
let VIL_SEARCH = '';

PANEL_RENDERERS.villages = function () {
  return `
  <div class="section-head">
    <div><h2>Villages &amp; Zones</h2><p>Group villages into zones and assign a Zone Parbhari (in-charge) to each.</p></div>
    <div class="head-actions">
      <button class="btn outline" onclick="openZoneModal()">＋ Add Zone</button>
      <button class="btn gold" onclick="openVillageModal()">＋ Add Village</button>
    </div>
  </div>

  <div class="tabbar">
    <button class="${VIL_TAB === 'villages' ? 'active' : ''}" onclick="setVilTab('villages')">Villages (${DB.villages.length})</button>
    <button class="${VIL_TAB === 'zones' ? 'active' : ''}" onclick="setVilTab('zones')">Zones (${DB.zones.length})</button>
  </div>

  ${VIL_TAB === 'villages' ? renderVillagesTable() : renderZonesTable()}
  `;
};
function setVilTab(t) { VIL_TAB = t; renderContent(); }

function renderVillagesTable() {
  if (!DB.villages.length) return `<div class="empty"><div class="big">⌂</div>No villages yet. Add your first village.</div>`;
  const filtered = DB.villages.filter(v => !VIL_SEARCH || v.name.toLowerCase().includes(VIL_SEARCH.toLowerCase()) || (v.zone || '').toLowerCase().includes(VIL_SEARCH.toLowerCase()));
  return `
  <div class="search-row">
    <input type="text" placeholder="Search village or zone…" value="${esc(VIL_SEARCH)}" oninput="VIL_SEARCH=this.value; renderContent();">
    <span class="hint" style="margin-left:auto;">Showing ${filtered.length} of ${DB.villages.length} villages</span>
  </div>
  <div class="card">
    <div class="table-wrap"><table>
      <thead><tr><th>Village</th><th>Zone</th><th>Booths</th><th>Voters</th><th>Green</th><th></th></tr></thead>
      <tbody>
      ${filtered.map(v => {
        const bs = DB.booths.filter(b => b.village === v.name);
        const tv = bs.reduce((s, b) => s + (b.totalVoters || 0), 0);
        const g = bs.reduce((s, b) => s + (b.green || 0), 0);
        return `<tr>
          <td><b>${esc(v.name)}</b></td>
          <td>${v.zone ? `<span class="badge marigold">${esc(v.zone)}</span>` : '<span class="badge gray">Unassigned</span>'}</td>
          <td>${bs.length}</td><td>${fmt(tv)}</td><td>${fmt(g)}</td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="icon-btn" title="Edit" onclick="openVillageModal('${v.id}')">✎</button>
            <button class="icon-btn" title="Delete" onclick="deleteVillage('${v.id}')">🗑</button>
          </td>
        </tr>`;
      }).join('')}
      </tbody>
    </table></div>
  </div>`;
}

function renderZonesTable() {
  if (!DB.zones.length) return `<div class="empty"><div class="big">⚑</div>No zones yet. Add your first zone.</div>`;
  return `
  <div class="card">
    <div class="table-wrap"><table>
      <thead><tr><th>Zone</th><th>Parbhari (In-charge)</th><th>Mobile</th><th>Villages</th><th>Booths</th><th>Total Voters</th><th></th></tr></thead>
      <tbody>
      ${DB.zones.map(z => {
        const vs = DB.villages.filter(v => v.zone === z.name);
        const bs = DB.booths.filter(b => b.zone === z.name);
        const tv = bs.reduce((s, b) => s + (b.totalVoters || 0), 0);
        return `<tr>
          <td><b>${esc(z.name)}</b></td>
          <td>${z.parbhari ? esc(z.parbhari) : '<span class="badge gray">Not assigned</span>'}</td>
          <td>${esc(z.mobile || '—')}</td>
          <td>${vs.length}</td><td>${bs.length}</td><td>${fmt(tv)}</td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="icon-btn" title="Edit" onclick="openZoneModal('${z.id}')">✎</button>
            <button class="icon-btn" title="Delete" onclick="deleteZone('${z.id}')">🗑</button>
          </td>
        </tr>`;
      }).join('')}
      </tbody>
    </table></div>
  </div>`;
}

function openZoneModal(id) {
  const z = id ? DB.zones.find(x => x.id === id) : null;
  openModal(`
    <h3>${z ? 'Edit' : 'Add'} Zone</h3>
    <div class="field"><label>Zone name</label><input type="text" id="mZoneName" value="${esc(z ? z.name : '')}"></div>
    <div class="field"><label>Parbhari (In-charge) name</label><input type="text" id="mZoneParbhari" value="${esc(z ? z.parbhari || '' : '')}"></div>
    <div class="field"><label>Mobile</label><input type="tel" id="mZoneMobile" value="${esc(z ? z.mobile || '' : '')}"></div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn gold" onclick="saveZone(${z ? `'${z.id}'` : 'null'})">Save</button>
    </div>
  `);
}
async function saveZone(id) {
  const name = document.getElementById('mZoneName').value.trim();
  const parbhari = document.getElementById('mZoneParbhari').value.trim();
  const mobile = document.getElementById('mZoneMobile').value.trim();
  if (!name) { showToast('Zone name is required'); return; }
  try {
    if (id) {
      await api(`/api/zones/${id}`, { method: 'PUT', body: JSON.stringify({ name, parbhari, mobile }) });
    } else {
      await api('/api/zones', { method: 'POST', body: JSON.stringify({ name, parbhari, mobile }) });
    }
    closeModal();
    await loadAll();
    showToast('Zone saved');
  } catch (err) {
    showToast(err.message);
  }
}
async function deleteZone(id) {
  const z = DB.zones.find(x => x.id === id);
  if (!confirm(`Delete zone "${z.name}"? Villages will become unassigned.`)) return;
  await api(`/api/zones/${id}`, { method: 'DELETE' });
  await loadAll();
  showToast('Zone deleted');
}

function openVillageModal(id) {
  const v = id ? DB.villages.find(x => x.id === id) : null;
  const zoneOpts = ['<option value="">— none —</option>'].concat(
    DB.zones.map(z => `<option value="${esc(z.name)}" ${v && v.zone === z.name ? 'selected' : ''}>${esc(z.name)}</option>`)
  ).join('');
  openModal(`
    <h3>${v ? 'Edit' : 'Add'} Village</h3>
    <div class="field"><label>Village name</label><input type="text" id="mVilName" value="${esc(v ? v.name : '')}"></div>
    <div class="field"><label>Zone</label><select id="mVilZone">${zoneOpts}</select></div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn gold" onclick="saveVillage(${v ? `'${v.id}'` : 'null'})">Save</button>
    </div>
  `);
}
async function saveVillage(id) {
  const name = document.getElementById('mVilName').value.trim();
  const zone = document.getElementById('mVilZone').value;
  if (!name) { showToast('Village name is required'); return; }
  try {
    if (id) {
      await api(`/api/villages/${id}`, { method: 'PUT', body: JSON.stringify({ name, zone }) });
    } else {
      await api('/api/villages', { method: 'POST', body: JSON.stringify({ name, zone }) });
    }
    closeModal();
    await loadAll();
    showToast('Village saved');
  } catch (err) {
    showToast(err.message);
  }
}
async function deleteVillage(id) {
  const v = DB.villages.find(x => x.id === id);
  if (!confirm(`Delete village "${v.name}"? Its booths will remain.`)) return;
  await api(`/api/villages/${id}`, { method: 'DELETE' });
  await loadAll();
  showToast('Village deleted');
}

/* ============================= BOOTHS ============================= */
let BOOTH_FILTER = { village: '', zone: '', q: '' };
PANEL_RENDERERS.booths = function () {
  const villageOpts = ['<option value="">All villages</option>'].concat(
    DB.villages.map(v => `<option value="${esc(v.name)}" ${BOOTH_FILTER.village === v.name ? 'selected' : ''}>${esc(v.name)}</option>`)
  ).join('');
  const zoneOpts = ['<option value="">All zones</option>'].concat(
    DB.zones.map(z => `<option value="${esc(z.name)}" ${BOOTH_FILTER.zone === z.name ? 'selected' : ''}>${esc(z.name)}</option>`)
  ).join('');

  let rows = DB.booths.slice();
  if (BOOTH_FILTER.village) rows = rows.filter(b => b.village === BOOTH_FILTER.village);
  if (BOOTH_FILTER.zone) rows = rows.filter(b => b.zone === BOOTH_FILTER.zone);
  if (BOOTH_FILTER.q) {
    const q = BOOTH_FILTER.q.toLowerCase();
    rows = rows.filter(b =>
      (b.boothIncharge || '').toLowerCase().includes(q) ||
      String(b.boothNo).includes(BOOTH_FILTER.q) ||
      (b.village || '').toLowerCase().includes(q)
    );
  }
  rows.sort((a, b) => a.boothNo - b.boothNo);

  return `
  <div class="section-head">
    <div><h2>Booths</h2><p>Every polling booth with its village, Booth Parbhari (in-charge) and voter targets.</p></div>
    <div class="head-actions">
      <button class="btn outline" onclick="exportBoothsExcel()">⇩ Export Excel</button>
      <button class="btn outline" onclick="document.getElementById('boothFileInput').click()">⇪ Import Excel / CSV</button>
      <input type="file" id="boothFileInput" accept=".xlsx,.xls,.csv" style="display:none" onchange="handleBoothImport(event)">
      <button class="btn gold" onclick="openBoothModal()">＋ Add Booth</button>
    </div>
  </div>

  <div class="search-row">
    <input type="text" placeholder="Search booth no. / village / incharge" value="${esc(BOOTH_FILTER.q)}" oninput="BOOTH_FILTER.q=this.value; renderContent();">
    <select onchange="BOOTH_FILTER.village=this.value; renderContent();">${villageOpts}</select>
    <select onchange="BOOTH_FILTER.zone=this.value; renderContent();">${zoneOpts}</select>
    <span style="margin-left:auto; align-self:center;" class="hint">${rows.length} of ${DB.booths.length} booths</span>
  </div>

  <div class="card">
    <div class="table-wrap"><table>
      <thead><tr>
        <th>Booth</th><th>Village</th><th>Zone</th><th>Total voters</th><th>Target 38%</th>
        <th>Green</th><th>Booth Parbhari</th><th>Mobile</th><th></th>
      </tr></thead>
      <tbody>
      ${rows.length ? rows.map(b => {
        const greenNow = b.green || 0;
        const short = (b.target38 || 0) - greenNow;
        return `<tr>
          <td><b>${b.boothNo}</b></td>
          <td>${esc(b.village)}</td>
          <td>${b.zone ? `<span class="badge marigold">${esc(b.zone)}</span>` : '—'}</td>
          <td>${fmt(b.totalVoters)}</td>
          <td>${fmt(b.target38)}</td>
          <td><span class="badge ${short <= 0 ? 'green' : 'red'}">${fmt(greenNow)}</span></td>
          <td>${esc(b.boothIncharge || '—')}</td>
          <td>${esc(b.mobile || '—')}</td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="icon-btn" title="Open Voters" onclick="VOTER_FILTER.boothNo='${b.boothNo}'; switchTab('voters')">☰</button>
            <button class="icon-btn" title="Edit" onclick="openBoothModal('${b.id}')">✎</button>
            <button class="icon-btn" title="Delete" onclick="deleteBooth('${b.id}')">🗑</button>
          </td>
        </tr>`;
      }).join('') : '<tr><td colspan="9" class="empty">No booths match.</td></tr>'}
      </tbody>
    </table></div>
  </div>`;
};

function openBoothModal(id) {
  const b = id ? DB.booths.find(x => x.id === id) : null;
  const villageOpts = ['<option value="">— select —</option>'].concat(
    DB.villages.map(v => `<option value="${esc(v.name)}" ${b && b.village === v.name ? 'selected' : ''}>${esc(v.name)}</option>`)
  ).join('');
  openModal(`
    <h3>${b ? 'Edit' : 'Add'} Booth</h3>
    <div class="row">
      <div class="field"><label>Booth number</label><input type="number" id="mBoothNo" value="${b ? b.boothNo : ''}"></div>
      <div class="field"><label>Village</label><select id="mBoothVillage">${villageOpts}</select></div>
    </div>
    <div class="row">
      <div class="field"><label>Total voters</label><input type="number" id="mBoothTotal" value="${b ? b.totalVoters : ''}"></div>
      <div class="field"><label>Green marked count (manual override)</label><input type="number" id="mBoothGreen" value="${b ? b.green || 0 : 0}"></div>
      <div class="field"><label>House-hold target</label><input type="number" id="mBoothHH" value="${b ? b.hhTarget : 72}"></div>
    </div>
    <div class="row">
      <div class="field"><label>Booth Parbhari (in-charge)</label><input type="text" id="mBoothIncharge" value="${esc(b ? b.boothIncharge || '' : '')}"></div>
      <div class="field"><label>Mobile</label><input type="tel" id="mBoothMobile" value="${esc(b ? b.mobile || '' : '')}"></div>
    </div>
    <p class="hint">Poll-70% and Target-38% figures are calculated automatically from total voters.</p>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn gold" onclick="saveBooth(${b ? `'${b.id}'` : 'null'})">Save</button>
    </div>
  `);
}

async function saveBooth(id) {
  const boothNo = parseInt(document.getElementById('mBoothNo').value);
  const village = document.getElementById('mBoothVillage').value;
  const totalVoters = parseInt(document.getElementById('mBoothTotal').value) || 0;
  const green = parseInt(document.getElementById('mBoothGreen').value) || 0;
  const hhTarget = parseInt(document.getElementById('mBoothHH').value) || 72;
  const boothIncharge = document.getElementById('mBoothIncharge').value.trim();
  const mobile = document.getElementById('mBoothMobile').value.trim();
  if (!boothNo || !village) { showToast('Booth number and village are required'); return; }

  try {
    if (id) {
      await api(`/api/booths/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ boothNo, village, totalVoters, green, hhTarget, boothIncharge, mobile })
      });
    } else {
      await api('/api/booths', {
        method: 'POST',
        body: JSON.stringify({ boothNo, village, totalVoters, green, hhTarget, boothIncharge, mobile })
      });
    }
    closeModal();
    await loadAll();
    showToast('Booth saved');
  } catch (err) {
    showToast(err.message);
  }
}

async function deleteBooth(id) {
  const b = DB.booths.find(x => x.id === id);
  if (!confirm(`Delete booth ${b.boothNo}?`)) return;
  await api(`/api/booths/${id}`, { method: 'DELETE' });
  await loadAll();
  showToast('Booth deleted');
}

function exportBoothsExcel() {
  const header = ['Booth No', 'Village', 'Zone', 'Total Voters', 'Poll 70%', 'Target 38%', 'HH Target', 'Green Marked', 'Zone Incharge', 'Booth Parbhari', 'Mobile'];
  const rows = DB.booths.map(b => [
    b.boothNo, b.village, b.zone || '', b.totalVoters || 0, b.poll70 || 0, b.target38 || 0,
    b.hhTarget || 72, b.green || 0, b.zoneIncharge || '', b.boothIncharge || '', b.mobile || ''
  ]);
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Booths');
  XLSX.writeFile(wb, `Booths_${(DB.meta.constituency || 'Fatehabad').replace(/\s+/g, '_')}.xlsx`);
  showToast('Booths Excel exported');
}

function handleBoothImport(evt) {
  const file = evt.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async function (e) {
    try {
      const data = new Uint8Array(e.target.result);
      const wb = XLSX.read(data, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json(ws, { defval: '' });
      if (!json.length) { showToast('No rows found'); return; }

      const norm = k => k.toString().toLowerCase().replace(/[^a-z0-9]/g, '');
      const keyMap = {};
      Object.keys(json[0]).forEach(k => { keyMap[norm(k)] = k; });
      const find = (...cands) => { for (const c of cands) { if (keyMap[c] !== undefined) return keyMap[c]; } return null; };

      const kBooth = find('boothno', 'booth', 'bno');
      const kVillage = find('village', 'villagename');
      const kZone = find('zone', 'zonename');
      const kTotal = find('totalvoters', 'voters', 'total');
      const kGreen = find('green', 'greenmarked');
      const kIncharge = find('boothparbhari', 'boothincharge', 'incharge', 'parbhari');
      const kZoneInc = find('zoneincharge', 'zoneparbhari');
      const kMobile = find('mobile', 'mobileno', 'phone');

      const rows = json.map(r => ({
        boothNo: kBooth ? parseInt(r[kBooth]) : null,
        village: kVillage ? String(r[kVillage] || '').trim() : '',
        zone: kZone ? String(r[kZone] || '').trim() : '',
        totalVoters: kTotal ? parseInt(r[kTotal]) || 0 : 0,
        green: kGreen ? parseInt(r[kGreen]) || 0 : 0,
        boothIncharge: kIncharge ? String(r[kIncharge] || '').trim() : '',
        zoneIncharge: kZoneInc ? String(r[kZoneInc] || '').trim() : '',
        mobile: kMobile ? String(r[kMobile] || '').trim() : ''
      })).filter(r => r.boothNo && r.village);

      const res = await api('/api/booths/bulk-import', { method: 'POST', body: JSON.stringify({ rows }) });
      await loadAll();
      showToast(`Imported/updated ${res.upserted} booths`);
    } catch (err) {
      showToast('Failed to import booths: ' + err.message);
    }
    evt.target.value = '';
  };
  reader.readAsArrayBuffer(file);
}

/* ============================= VOTER LIST & GREEN MARKING ============================= */
let VOTER_FILTER = { boothNo: '', village: '', gender: '', minAge: '', maxAge: '', q: '', greenOnly: false };
let VOTER_PAGE = 1;
const VOTER_PAGE_SIZE = 50;
let _voterSearchTimer = null;

async function fetchVotersPage() {
  const params = new URLSearchParams({
    page: String(VOTER_PAGE),
    pageSize: String(VOTER_PAGE_SIZE)
  });
  if (VOTER_FILTER.boothNo) params.set('boothNo', VOTER_FILTER.boothNo);
  if (VOTER_FILTER.village) params.set('village', VOTER_FILTER.village);
  if (VOTER_FILTER.gender) params.set('gender', VOTER_FILTER.gender);
  if (VOTER_FILTER.minAge) params.set('minAge', VOTER_FILTER.minAge);
  if (VOTER_FILTER.maxAge) params.set('maxAge', VOTER_FILTER.maxAge);
  if (VOTER_FILTER.greenOnly) params.set('greenOnly', 'true');
  if (VOTER_FILTER.q) params.set('q', VOTER_FILTER.q);

  try {
    const res = await api(`/api/voters?${params.toString()}`);
    CURRENT_VOTERS_PAGE = { ...res, loading: false };
    SELECTED_VOTER_IDS.clear();
    renderContent();
  } catch (err) {
    showToast(err.message);
  }
}

function triggerVoterFilterChange(resetPage = true) {
  if (resetPage) VOTER_PAGE = 1;
  clearTimeout(_voterSearchTimer);
  _voterSearchTimer = setTimeout(() => {
    fetchVotersPage();
  }, 180);
}

PANEL_RENDERERS.voters = function () {
  const boothOpts = ['<option value="">All booths…</option>'].concat(
    DB.booths.slice().sort((a, b) => a.boothNo - b.boothNo).map(b =>
      `<option value="${b.boothNo}" ${String(VOTER_FILTER.boothNo) === String(b.boothNo) ? 'selected' : ''}>${esc(boothLabel(b))}</option>`
    )
  ).join('');

  const pageRows = CURRENT_VOTERS_PAGE.voters || [];
  const total = CURRENT_VOTERS_PAGE.total || 0;
  const pages = CURRENT_VOTERS_PAGE.pages || 1;
  const ctxTotal = CURRENT_VOTERS_PAGE.contextTotal || 0;
  const ctxGreen = CURRENT_VOTERS_PAGE.contextGreen || 0;

  return `
  <div class="section-head">
    <div><h2>Voter List &amp; Green Marking</h2><p>Search, filter by age/gender/booth, bulk mark green (confirmed supporter), edit, or export voters.</p></div>
    <div class="head-actions">
      <button class="btn outline" onclick="exportVotersExcel()">⇩ Export Filtered Excel</button>
      <button class="btn outline" onclick="document.getElementById('voterFileInput').click()">⇪ Import Excel / CSV</button>
      <input type="file" id="voterFileInput" accept=".xlsx,.xls,.csv" style="display:none" onchange="handleVoterImport(event)">
      <button class="btn gold" onclick="openVoterModal()">＋ Add Voter</button>
    </div>
  </div>

  <div class="card" style="margin-bottom:16px;">
    <div class="hint" style="margin-bottom:8px;">
      Expected import columns (any order): <b>Booth No, Voter Name, Father Name, Age, Gender, House No, Village, Voter ID, Mobile</b>.
    </div>
    <div class="grid cols-3">
      <div class="kpi"><div class="n">${fmt(ctxTotal)}</div><div class="l">${VOTER_FILTER.boothNo ? 'Voters in booth ' + VOTER_FILTER.boothNo : 'Voters in database'}</div></div>
      <div class="kpi"><div class="n" style="color:var(--green)">${fmt(ctxGreen)}</div><div class="l">Green marked</div>
        <div class="barbg"><div class="barfill" style="width:${pct(ctxGreen, ctxTotal)}%; background:var(--green)"></div></div></div>
      <div class="kpi"><div class="n">${fmt(Math.max(0, ctxTotal - ctxGreen))}</div><div class="l">Not yet marked</div></div>
    </div>
  </div>

  <div class="search-row">
    <select onchange="VOTER_FILTER.boothNo=this.value; VOTER_PAGE=1; fetchVotersPage();">${boothOpts}</select>
    <input type="text" placeholder="Search name / EPIC ID / house / mobile" value="${esc(VOTER_FILTER.q)}" oninput="VOTER_FILTER.q=this.value; triggerVoterFilterChange(true);">
    <select onchange="VOTER_FILTER.gender=this.value; VOTER_PAGE=1; fetchVotersPage();" style="max-width:140px;">
      <option value="">All Genders</option>
      <option value="Male" ${VOTER_FILTER.gender === 'Male' ? 'selected' : ''}>Male / पुरुष</option>
      <option value="Female" ${VOTER_FILTER.gender === 'Female' ? 'selected' : ''}>Female / महिला</option>
    </select>
    <input type="number" placeholder="Min Age" value="${esc(VOTER_FILTER.minAge)}" oninput="VOTER_FILTER.minAge=this.value; triggerVoterFilterChange(true);">
    <input type="number" placeholder="Max Age" value="${esc(VOTER_FILTER.maxAge)}" oninput="VOTER_FILTER.maxAge=this.value; triggerVoterFilterChange(true);">
    <label style="display:flex; align-items:center; gap:6px; font-size:13px; font-weight:500; text-transform:none; margin:0;">
      <input type="checkbox" style="width:auto;" ${VOTER_FILTER.greenOnly ? 'checked' : ''} onchange="VOTER_FILTER.greenOnly=this.checked; VOTER_PAGE=1; fetchVotersPage();"> Green only
    </label>
    <span style="margin-left:auto; align-self:center;" class="hint">${fmt(total)} match${total === 1 ? '' : 'es'}</span>
  </div>

  ${SELECTED_VOTER_IDS.size > 0 ? `
  <div class="bulk-bar">
    <div><b>${SELECTED_VOTER_IDS.size}</b> voter(s) selected on this page</div>
    <div style="display:flex; gap:8px;">
      <button class="btn sm green" onclick="bulkMarkVoters(true)">✓ Mark Selected Green</button>
      <button class="btn sm outline" style="color:#fff; border-color:#fff;" onclick="bulkMarkVoters(false)">Unmark Green</button>
      <button class="btn sm danger" onclick="bulkDeleteVoters()">🗑 Delete Selected</button>
    </div>
  </div>
  ` : ''}

  <div class="card">
    <div class="table-wrap"><table>
      <thead><tr>
        <th style="width:32px;"><input type="checkbox" style="width:auto;" onchange="toggleSelectAllVoters(this.checked)" ${pageRows.length && pageRows.every(r => SELECTED_VOTER_IDS.has(r.id)) ? 'checked' : ''}></th>
        <th>S.No</th><th>Booth</th><th>Voter name</th><th>Father / Husband</th><th>Age</th><th>Gen</th>
        <th>House</th><th>Village</th><th>Voter ID</th><th>Mobile</th><th>Status</th><th></th>
      </tr></thead>
      <tbody>
      ${pageRows.length ? pageRows.map(v => `
        <tr style="${v.green ? 'background:var(--green-soft)' : ''}">
          <td><input type="checkbox" style="width:auto;" ${SELECTED_VOTER_IDS.has(v.id) ? 'checked' : ''} onchange="toggleSelectVoter('${v.id}', this.checked)"></td>
          <td>${v.sno ?? ''}</td><td><b>${v.boothNo ?? ''}</b></td>
          <td><b>${esc(v.nameEn || v.nameHi || '')}</b>${v.nameEn && v.nameHi ? `<div class="hint" style="margin:0">${esc(v.nameHi)}</div>` : ''}</td>
          <td>${esc(v.fatherEn || v.fatherHi || '')}${v.fatherEn && v.fatherHi ? `<div class="hint" style="margin:0">${esc(v.fatherHi)}</div>` : ''}</td>
          <td>${v.age ?? ''}</td><td>${esc(v.gender || '')}</td>
          <td>${esc(v.houseNo ?? '')}</td><td>${esc(v.village || '')}</td>
          <td style="font-family:monospace; font-size:11.5px;">${esc(v.voterId || '')}</td>
          <td>${esc(v.mobile || '')}</td>
          <td><button class="btn sm ${v.green ? 'green' : 'outline'}" onclick="toggleGreen('${v.id}')">${v.green ? '✓ Green' : 'Mark green'}</button></td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="icon-btn" title="Edit voter" onclick="openVoterModal('${v.id}')">✎</button>
            <button class="icon-btn" title="Delete voter" onclick="deleteVoter('${v.id}')">🗑</button>
          </td>
        </tr>
      `).join('') : `<tr><td colspan="13" class="empty">No voters match your current filters.</td></tr>`}
      </tbody>
    </table></div>
    ${pages > 1 ? `
    <div style="display:flex; justify-content:center; gap:8px; margin-top:14px; align-items:center;">
      <button class="btn sm outline" onclick="VOTER_PAGE=Math.max(1,VOTER_PAGE-1); fetchVotersPage();" ${VOTER_PAGE <= 1 ? 'disabled' : ''}>← Prev</button>
      <span class="hint">Page ${VOTER_PAGE} of ${pages}</span>
      <button class="btn sm outline" onclick="VOTER_PAGE=Math.min(${pages},VOTER_PAGE+1); fetchVotersPage();" ${VOTER_PAGE >= pages ? 'disabled' : ''}>Next →</button>
    </div>` : ''}
  </div>
  `;
};

function toggleSelectVoter(id, checked) {
  if (checked) SELECTED_VOTER_IDS.add(id);
  else SELECTED_VOTER_IDS.delete(id);
  renderContent();
}

function toggleSelectAllVoters(checked) {
  const rows = CURRENT_VOTERS_PAGE.voters || [];
  rows.forEach(r => {
    if (checked) SELECTED_VOTER_IDS.add(r.id);
    else SELECTED_VOTER_IDS.delete(r.id);
  });
  renderContent();
}

async function bulkMarkVoters(green) {
  const ids = Array.from(SELECTED_VOTER_IDS);
  if (!ids.length) return;
  await api('/api/voters/bulk-green', { method: 'POST', body: JSON.stringify({ ids, green }) });
  await loadAll();
  showToast(`${ids.length} voters ${green ? 'marked green' : 'unmarked'}`);
}

async function bulkDeleteVoters() {
  const ids = Array.from(SELECTED_VOTER_IDS);
  if (!ids.length) return;
  if (!confirm(`Delete ${ids.length} selected voter(s)?`)) return;
  await api('/api/voters/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) });
  await loadAll();
  showToast(`Deleted ${ids.length} voters`);
}

async function toggleGreen(voterId) {
  await api(`/api/voters/${voterId}/green`, { method: 'PATCH', body: JSON.stringify({}) });
  await loadAll();
}

function openVoterModal(id) {
  const v = id ? (CURRENT_VOTERS_PAGE.voters || []).find(x => x.id === id) : null;
  const boothOpts = DB.booths.slice().sort((a, b) => a.boothNo - b.boothNo).map(b =>
    `<option value="${b.boothNo}" ${(v ? v.boothNo : Number(VOTER_FILTER.boothNo)) === b.boothNo ? 'selected' : ''}>${esc(boothLabel(b))}</option>`
  ).join('');
  openModal(`
    <h3>${v ? 'Edit' : 'Add'} Voter</h3>
    <div class="row">
      <div class="field"><label>Booth</label><select id="mVBooth">${boothOpts}</select></div>
      <div class="field"><label>S.No</label><input type="number" id="mVSno" value="${v && v.sno ? v.sno : ''}"></div>
    </div>
    <div class="row">
      <div class="field"><label>Voter Name (English)</label><input type="text" id="mVNameEn" value="${esc(v ? v.nameEn || '' : '')}"></div>
      <div class="field"><label>Voter Name (Hindi)</label><input type="text" id="mVNameHi" value="${esc(v ? v.nameHi || '' : '')}"></div>
    </div>
    <div class="row">
      <div class="field"><label>Father / Husband (English)</label><input type="text" id="mVFatherEn" value="${esc(v ? v.fatherEn || '' : '')}"></div>
      <div class="field"><label>Father / Husband (Hindi)</label><input type="text" id="mVFatherHi" value="${esc(v ? v.fatherHi || '' : '')}"></div>
    </div>
    <div class="row">
      <div class="field"><label>Age</label><input type="number" id="mVAge" value="${v && v.age ? v.age : ''}"></div>
      <div class="field"><label>Gender</label>
        <select id="mVGender">
          <option value="Male" ${v && (v.gender === 'Male' || v.gender === 'पुरुष') ? 'selected' : ''}>Male / पुरुष</option>
          <option value="Female" ${v && (v.gender === 'Female' || v.gender === 'महिला') ? 'selected' : ''}>Female / महिला</option>
          <option value="Other" ${v && v.gender === 'Other' ? 'selected' : ''}>Other</option>
        </select>
      </div>
      <div class="field"><label>House No.</label><input type="text" id="mVHouse" value="${esc(v ? v.houseNo || '' : '')}"></div>
    </div>
    <div class="row">
      <div class="field"><label>Voter ID (EPIC)</label><input type="text" id="mVID" value="${esc(v ? v.voterId || '' : '')}"></div>
      <div class="field"><label>Mobile</label><input type="tel" id="mVMobile" value="${esc(v ? v.mobile || '' : '')}"></div>
    </div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn gold" onclick="saveVoter(${v ? `'${v.id}'` : 'null'})">Save</button>
    </div>
  `);
}

async function saveVoter(id) {
  const boothNo = parseInt(document.getElementById('mVBooth').value);
  if (!boothNo) { showToast('Please select a booth'); return; }
  const payload = {
    boothNo,
    sno: parseInt(document.getElementById('mVSno').value) || null,
    nameEn: document.getElementById('mVNameEn').value.trim(),
    nameHi: document.getElementById('mVNameHi').value.trim(),
    fatherEn: document.getElementById('mVFatherEn').value.trim(),
    fatherHi: document.getElementById('mVFatherHi').value.trim(),
    age: parseInt(document.getElementById('mVAge').value) || null,
    gender: document.getElementById('mVGender').value,
    houseNo: document.getElementById('mVHouse').value.trim(),
    voterId: document.getElementById('mVID').value.trim(),
    mobile: document.getElementById('mVMobile').value.trim()
  };
  try {
    if (id) {
      await api(`/api/voters/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
      await api('/api/voters', { method: 'POST', body: JSON.stringify(payload) });
    }
    closeModal();
    await loadAll();
    showToast('Voter saved');
  } catch (err) {
    showToast(err.message);
  }
}

async function deleteVoter(id) {
  if (!confirm('Delete this voter record?')) return;
  await api(`/api/voters/${id}`, { method: 'DELETE' });
  await loadAll();
  showToast('Voter deleted');
}

async function exportVotersExcel() {
  const params = new URLSearchParams({ all: 'true' });
  if (VOTER_FILTER.boothNo) params.set('boothNo', VOTER_FILTER.boothNo);
  if (VOTER_FILTER.village) params.set('village', VOTER_FILTER.village);
  if (VOTER_FILTER.gender) params.set('gender', VOTER_FILTER.gender);
  if (VOTER_FILTER.minAge) params.set('minAge', VOTER_FILTER.minAge);
  if (VOTER_FILTER.maxAge) params.set('maxAge', VOTER_FILTER.maxAge);
  if (VOTER_FILTER.greenOnly) params.set('greenOnly', 'true');
  if (VOTER_FILTER.q) params.set('q', VOTER_FILTER.q);

  const res = await api(`/api/voters?${params.toString()}`);
  const header = ['S.No', 'Booth No', 'Voter Name (EN)', 'Voter Name (HI)', 'Father Name (EN)', 'Father Name (HI)', 'Age', 'Gender', 'House No', 'Village', 'Voter ID', 'Mobile', 'Green Marked'];
  const rows = (res.voters || []).map(v => [
    v.sno ?? '', v.boothNo, v.nameEn || '', v.nameHi || '', v.fatherEn || '', v.fatherHi || '',
    v.age ?? '', v.gender || '', v.houseNo ?? '', v.village || '', v.voterId || '', v.mobile || '',
    v.green ? 'YES' : 'NO'
  ]);
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Voters');
  XLSX.writeFile(wb, `Voters_Export_${VOTER_FILTER.boothNo ? 'Booth_' + VOTER_FILTER.boothNo : 'All'}.xlsx`);
  showToast(`Exported ${rows.length} voters to Excel`);
}

function handleVoterImport(evt) {
  const file = evt.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async function (e) {
    try {
      const data = new Uint8Array(e.target.result);
      const wb = XLSX.read(data, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json(ws, { defval: '' });
      if (!json.length) { showToast('No rows found in file'); return; }

      const norm = k => k.toString().toLowerCase().replace(/[^a-z0-9]/g, '');
      const keyMap = {};
      Object.keys(json[0]).forEach(k => { keyMap[norm(k)] = k; });
      const find = (...cands) => { for (const c of cands) { if (keyMap[c] !== undefined) return keyMap[c]; } return null; };

      const kBooth = find('boothno', 'bno', 'booth', 'pollingbooth');
      const kSno = find('sno', 'srno', 'serialno');
      const kName = find('votername', 'name', 'votername1', 'voternameen');
      const kNameHi = find('voternamehi', 'namehi');
      const kFather = find('fathername', 'husbandname', 'father', 'fathernameen');
      const kFatherHi = find('fathernamehi', 'fatherhi');
      const kAge = find('age');
      const kGender = find('gender', 'gen', 'sex');
      const kHouse = find('houseno', 'hno', 'house');
      const kVillage = find('village', 'villagename', 'colonyvillname');
      const kVID = find('voterid', 'epicno', 'voteridcard');
      const kMobile = find('mobileno', 'mobile', 'mobilenumber', 'newmobno');
      const kGreen = find('green', 'greenmarked', 'supporter');
      const defaultBooth = VOTER_FILTER.boothNo ? parseInt(VOTER_FILTER.boothNo) : null;

      let skippedNoBooth = 0;
      const toImport = [];
      json.forEach(row => {
        let bno = kBooth ? parseInt(row[kBooth]) : null;
        if (!bno) bno = defaultBooth;
        if (!bno) { skippedNoBooth++; return; }
        const gVal = kGreen ? String(row[kGreen]).toLowerCase() : '';
        toImport.push({
          boothNo: bno,
          sno: kSno ? parseInt(row[kSno]) || null : null,
          nameEn: kName ? String(row[kName] || '').trim() : '',
          nameHi: kNameHi ? String(row[kNameHi] || '').trim() : '',
          fatherEn: kFather ? String(row[kFather] || '').trim() : '',
          fatherHi: kFatherHi ? String(row[kFatherHi] || '').trim() : '',
          age: kAge ? (parseInt(row[kAge]) || null) : null,
          gender: kGender ? String(row[kGender] || '').trim() : '',
          houseNo: kHouse ? String(row[kHouse] || '').trim() : '',
          village: kVillage ? String(row[kVillage] || '').trim() : '',
          voterId: kVID ? String(row[kVID] || '').trim() : '',
          mobile: kMobile ? String(row[kMobile] || '').trim() : '',
          green: gVal === 'yes' || gVal === 'true' || gVal === '1'
        });
      });

      if (!toImport.length) {
        showToast('Could not import — select a booth first or include a Booth No column');
        return;
      }

      const res = await api('/api/voters/bulk-import', { method: 'POST', body: JSON.stringify({ voters: toImport }) });
      await loadAll();
      showToast(`Imported ${res.added} voters${skippedNoBooth ? ' (' + skippedNoBooth + ' skipped — no booth)' : ''}`);
    } catch (err) {
      console.error(err);
      showToast('Could not read file — check the format and try again.');
    }
    evt.target.value = '';
  };
  reader.readAsArrayBuffer(file);
}

/* ============================= COMPARISON SHEET ============================= */
PANEL_RENDERERS.comparison = function () {
  const rows = DB.booths.slice().sort((a, b) => a.boothNo - b.boothNo).map(b => {
    const green = b.green || 0;
    const shortfall = (b.target38 || 0) - green;
    return { ...b, green, shortfall };
  });
  const totals = rows.reduce((a, r) => ({
    totalVoters: a.totalVoters + (r.totalVoters || 0),
    poll70: a.poll70 + (r.poll70 || 0),
    target38: a.target38 + (r.target38 || 0),
    green: a.green + (r.green || 0),
    shortfall: a.shortfall + (r.shortfall || 0)
  }), { totalVoters: 0, poll70: 0, target38: 0, green: 0, shortfall: 0 });

  return `
  <div class="section-head">
    <div><h2>Comparison Sheet</h2><p>Total voters vs. 70% expected poll vs. 38% win target vs. green-marked, booth by booth.</p></div>
    <div class="head-actions">
      <button class="btn outline" onclick="exportComparisonExcel()">⇩ Export Excel</button>
      <button class="btn gold" onclick="exportComparisonPDF()">⇩ Export PDF</button>
    </div>
  </div>

  <div class="card">
    <div class="table-wrap"><table>
      <thead><tr>
        <th>Booth</th><th>Village</th><th>Zone</th><th>Total voters</th><th>Poll 70%</th><th>Target 38%</th>
        <th>Green marked</th><th>Shortfall</th><th>Status</th>
      </tr></thead>
      <tbody>
      ${rows.map(r => `
        <tr>
          <td><b>${r.boothNo}</b></td><td>${esc(r.village)}</td><td>${esc(r.zone || '—')}</td>
          <td>${fmt(r.totalVoters)}</td><td>${fmt(r.poll70)}</td><td>${fmt(r.target38)}</td>
          <td style="font-weight:600;">${fmt(r.green)}</td>
          <td style="color:${r.shortfall > 0 ? 'var(--red)' : 'var(--green)'}">${r.shortfall > 0 ? fmt(r.shortfall) : '0'}</td>
          <td>${r.shortfall <= 0 ? '<span class="badge green">On target</span>' : (r.green === 0 ? '<span class="badge gray">No marking</span>' : '<span class="badge red">Behind</span>')}</td>
        </tr>
      `).join('') || '<tr><td colspan="9" class="empty">Add booths first.</td></tr>'}
      </tbody>
      <tfoot><tr style="font-weight:700; border-top:2px solid var(--line);">
        <td colspan="3">TOTAL</td><td>${fmt(totals.totalVoters)}</td><td>${fmt(totals.poll70)}</td>
        <td>${fmt(totals.target38)}</td><td>${fmt(totals.green)}</td>
        <td style="color:${totals.shortfall > 0 ? 'var(--red)' : 'var(--green)'}">${fmt(totals.shortfall)}</td><td></td>
      </tr></tfoot>
    </table></div>
  </div>
  `;
};

function comparisonRows() {
  return DB.booths.slice().sort((a, b) => a.boothNo - b.boothNo).map(b => {
    const green = b.green || 0;
    return [b.boothNo, b.village, b.zone || '', b.totalVoters || 0, b.poll70 || 0, b.target38 || 0, green, Math.max(0, (b.target38 || 0) - green)];
  });
}
function exportComparisonExcel() {
  const header = ['Booth', 'Village', 'Zone', 'Total Voters', 'Poll 70%', 'Target 38%', 'Green Marked', 'Shortfall'];
  const wsData = [header, ...comparisonRows()];
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Comparison Sheet');
  XLSX.writeFile(wb, `Comparison_Sheet_${(DB.meta.constituency || 'Constituency').replace(/\s+/g, '_')}.xlsx`);
  showToast('Excel exported');
}
function exportComparisonPDF() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFontSize(14);
  doc.text(`Comparison Sheet — ${DB.meta.constituency || ''} (${DB.meta.district || ''}, ${DB.meta.state || ''})`, 14, 14);
  doc.autoTable({
    startY: 20,
    head: [['Booth', 'Village', 'Zone', 'Total Voters', 'Poll 70%', 'Target 38%', 'Green Marked', 'Shortfall']],
    body: comparisonRows(),
    styles: { fontSize: 8 },
    headStyles: { fillColor: [19, 34, 65] }
  });
  doc.save(`Comparison_Sheet_${(DB.meta.constituency || 'Constituency').replace(/\s+/g, '_')}.pdf`);
  showToast('PDF exported');
}

/* ============================= GREEN MARK SHEET (PDF) ============================= */
let GREEN_SHEET_BOOTH = '';
let GREEN_SHEET_VOTERS = [];

async function loadGreenSheetBoothVoters(boothNo) {
  GREEN_SHEET_BOOTH = String(boothNo || '');
  if (!GREEN_SHEET_BOOTH) {
    GREEN_SHEET_VOTERS = [];
    renderContent();
    return;
  }
  const res = await api(`/api/voters?boothNo=${encodeURIComponent(GREEN_SHEET_BOOTH)}&greenOnly=true&all=true`);
  GREEN_SHEET_VOTERS = res.voters || [];
  renderContent();
}

PANEL_RENDERERS.greensheet = function () {
  const boothOpts = ['<option value="">All booths (summary)</option>'].concat(
    DB.booths.slice().sort((a, b) => a.boothNo - b.boothNo).map(b =>
      `<option value="${b.boothNo}" ${String(GREEN_SHEET_BOOTH) === String(b.boothNo) ? 'selected' : ''}>${esc(boothLabel(b))}</option>`
    )
  ).join('');
  return `
  <div class="section-head">
    <div><h2>Green Mark Sheet</h2><p>Printable sheet listing green-marked (confirmed) voters, booth-wise or full constituency summary.</p></div>
    <button class="btn gold" onclick="exportGreenSheetPDF()">⇩ Export PDF</button>
  </div>
  <div class="card">
    <div class="field" style="max-width:340px;"><label>Booth</label><select onchange="loadGreenSheetBoothVoters(this.value)">${boothOpts}</select></div>
    ${GREEN_SHEET_BOOTH ? renderGreenSheetBoothPreview(parseInt(GREEN_SHEET_BOOTH)) : renderGreenSheetSummaryPreview()}
  </div>
  `;
};

function renderGreenSheetBoothPreview(boothNo) {
  const list = GREEN_SHEET_VOTERS;
  const b = DB.booths.find(x => x.boothNo === boothNo);
  return `
  <p class="hint">Booth ${boothNo} — ${esc(b ? b.village : '')} · ${list.length} individual green-marked voter records (${b ? fmt(b.green) : 0} total green count)</p>
  <div class="table-wrap"><table>
    <thead><tr><th>S.No</th><th>Voter name</th><th>Father name</th><th>Age</th><th>Gen</th><th>House</th><th>Voter ID</th><th>Mobile</th></tr></thead>
    <tbody>${list.length ? list.map(v => `<tr><td>${v.sno ?? ''}</td><td>${esc(v.nameEn || v.nameHi || '')}</td><td>${esc(v.fatherEn || v.fatherHi || '')}</td><td>${v.age ?? ''}</td><td>${esc(v.gender || '')}</td><td>${esc(v.houseNo ?? '')}</td><td style="font-family:monospace;font-size:11.5px;">${esc(v.voterId || '')}</td><td>${esc(v.mobile || '')}</td></tr>`).join('') : '<tr><td colspan="8" class="empty">No individual voter rows marked green in this booth yet. Open Voter List &amp; Marking to mark supporters.</td></tr>'}</tbody>
  </table></div>`;
}

function renderGreenSheetSummaryPreview() {
  const rows = DB.booths.slice().sort((a, b) => a.boothNo - b.boothNo);
  return `
  <div class="table-wrap"><table>
    <thead><tr><th>Booth</th><th>Village</th><th>Zone</th><th>Green marked</th><th>% of total voters</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td><b>${r.boothNo}</b></td><td>${esc(r.village)}</td><td>${esc(r.zone || '—')}</td><td>${fmt(r.green)}</td><td>${pct(r.green, r.totalVoters)}%</td></tr>`).join('')}</tbody>
  </table></div>`;
}

function exportGreenSheetPDF() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  doc.setFontSize(14);
  const title = GREEN_SHEET_BOOTH ? `Green Mark Sheet — Booth ${GREEN_SHEET_BOOTH}` : `Green Mark Sheet — Summary`;
  doc.text(title, 14, 14);
  doc.setFontSize(9);
  doc.text(`${DB.meta.constituency || ''}, ${DB.meta.district || ''}, ${DB.meta.state || ''}`, 14, 20);

  if (GREEN_SHEET_BOOTH) {
    const list = GREEN_SHEET_VOTERS;
    doc.autoTable({
      startY: 26,
      head: [['S.No', 'Voter Name', 'Father Name', 'Age', 'Gen', 'House', 'Voter ID', 'Mobile']],
      body: list.map(v => [v.sno ?? '', v.nameEn || v.nameHi || '', v.fatherEn || v.fatherHi || '', v.age ?? '', v.gender || '', v.houseNo ?? '', v.voterId || '', v.mobile || '']),
      styles: { fontSize: 8 }, headStyles: { fillColor: [46, 139, 79] }
    });
  } else {
    const rows = DB.booths.slice().sort((a, b) => a.boothNo - b.boothNo).map(b => [
      b.boothNo, b.village, b.zone || '', b.green || 0, pct(b.green || 0, b.totalVoters) + '%'
    ]);
    doc.autoTable({
      startY: 26,
      head: [['Booth', 'Village', 'Zone', 'Green Marked', '% of Total']],
      body: rows, styles: { fontSize: 8 }, headStyles: { fillColor: [46, 139, 79] }
    });
  }
  doc.save(`Green_Mark_Sheet_${GREEN_SHEET_BOOTH || 'Summary'}.pdf`);
  showToast('PDF exported');
}

/* ============================= TARGET & CAMPAIGN ============================= */
let CAMPAIGN_FILTER = { status: '', zone: '' };
PANEL_RENDERERS.targets = function () {
  const rows = DB.booths.slice().map(b => {
    const green = b.green || 0;
    return { ...b, green, shortfall: Math.max(0, (b.target38 || 0) - green) };
  }).sort((a, b) => b.shortfall - a.shortfall);

  const zoneOpts = ['<option value="">All zones</option>'].concat(
    DB.zones.map(z => `<option value="${esc(z.name)}" ${CAMPAIGN_FILTER.zone === z.name ? 'selected' : ''}>${esc(z.name)}</option>`)
  ).join('');
  let tasks = DB.campaign.slice();
  if (CAMPAIGN_FILTER.status) tasks = tasks.filter(t => t.status === CAMPAIGN_FILTER.status);
  if (CAMPAIGN_FILTER.zone) tasks = tasks.filter(t => t.zone === CAMPAIGN_FILTER.zone);

  return `
  <div class="section-head">
    <div><h2>Target Booths &amp; Campaign Sheet</h2><p>Booths ranked by shortfall, plus a campaign task tracker per booth or zone.</p></div>
    <button class="btn gold" onclick="openTaskModal()">＋ Add Campaign Task</button>
  </div>

  <div class="card" style="margin-bottom:16px;">
    <h3 style="margin-top:0; font-size:16px;">Priority target booths (highest shortfall first)</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>Rank</th><th>Booth</th><th>Village</th><th>Zone</th><th>Target 38%</th><th>Green</th><th>Shortfall</th></tr></thead>
      <tbody>
      ${rows.slice(0, 15).map((r, i) => `
        <tr><td>${i + 1}</td><td><b>${r.boothNo}</b></td><td>${esc(r.village)}</td><td>${esc(r.zone || '—')}</td>
        <td>${fmt(r.target38)}</td><td>${fmt(r.green)}</td>
        <td><span class="badge ${r.shortfall > 0 ? 'red' : 'green'}">${fmt(r.shortfall)}</span></td></tr>
      `).join('') || '<tr><td colspan="7" class="empty">No booths yet.</td></tr>'}
      </tbody>
    </table></div>
  </div>

  <div class="card">
    <h3 style="margin-top:0; font-size:16px;">Campaign tasks</h3>
    <div class="search-row">
      <select onchange="CAMPAIGN_FILTER.status=this.value; renderContent();">
        <option value="">All statuses</option>
        <option ${CAMPAIGN_FILTER.status === 'Pending' ? 'selected' : ''}>Pending</option>
        <option ${CAMPAIGN_FILTER.status === 'In Progress' ? 'selected' : ''}>In Progress</option>
        <option ${CAMPAIGN_FILTER.status === 'Done' ? 'selected' : ''}>Done</option>
      </select>
      <select onchange="CAMPAIGN_FILTER.zone=this.value; renderContent();">${zoneOpts}</select>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Task</th><th>Booth</th><th>Zone</th><th>Assignee</th><th>Due</th><th>Status</th><th></th></tr></thead>
      <tbody>
      ${tasks.length ? tasks.map(t => `
        <tr><td><b>${esc(t.title)}</b></td><td>${t.boothNo || '—'}</td><td>${esc(t.zone || '—')}</td><td>${esc(t.assignee || '—')}</td>
        <td>${esc(t.due || '—')}</td>
        <td><span class="badge ${t.status === 'Done' ? 'green' : t.status === 'In Progress' ? 'marigold' : 'gray'}">${esc(t.status)}</span></td>
        <td style="text-align:right; white-space:nowrap;">
          <button class="icon-btn" title="Edit" onclick="openTaskModal('${t.id}')">✎</button>
          <button class="icon-btn" title="Delete" onclick="deleteTask('${t.id}')">🗑</button>
        </td></tr>
      `).join('') : '<tr><td colspan="7" class="empty">No campaign tasks match.</td></tr>'}
      </tbody>
    </table></div>
  </div>
  `;
};

function openTaskModal(id) {
  const t = id ? DB.campaign.find(x => x.id === id) : null;
  const boothOpts = ['<option value="">— none —</option>'].concat(
    DB.booths.slice().sort((a, b) => a.boothNo - b.boothNo).map(b =>
      `<option value="${b.boothNo}" ${t && String(t.boothNo) === String(b.boothNo) ? 'selected' : ''}>${esc(boothLabel(b))}</option>`
    )
  ).join('');
  const zoneOpts = ['<option value="">— none —</option>'].concat(
    DB.zones.map(z => `<option value="${esc(z.name)}" ${t && t.zone === z.name ? 'selected' : ''}>${esc(z.name)}</option>`)
  ).join('');
  openModal(`
    <h3>${t ? 'Edit' : 'Add'} Campaign Task</h3>
    <div class="field"><label>Task</label><input type="text" id="mTaskTitle" value="${esc(t ? t.title : '')}" placeholder="e.g. Door-to-door voter list distribution"></div>
    <div class="row">
      <div class="field"><label>Booth</label><select id="mTaskBooth">${boothOpts}</select></div>
      <div class="field"><label>Zone</label><select id="mTaskZone">${zoneOpts}</select></div>
    </div>
    <div class="row">
      <div class="field"><label>Assignee</label><input type="text" id="mTaskAssignee" value="${esc(t ? t.assignee || '' : '')}"></div>
      <div class="field"><label>Due date</label><input type="date" id="mTaskDue" value="${esc(t ? t.due || '' : '')}"></div>
    </div>
    <div class="field"><label>Status</label>
      <select id="mTaskStatus">
        <option ${t && t.status === 'Pending' ? 'selected' : ''}>Pending</option>
        <option ${t && t.status === 'In Progress' ? 'selected' : ''}>In Progress</option>
        <option ${t && t.status === 'Done' ? 'selected' : ''}>Done</option>
      </select>
    </div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn gold" onclick="saveTask(${t ? `'${t.id}'` : 'null'})">Save</button>
    </div>
  `);
}

async function saveTask(id) {
  const title = document.getElementById('mTaskTitle').value.trim();
  if (!title) { showToast('Task title is required'); return; }
  const data = {
    title,
    boothNo: document.getElementById('mTaskBooth').value || null,
    zone: document.getElementById('mTaskZone').value || '',
    assignee: document.getElementById('mTaskAssignee').value.trim(),
    due: document.getElementById('mTaskDue').value.trim(),
    status: document.getElementById('mTaskStatus').value
  };
  if (id) {
    await api(`/api/campaign/${id}`, { method: 'PUT', body: JSON.stringify(data) });
  } else {
    await api('/api/campaign', { method: 'POST', body: JSON.stringify(data) });
  }
  closeModal();
  await loadAll();
  showToast('Task saved');
}

async function deleteTask(id) {
  if (!confirm('Delete this campaign task?')) return;
  await api(`/api/campaign/${id}`, { method: 'DELETE' });
  await loadAll();
  showToast('Task deleted');
}

/* ============================= WORKERS ============================= */
let WORKER_FILTER = { booth: '', q: '' };
PANEL_RENDERERS.workers = function () {
  const boothOpts = ['<option value="">All booths</option>'].concat(
    DB.booths.slice().sort((a, b) => a.boothNo - b.boothNo).map(b =>
      `<option value="${b.boothNo}" ${String(WORKER_FILTER.booth) === String(b.boothNo) ? 'selected' : ''}>${esc(boothLabel(b))}</option>`
    )
  ).join('');
  let rows = DB.workers.slice();
  if (WORKER_FILTER.booth) rows = rows.filter(w => String(w.boothNo) === String(WORKER_FILTER.booth));
  if (WORKER_FILTER.q) {
    const q = WORKER_FILTER.q.toLowerCase();
    rows = rows.filter(w =>
      (w.name || '').toLowerCase().includes(q) ||
      (w.mobile || '').includes(q) ||
      (w.village || '').toLowerCase().includes(q) ||
      (w.remarks || '').toLowerCase().includes(q)
    );
  }

  return `
  <div class="section-head">
    <div><h2>Karyakarta / Workers</h2><p>Booth-wise party workers, with photo, for ID cards and field coordination.</p></div>
    <div class="head-actions">
      <button class="btn outline" onclick="exportWorkersExcel()">⇩ Export Excel</button>
      <button class="btn outline" onclick="document.getElementById('workerFileInput').click()">⇪ Import Excel / CSV</button>
      <input type="file" id="workerFileInput" accept=".xlsx,.xls,.csv" style="display:none" onchange="handleWorkerImport(event)">
      <button class="btn gold" onclick="openWorkerModal()">＋ Add Worker</button>
    </div>
  </div>

  <div class="search-row">
    <select onchange="WORKER_FILTER.booth=this.value; renderContent();">${boothOpts}</select>
    <input type="text" placeholder="Search name / mobile / village / remarks" value="${esc(WORKER_FILTER.q)}" oninput="WORKER_FILTER.q=this.value; renderContent();">
    <span style="margin-left:auto; align-self:center;" class="hint">${rows.length} of ${DB.workers.length} workers</span>
  </div>

  <div class="card">
    <div class="table-wrap"><table>
      <thead><tr><th></th><th>Name</th><th>Role</th><th>Booth</th><th>Village</th><th>Zone</th><th>Mobile</th><th>Remarks</th><th></th></tr></thead>
      <tbody>
      ${rows.length ? rows.map(w => `
        <tr>
          <td>${w.photo ? `<img class="photo-thumb" src="${w.photo}">` : `<div class="photo-thumb" style="display:flex;align-items:center;justify-content:center;color:#b7b2a3;font-size:16px;">☺</div>`}</td>
          <td><b>${esc(w.name)}</b></td>
          <td><span class="badge marigold">${esc(w.role || 'Karyakarta')}</span></td>
          <td>${w.boothNo || '—'}</td><td>${esc(w.village || '—')}</td><td>${esc(w.zone || '—')}</td><td>${esc(w.mobile || '—')}</td>
          <td>${w.remarks ? `<span class="badge green">${esc(w.remarks)}</span>` : '—'}</td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="icon-btn" title="ID Card" onclick="goToIdCard('${w.id}')">▭</button>
            <button class="icon-btn" title="Edit" onclick="openWorkerModal('${w.id}')">✎</button>
            <button class="icon-btn" title="Delete" onclick="deleteWorker('${w.id}')">🗑</button>
          </td>
        </tr>
      `).join('') : '<tr><td colspan="9" class="empty">No workers match.</td></tr>'}
      </tbody>
    </table></div>
  </div>
  `;
};

function openWorkerModal(id) {
  const w = id ? DB.workers.find(x => x.id === id) : null;
  const boothOpts = ['<option value="">— none —</option>'].concat(
    DB.booths.slice().sort((a, b) => a.boothNo - b.boothNo).map(b =>
      `<option value="${b.boothNo}" ${w && String(w.boothNo) === String(b.boothNo) ? 'selected' : ''}>${esc(boothLabel(b))}</option>`
    )
  ).join('');
  openModal(`
    <h3>${w ? 'Edit' : 'Add'} Worker</h3>
    <div class="row">
      <div style="flex:0 0 90px;">
        <label>Photo</label>
        <div id="workerPhotoPreview">${w && w.photo ? `<img src="${w.photo}" class="photo-thumb" style="width:80px;height:80px;">` : `<div class="photo-thumb" style="width:80px;height:80px;display:flex;align-items:center;justify-content:center;color:#b7b2a3;">☺</div>`}</div>
        <input type="file" accept="image/*" id="mWorkerPhotoFile" style="margin-top:6px; font-size:11px;">
      </div>
      <div style="flex:1;">
        <div class="field"><label>Name</label><input type="text" id="mWorkerName" value="${esc(w ? w.name : '')}"></div>
        <div class="field"><label>Role</label><input type="text" id="mWorkerRole" value="${esc(w ? w.role || 'Booth Karyakarta' : 'Booth Karyakarta')}"></div>
      </div>
    </div>
    <div class="row">
      <div class="field"><label>Booth</label><select id="mWorkerBooth">${boothOpts}</select></div>
      <div class="field"><label>Mobile</label><input type="tel" id="mWorkerMobile" value="${esc(w ? w.mobile || '' : '')}"></div>
    </div>
    <div class="field"><label>Remarks (e.g. LIST GIVEN / CALL DONE)</label><input type="text" id="mWorkerRemarks" value="${esc(w ? w.remarks || '' : '')}"></div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn gold" onclick="saveWorker(${w ? `'${w.id}'` : 'null'})">Save</button>
    </div>
  `);
}

async function saveWorker(id) {
  const name = document.getElementById('mWorkerName').value.trim();
  if (!name) { showToast('Name is required'); return; }
  const boothNo = document.getElementById('mWorkerBooth').value ? parseInt(document.getElementById('mWorkerBooth').value) : null;
  const fileInput = document.getElementById('mWorkerPhotoFile');
  let photo = id ? (DB.workers.find(x => x.id === id) || {}).photo || null : null;
  if (fileInput.files[0]) {
    photo = await fileToBase64(fileInput.files[0]);
  }
  const data = {
    name,
    role: document.getElementById('mWorkerRole').value.trim() || 'Booth Karyakarta',
    boothNo,
    mobile: document.getElementById('mWorkerMobile').value.trim(),
    remarks: document.getElementById('mWorkerRemarks').value.trim(),
    photo
  };
  if (id) {
    await api(`/api/workers/${id}`, { method: 'PUT', body: JSON.stringify(data) });
  } else {
    await api('/api/workers', { method: 'POST', body: JSON.stringify(data) });
  }
  closeModal();
  await loadAll();
  showToast('Worker saved');
}

async function deleteWorker(id) {
  if (!confirm('Delete this worker?')) return;
  await api(`/api/workers/${id}`, { method: 'DELETE' });
  await loadAll();
  showToast('Worker deleted');
}

function exportWorkersExcel() {
  const header = ['Booth No', 'Name', 'Role', 'Mobile', 'Village', 'Zone', 'Remarks'];
  const rows = DB.workers.map(w => [
    w.boothNo || '', w.name || '', w.role || 'Booth Karyakarta', w.mobile || '', w.village || '', w.zone || '', w.remarks || ''
  ]);
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Workers');
  XLSX.writeFile(wb, `Workers_${(DB.meta.constituency || 'Fatehabad').replace(/\s+/g, '_')}.xlsx`);
  showToast('Workers Excel exported');
}

function handleWorkerImport(evt) {
  const file = evt.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async function (e) {
    try {
      const data = new Uint8Array(e.target.result);
      const wb = XLSX.read(data, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json(ws, { defval: '' });
      if (!json.length) { showToast('No rows found'); return; }

      const norm = k => k.toString().toLowerCase().replace(/[^a-z0-9]/g, '');
      const keyMap = {};
      Object.keys(json[0]).forEach(k => { keyMap[norm(k)] = k; });
      const find = (...cands) => { for (const c of cands) { if (keyMap[c] !== undefined) return keyMap[c]; } return null; };

      const kBooth = find('boothno', 'booth', 'bno');
      const kName = find('name', 'workername', 'karyakarta');
      const kRole = find('role', 'designation');
      const kMobile = find('mobile', 'mobileno', 'phone');
      const kRemarks = find('remarks', 'status', 'notes');

      const rows = json.map(r => ({
        boothNo: kBooth ? parseInt(r[kBooth]) || null : null,
        name: kName ? String(r[kName] || '').trim() : '',
        role: kRole ? String(r[kRole] || 'Booth Karyakarta').trim() : 'Booth Karyakarta',
        mobile: kMobile ? String(r[kMobile] || '').trim() : '',
        remarks: kRemarks ? String(r[kRemarks] || '').trim() : ''
      })).filter(r => r.name);

      const res = await api('/api/workers/bulk-import', { method: 'POST', body: JSON.stringify({ rows }) });
      await loadAll();
      showToast(`Imported ${res.added} workers`);
    } catch (err) {
      showToast('Failed to import workers: ' + err.message);
    }
    evt.target.value = '';
  };
  reader.readAsArrayBuffer(file);
}

function goToIdCard(workerId) {
  IDCARD_SELECTED = workerId;
  IDCARD_BOOTH_BATCH = '';
  switchTab('idcards');
}

/* ============================= ID CARDS ============================= */
let IDCARD_SELECTED = '';
let IDCARD_BOOTH_BATCH = '';

function renderSingleIdCard(w) {
  return `
  <div class="idcard">
    <div class="head">
      <span class="dot"></span>
      <div>
        <div class="t">${esc(DB.meta.constituency || 'Constituency')} Election Office</div>
        <div class="t2">${esc(DB.meta.district || '')}, ${esc(DB.meta.state || '')}</div>
      </div>
    </div>
    <div class="body">
      ${w.photo ? `<img src="${w.photo}" class="photo-thumb lg">` : `<div class="photo-thumb lg" style="display:flex;align-items:center;justify-content:center;font-size:40px;color:#c9c4b6;">☺</div>`}
      <div class="info">
        <p class="name">${esc(w.name)}</p>
        <span class="role">${esc(w.role || 'Booth Karyakarta')}</span>
        <dl>
          <dt>Booth</dt><dd>${w.boothNo || '—'}</dd>
          <dt>Village</dt><dd>${esc(w.village || '—')}</dd>
          <dt>Zone</dt><dd>${esc(w.zone || '—')}</dd>
          <dt>Mobile</dt><dd>${esc(w.mobile || '—')}</dd>
          <dt>ID</dt><dd style="font-family:monospace;">${esc(w.id.slice(-8).toUpperCase())}</dd>
        </dl>
      </div>
    </div>
    <div class="strip"></div>
    <div class="foot">Valid for campaign duration only · Not a government document</div>
  </div>`;
}

PANEL_RENDERERS.idcards = function () {
  const workerOpts = ['<option value="">Select a single worker…</option>'].concat(
    DB.workers.map(w => `<option value="${w.id}" ${IDCARD_SELECTED === w.id ? 'selected' : ''}>${esc(w.name)} — Booth ${w.boothNo || '—'}</option>`)
  ).join('');
  const boothOpts = ['<option value="">Or batch print by booth…</option>'].concat(
    DB.booths.slice().sort((a, b) => a.boothNo - b.boothNo).map(b =>
      `<option value="${b.boothNo}" ${String(IDCARD_BOOTH_BATCH) === String(b.boothNo) ? 'selected' : ''}>Booth ${esc(boothLabel(b))}</option>`
    )
  ).join('');

  let cardsToRender = [];
  if (IDCARD_BOOTH_BATCH) {
    cardsToRender = DB.workers.filter(w => String(w.boothNo) === String(IDCARD_BOOTH_BATCH));
  } else if (IDCARD_SELECTED) {
    const w = DB.workers.find(x => x.id === IDCARD_SELECTED);
    if (w) cardsToRender = [w];
  }

  return `
  <div class="section-head">
    <div><h2>ID Cards</h2><p>Generate printable ID cards for an individual worker or batch-print all workers of a booth.</p></div>
    ${cardsToRender.length ? `<button class="btn gold no-print" onclick="window.print()">🖶 Print / Save as PDF (${cardsToRender.length})</button>` : ''}
  </div>
  <div class="card no-print" style="margin-bottom:18px;">
    <div class="row">
      <div class="field" style="margin:0;"><label>Individual Worker</label><select onchange="IDCARD_SELECTED=this.value; IDCARD_BOOTH_BATCH=''; renderContent();">${workerOpts}</select></div>
      <div class="field" style="margin:0;"><label>Batch by Booth</label><select onchange="IDCARD_BOOTH_BATCH=this.value; IDCARD_SELECTED=''; renderContent();">${boothOpts}</select></div>
    </div>
  </div>
  ${cardsToRender.length ? `<div class="idcard-grid">${cardsToRender.map(renderSingleIdCard).join('')}</div>` : `<div class="empty"><div class="big">▭</div>Select a worker or a booth above to preview ID card(s).</div>`}
  `;
};

/* ============================= MAPS ============================= */
PANEL_RENDERERS.maps = function () {
  const villageMapEntries = Object.keys(DB.maps.villages || {});
  return `
  <div class="section-head">
    <div><h2>Maps</h2><p>Upload a constituency map and village-wise road maps for field reference.</p></div>
  </div>

  <div class="card" style="margin-bottom:16px;">
    <h3 style="margin-top:0; font-size:16px;">Constituency map</h3>
    ${DB.maps.constituency ? `
      <div class="map-tile" style="max-width:440px;">
        <img src="${DB.maps.constituency}" onclick="openModal('<img src=\\'${DB.maps.constituency}\\' style=\\'width:100%;border-radius:8px;\\'>')">
        <div class="cap"><span class="hint">${esc(DB.meta.constituency || '')}</span>
          <button class="icon-btn" onclick="removeConstMap()">🗑 Remove</button>
        </div>
      </div>` : `
      <div class="upload-box" style="max-width:420px;" onclick="document.getElementById('constMapFile').click()">Click to upload constituency map image (JPG/PNG)</div>
      <input type="file" accept="image/*" id="constMapFile" style="display:none" onchange="handleConstMapUpload(event)">
    `}
  </div>

  <div class="card">
    <h3 style="margin-top:0; font-size:16px;">Village-wise road maps</h3>
    <div class="row" style="margin-bottom:14px;">
      <select id="mapVillageSelect">
        <option value="">Select village to upload…</option>
        ${DB.villages.map(v => `<option value="${esc(v.name)}">${esc(v.name)}</option>`).join('')}
      </select>
      <input type="file" accept="image/*" id="villageMapFile">
      <button class="btn gold" onclick="handleVillageMapUpload()">Upload</button>
    </div>
    <div class="grid cols-4">
      ${villageMapEntries.length ? villageMapEntries.map(name => `
        <div class="map-tile">
          <img src="${DB.maps.villages[name]}">
          <div class="cap"><span class="hint">${esc(name)}</span><button class="icon-btn" onclick="removeVillageMap('${name.replace(/'/g, "\\'")}')">🗑</button></div>
        </div>
      `).join('') : '<div class="empty" style="grid-column:1/-1;">No village road maps uploaded yet.</div>'}
    </div>
  </div>
  `;
};

async function handleConstMapUpload(evt) {
  const file = evt.target.files[0];
  if (!file) return;
  const imageData = await fileToBase64(file);
  await api('/api/maps', { method: 'POST', body: JSON.stringify({ type: 'constituency', imageData }) });
  await loadAll();
  showToast('Constituency map uploaded');
}
async function removeConstMap() {
  await api('/api/maps?key=constituency', { method: 'DELETE' });
  await loadAll();
}
async function handleVillageMapUpload() {
  const village = document.getElementById('mapVillageSelect').value;
  const file = document.getElementById('villageMapFile').files[0];
  if (!village || !file) { showToast('Choose a village and an image'); return; }
  const imageData = await fileToBase64(file);
  await api('/api/maps', { method: 'POST', body: JSON.stringify({ type: 'village', village, imageData }) });
  await loadAll();
  showToast('Road map uploaded for ' + village);
}
async function removeVillageMap(name) {
  await api(`/api/maps?key=${encodeURIComponent('village:' + name)}`, { method: 'DELETE' });
  await loadAll();
}

/* ============================= USERS & ROLES (ADMIN) ============================= */
PANEL_RENDERERS.users = function () {
  return `
  <div class="section-head">
    <div><h2>Users &amp; Role-Based Access</h2><p>Manage logins for Chief Election Admins, Zone Parbharis, and Booth Karyakartas.</p></div>
    <button class="btn gold" onclick="openUserModal()">＋ Add User Account</button>
  </div>
  <div class="card">
    <div class="table-wrap"><table>
      <thead><tr><th>Username</th><th>Full Name</th><th>Role</th><th>Assigned Zone</th><th>Assigned Booth</th><th>Mobile</th><th></th></tr></thead>
      <tbody>
      ${DB.users.map(u => `
        <tr>
          <td><b>${esc(u.username)}</b></td>
          <td>${esc(u.name)}</td>
          <td><span class="badge ${u.role === 'admin' ? 'green' : u.role === 'zone_parbhari' ? 'marigold' : 'gray'}">${esc(roleLabel(u.role))}</span></td>
          <td>${esc(u.assignedZone || '—')}</td>
          <td>${u.assignedBooth || '—'}</td>
          <td>${esc(u.mobile || '—')}</td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="icon-btn" title="Edit" onclick="openUserModal('${u.id}')">✎</button>
            ${CURRENT_USER && u.id !== CURRENT_USER.id ? `<button class="icon-btn" title="Delete" onclick="deleteUser('${u.id}')">🗑</button>` : ''}
          </td>
        </tr>
      `).join('')}
      </tbody>
    </table></div>
  </div>`;
};

function openUserModal(id) {
  const u = id ? DB.users.find(x => x.id === id) : null;
  const zoneOpts = ['<option value="">— All / None —</option>'].concat(
    DB.zones.map(z => `<option value="${esc(z.name)}" ${u && u.assignedZone === z.name ? 'selected' : ''}>${esc(z.name)}</option>`)
  ).join('');
  const boothOpts = ['<option value="">— All / None —</option>'].concat(
    DB.booths.slice().sort((a, b) => a.boothNo - b.boothNo).map(b =>
      `<option value="${b.boothNo}" ${u && String(u.assignedBooth) === String(b.boothNo) ? 'selected' : ''}>${esc(boothLabel(b))}</option>`
    )
  ).join('');

  openModal(`
    <h3>${u ? 'Edit' : 'Create'} User Account</h3>
    <div class="row">
      <div class="field"><label>Username</label><input type="text" id="mUUsername" value="${esc(u ? u.username : '')}"></div>
      <div class="field"><label>Password ${u ? '(leave blank to keep)' : ''}</label><input type="password" id="mUPassword" placeholder="${u ? '••••••' : 'Set password'}"></div>
    </div>
    <div class="row">
      <div class="field"><label>Full Name</label><input type="text" id="mUName" value="${esc(u ? u.name : '')}"></div>
      <div class="field"><label>Role</label>
        <select id="mURole">
          <option value="admin" ${u && u.role === 'admin' ? 'selected' : ''}>Chief Election Admin</option>
          <option value="zone_parbhari" ${u && u.role === 'zone_parbhari' ? 'selected' : ''}>Zone Parbhari</option>
          <option value="booth_worker" ${!u || u.role === 'booth_worker' ? 'selected' : ''}>Booth Karyakarta</option>
        </select>
      </div>
    </div>
    <div class="row">
      <div class="field"><label>Assigned Zone (optional)</label><select id="mUZone">${zoneOpts}</select></div>
      <div class="field"><label>Assigned Booth (optional)</label><select id="mUBooth">${boothOpts}</select></div>
    </div>
    <div class="field"><label>Mobile</label><input type="tel" id="mUMobile" value="${esc(u ? u.mobile || '' : '')}"></div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn gold" onclick="saveUser(${u ? `'${u.id}'` : 'null'})">Save Account</button>
    </div>
  `);
}

async function saveUser(id) {
  const payload = {
    username: document.getElementById('mUUsername').value.trim(),
    password: document.getElementById('mUPassword').value,
    name: document.getElementById('mUName').value.trim(),
    role: document.getElementById('mURole').value,
    assignedZone: document.getElementById('mUZone').value,
    assignedBooth: document.getElementById('mUBooth').value || null,
    mobile: document.getElementById('mUMobile').value.trim()
  };
  try {
    if (id) {
      await api(`/api/users/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
      await api('/api/users', { method: 'POST', body: JSON.stringify(payload) });
    }
    closeModal();
    await loadAll();
    showToast('User account saved');
  } catch (err) {
    showToast(err.message);
  }
}

async function deleteUser(id) {
  if (!confirm('Delete this user account?')) return;
  try {
    await api(`/api/users/${id}`, { method: 'DELETE' });
    await loadAll();
    showToast('User deleted');
  } catch (err) {
    showToast(err.message);
  }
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
    applyRoleRestrictions();
    hideLoginScreen();
    await loadAll();
  } catch (_) {
    showLoginScreen();
  }
})();
