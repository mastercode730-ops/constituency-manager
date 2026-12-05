/* ============================= STRUCTURE, USERS/RBAC, MASTER SETTINGS, IMPORTS, AUDIT, MAPS, PROFILE ============================= */

/* ============================= STRUCTURE: STATE / DISTRICTS & CONSTITUENCIES (US-3.1, US-3.2) ============================= */
PANEL_RENDERERS.districts = async function (el) {
  const dists = BOOT.areas.districts;
  const consts = AREA_CTX.district_id
    ? BOOT.areas.constituencies.filter(c => String(c.district_id) === AREA_CTX.district_id)
    : BOOT.areas.constituencies;

  el.innerHTML = `
  <div class="section-head">
    <div>
      <h2>State / Districts &amp; Constituencies</h2>
      <p>Haryana Area Master — ${dists.length} Districts, ${BOOT.areas.constituencies.length} Vidhan Sabha Constituencies.</p>
    </div>
    ${hasPerm('area_manage') ? `
    <div class="head-actions">
      <button class="btn outline" onclick="downloadAreaTemplate()">⇩ Template</button>
      <button class="btn outline" onclick="openAreaUploadModal()">⇪ Upload Area Master Excel</button>
      <button class="btn gold" onclick="openAddConstModal()">＋ Add Constituency</button>
    </div>` : ''}
  </div>

  <div class="grid cols-2">
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
        <h3 style="margin:0; font-size:16px;">Districts (${dists.length})</h3>
        ${hasPerm('area_manage') ? `<button class="btn sm outline" onclick="openAddDistrictModal()">＋ Add District</button>` : ''}
      </div>
      <div class="table-wrap" style="max-height:460px; overflow-y:auto;">
        <table>
          <thead><tr><th>#</th><th>District</th><th>Constituencies</th></tr></thead>
          <tbody>
            ${dists.map((d, i) => `
              <tr><td>${i + 1}</td><td><b>${esc(d.name)}</b></td><td>${BOOT.areas.constituencies.filter(c => c.district_id === d.id).length}</td></tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 10px; font-size:16px;">Vidhan Sabha Constituencies (${consts.length})</h3>
      <div class="table-wrap" style="max-height:460px; overflow-y:auto;">
        <table>
          <thead><tr><th>AC No.</th><th>Constituency</th><th>District</th></tr></thead>
          <tbody>
            ${consts.map(c => `
              <tr><td><b>${c.ac_no || '—'}</b></td><td><b>${esc(c.name)}</b></td><td>${esc(c.district_name)}</td></tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  </div>
  `;
};

function downloadAreaTemplate() {
  const aoa = [
    ['District', 'Constituency (Vidhan Sabha)', 'Constituency number', 'Village', 'Booth number', 'Booth name', 'Zone'],
    ['Panchkula', 'Kalka', 1, 'Khanpur', 8, 'Govt. School Khanpur', 'Raipur Rani']
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'AreaMaster');
  XLSX.writeFile(wb, 'INLD_Area_Master_Template.xlsx');
}

function openAddDistrictModal() {
  openModal(`<h3>Add District</h3><div class="field"><label>District Name *</label><input type="text" id="adDistName"></div><div class="actions"><button class="btn outline" onclick="closeModal()">Cancel</button><button class="btn" onclick="submitNewDistrict()">Save</button></div>`);
}
async function submitNewDistrict() {
  try {
    await api('/api/areas/districts', { method: 'POST', body: JSON.stringify({ name: document.getElementById('adDistName').value }) });
    closeModal(); showToast('District added'); await enterPortal(); switchTab('districts');
  } catch (err) { showToast(err.message); }
}

function openAddConstModal() {
  openModal(`
    <h3>Add Constituency (Vidhan Sabha)</h3>
    <div class="field"><label>District *</label><select id="acDist">${BOOT.areas.districts.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select></div>
    <div class="row">
      <div class="field"><label>Constituency Name *</label><input type="text" id="acName"></div>
      <div class="field"><label>Official AC Number</label><input type="number" id="acNo"></div>
    </div>
    <div class="actions"><button class="btn outline" onclick="closeModal()">Cancel</button><button class="btn" onclick="submitNewConst()">Save</button></div>
  `);
}
async function submitNewConst() {
  try {
    await api('/api/areas/constituencies', { method: 'POST', body: JSON.stringify({ district_id: document.getElementById('acDist').value, name: document.getElementById('acName').value, ac_no: document.getElementById('acNo').value }) });
    closeModal(); showToast('Constituency added'); await enterPortal(); switchTab('districts');
  } catch (err) { showToast(err.message); }
}

function openAreaUploadModal() {
  openModal(`
    <h3>Upload Area Master Excel (US-3.1)</h3>
    <p class="hint">Upload Districts, Constituencies, Villages, Booths &amp; Zones. Preview catches missing fields &amp; duplicate booths before saving.</p>
    <div class="field"><input type="file" id="areaUploadFile" accept=".xlsx,.xls,.csv" onchange="previewAreaUpload(event)"></div>
    <div id="areaUploadPreview"></div>
    <div class="actions"><button class="btn outline" onclick="closeModal()">Close</button></div>
  `, true);
}
async function previewAreaUpload(evt) {
  const file = evt.target.files[0];
  if (!file) return;
  const fd = new FormData();
  fd.append('file', file);
  try {
    const res = await api('/api/areas/upload-preview', { method: 'POST', body: fd });
    window._areaPreview = res;
    document.getElementById('areaUploadPreview').innerHTML = `
      <div class="grid cols-3" style="margin-bottom:10px;">
        <div class="kpi"><div class="n">${res.total}</div><div class="l">Total Rows</div></div>
        <div class="kpi"><div class="n" style="color:var(--primary)">${res.goodCount}</div><div class="l">Valid Rows</div></div>
        <div class="kpi"><div class="n" style="color:var(--red)">${res.errorCount}</div><div class="l">Error Rows</div></div>
      </div>
      ${res.errorRows.length ? `
        <div style="margin-bottom:10px;">
          <button class="btn sm outline" onclick="downloadErrorRows(window._areaPreview.errorRows, 'Area_Upload_Errors.xlsx')">⇩ Download Error Rows</button>
          <div class="table-wrap" style="max-height:160px; overflow-y:auto; margin-top:6px;">
            <table><thead><tr><th>Row</th><th>District</th><th>Constituency</th><th>Booth</th><th>Reason</th></tr></thead>
            <tbody>${res.errorRows.slice(0, 30).map(e => `<tr><td>${e.rowNum}</td><td>${esc(e.district)}</td><td>${esc(e.constituency)}</td><td>${e.boothNo || ''}</td><td style="color:var(--red)">${esc(e.reason)}</td></tr>`).join('')}</tbody></table>
          </div>
        </div>` : ''}
      ${res.goodCount > 0 ? `<button class="btn" onclick="confirmAreaUpload()">✓ Confirm &amp; Save ${res.goodCount} Valid Rows</button>` : ''}
    `;
  } catch (err) { showToast(err.message); }
}
async function confirmAreaUpload() {
  const p = window._areaPreview;
  if (!p) return;
  try {
    const r = await api('/api/areas/upload-confirm', { method: 'POST', body: JSON.stringify({ fileName: p.fileName, rows: p.goodRows }) });
    closeModal(); showToast(`Saved ${r.saved} area/booth records!`); await enterPortal(); switchTab('districts');
  } catch (err) { showToast(err.message); }
}

function downloadErrorRows(rows, filename) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Errors');
  XLSX.writeFile(wb, filename);
}

/* ============================= STRUCTURE: VILLAGES & ZONES (US-3.3) ============================= */
let VIL_SUBTAB = 'zones';
PANEL_RENDERERS.villages = async function (el) {
  const qs = new URLSearchParams();
  if (AREA_CTX.district_id) qs.set('district_id', AREA_CTX.district_id);
  if (AREA_CTX.constituency_id) qs.set('constituency_id', AREA_CTX.constituency_id);

  const [zRes, vRes] = await Promise.all([
    api(`/api/areas/zones?${qs.toString()}`),
    api(`/api/areas/villages?${qs.toString()}`)
  ]);
  window._curZones = zRes.zones || [];

  el.innerHTML = `
  <div class="section-head">
    <div><h2>Villages &amp; Zones</h2><p>Up to 20 zones per constituency. Moving a village to another zone automatically moves its booths &amp; people.</p></div>
    ${hasPerm('zones_manage') ? `
    <div class="head-actions">
      <button class="btn outline" onclick="openZoneModal()">＋ Add Zone</button>
      <button class="btn gold" onclick="openVillageModal()">＋ Add Village</button>
    </div>` : ''}
  </div>
  <div class="tabbar">
    <button class="${VIL_SUBTAB === 'zones' ? 'active' : ''}" onclick="VIL_SUBTAB='zones'; switchTab('villages');">Zones (${zRes.zones.length})</button>
    <button class="${VIL_SUBTAB === 'villages' ? 'active' : ''}" onclick="VIL_SUBTAB='villages'; switchTab('villages');">Villages (${vRes.villages.length})</button>
  </div>
  ${VIL_SUBTAB === 'zones' ? `
    <div class="card"><div class="table-wrap"><table>
      <thead><tr><th>Zone</th><th>Constituency</th><th>Zone Prabhari</th><th>Mobile</th><th>Villages</th><th>Booths</th><th>Voters</th><th></th></tr></thead>
      <tbody>
        ${zRes.zones.map(z => `
          <tr>
            <td><b>${esc(z.name)}</b></td><td>${esc(z.constituency_name)}</td><td>${esc(z.prabhari_name || '—')}</td><td>${esc(z.prabhari_mobile || '—')}</td>
            <td>${z.village_count}</td><td>${z.booth_count}</td><td>${fmt(z.total_voters)}</td>
            <td style="text-align:right; white-space:nowrap;">
              ${hasPerm('zones_manage') ? `<button class="icon-btn" onclick="openZoneModal(${z.id})">✎</button><button class="icon-btn" onclick="deleteZone(${z.id})">🗑</button>` : ''}
            </td>
          </tr>
        `).join('') || '<tr><td colspan="8" class="empty">No zones in selected area.</td></tr>'}
      </tbody>
    </table></div></div>
  ` : `
    <div class="card"><div class="table-wrap"><table>
      <thead><tr><th>Village</th><th>Constituency</th><th>Zone</th><th>Booths</th><th>Voters</th><th></th></tr></thead>
      <tbody>
        ${vRes.villages.map(v => `
          <tr>
            <td><b>${esc(v.name)}</b></td><td>${esc(v.constituency_name)}</td>
            <td>${v.zone_name ? `<span class="badge gold">${esc(v.zone_name)}</span>` : '<span class="badge gray">Unassigned</span>'}</td>
            <td>${v.booth_count}</td><td>${fmt(v.total_voters)}</td>
            <td style="text-align:right; white-space:nowrap;">
              ${hasPerm('zones_manage') ? `<button class="icon-btn" onclick="openVillageModal(${v.id}, '${esc(v.name).replace(/'/g, "\\'")}', ${v.zone_id || 'null'}, ${v.constituency_id})">✎</button>` : ''}
            </td>
          </tr>
        `).join('') || '<tr><td colspan="6" class="empty">No villages in selected area.</td></tr>'}
      </tbody>
    </table></div></div>
  `}
  `;
};

function openZoneModal(id = null) {
  const z = id ? (window._curZones || []).find(x => x.id === id) : null;
  const constOpts = BOOT.areas.constituencies.map(c => `<option value="${c.id}" ${(z ? z.constituency_id : Number(AREA_CTX.constituency_id)) === c.id ? 'selected' : ''}>${esc(c.name)} (${esc(c.district_name)})</option>`).join('');
  openModal(`
    <h3>${z ? 'Edit' : 'Create'} Zone</h3>
    ${!z ? `<div class="field"><label>Constituency *</label><select id="zmConst">${constOpts}</select></div>` : ''}
    <div class="field"><label>Zone Name *</label><input type="text" id="zmName" value="${esc(z ? z.name : '')}"></div>
    <div class="row">
      <div class="field"><label>Zone Prabhari Name</label><input type="text" id="zmPrabhari" value="${esc(z ? z.prabhari_name : '')}"></div>
      <div class="field"><label>Mobile</label><input type="tel" id="zmMob" value="${esc(z ? z.prabhari_mobile : '')}"></div>
    </div>
    <div class="actions"><button class="btn outline" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveZone(${z ? z.id : 'null'})">Save Zone</button></div>
  `);
}
async function saveZone(id) {
  try {
    if (id) {
      await api(`/api/areas/zones/${id}`, { method: 'PUT', body: JSON.stringify({ name: document.getElementById('zmName').value, prabhari_name: document.getElementById('zmPrabhari').value, prabhari_mobile: document.getElementById('zmMob').value }) });
    } else {
      await api('/api/areas/zones', { method: 'POST', body: JSON.stringify({ constituency_id: document.getElementById('zmConst').value, name: document.getElementById('zmName').value, prabhari_name: document.getElementById('zmPrabhari').value, prabhari_mobile: document.getElementById('zmMob').value }) });
    }
    closeModal(); showToast('Zone saved'); switchTab('villages');
  } catch (err) { showToast(err.message); }
}
async function deleteZone(id) {
  if (!confirm('Delete this zone?')) return;
  try { await api(`/api/areas/zones/${id}`, { method: 'DELETE' }); showToast('Zone deleted'); switchTab('villages'); } catch (err) { showToast(err.message); }
}

function openVillageModal(id = null, name = '', zoneId = null, constId = null) {
  const cId = constId || Number(AREA_CTX.constituency_id) || BOOT.areas.constituencies[0]?.id;
  const constOpts = BOOT.areas.constituencies.map(c => `<option value="${c.id}" ${c.id === cId ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const zoneOpts = ['<option value="">— Unassigned —</option>'].concat((window._curZones || []).map(z => `<option value="${z.id}" ${z.id === zoneId ? 'selected' : ''}>${esc(z.name)}</option>`)).join('');
  openModal(`
    <h3>${id ? 'Edit / Reassign Village Zone' : 'Add Village'}</h3>
    ${!id ? `<div class="field"><label>Constituency *</label><select id="vmConst">${constOpts}</select></div>` : ''}
    <div class="field"><label>Village Name *</label><input type="text" id="vmName" value="${esc(name)}"></div>
    <div class="field"><label>Assigned Zone (auto-moves booths &amp; people)</label><select id="vmZone">${zoneOpts}</select></div>
    <div class="actions"><button class="btn outline" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveVillage(${id || 'null'})">Save Village</button></div>
  `);
}
async function saveVillage(id) {
  try {
    if (id) {
      await api(`/api/areas/villages/${id}`, { method: 'PUT', body: JSON.stringify({ name: document.getElementById('vmName').value, zone_id: document.getElementById('vmZone').value || null }) });
    } else {
      await api('/api/areas/villages', { method: 'POST', body: JSON.stringify({ constituency_id: document.getElementById('vmConst').value, name: document.getElementById('vmName').value, zone_id: document.getElementById('vmZone').value || null }) });
    }
    closeModal(); showToast('Village saved'); switchTab('villages');
  } catch (err) { showToast(err.message); }
}

/* ============================= STRUCTURE: BOOTHS ============================= */
let BOOTH_Q = '';
PANEL_RENDERERS.booths = async function (el) {
  const qs = new URLSearchParams();
  if (AREA_CTX.district_id) qs.set('district_id', AREA_CTX.district_id);
  if (AREA_CTX.constituency_id) qs.set('constituency_id', AREA_CTX.constituency_id);
  if (AREA_CTX.zone_id) qs.set('zone_id', AREA_CTX.zone_id);
  if (BOOTH_Q) qs.set('q', BOOTH_Q);
  const res = await api(`/api/areas/booths?${qs.toString()}`);

  el.innerHTML = `
  <div class="section-head">
    <div><h2>Polling Booths <span class="badge green">${res.booths.length}</span></h2><p>Manage individual polling booths, incharges, and jump straight to voter marking.</p></div>
    ${hasPerm('area_manage') ? `<button class="btn gold" onclick="openBoothModal()">＋ Add Booth</button>` : ''}
  </div>
  <div class="search-row">
    <input type="text" placeholder="Search booth no. / village / incharge" value="${esc(BOOTH_Q)}" onchange="BOOTH_Q=this.value; switchTab('booths');" style="max-width:280px;">
  </div>
  <div class="card"><div class="table-wrap"><table>
    <thead><tr><th>Booth</th><th>Village</th><th>Zone</th><th>Constituency</th><th>Voters</th><th>Target 38%</th><th>Green</th><th>Incharge</th><th></th></tr></thead>
    <tbody>
      ${res.booths.map(b => {
        const t38 = Math.ceil((b.total_voters || 0) * 0.38);
        return `<tr>
          <td><b>${b.booth_no}</b></td><td>${esc(b.village_name || b.booth_name)}</td><td>${esc(b.zone_name || '—')}</td>
          <td>${esc(b.constituency_name)}</td><td>${fmt(b.total_voters)}</td><td>${fmt(t38)}</td>
          <td><span class="badge ${b.green_count >= t38 && t38 > 0 ? 'green' : b.green_count > 0 ? 'amber' : 'gray'}">${fmt(b.green_count)}</span></td>
          <td>${esc(b.booth_incharge || '—')}</td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="icon-btn" title="Open Voters" onclick="openBoothVoterList(${b.id}, ${b.booth_no})">☰</button>
            ${hasPerm('area_manage') ? `<button class="icon-btn" onclick="deleteBooth(${b.id})">🗑</button>` : ''}
          </td>
        </tr>`;
      }).join('') || '<tr><td colspan="9" class="empty">No booths match.</td></tr>'}
    </tbody>
  </table></div></div>
  `;
};

async function openBoothModal() {
  const constId = AREA_CTX.constituency_id || BOOT.areas.constituencies[0]?.id;
  const vRes = await api(`/api/areas/villages?constituency_id=${constId}`);
  openModal(`
    <h3>Add Polling Booth</h3>
    <div class="row">
      <div class="field"><label>Constituency</label><select id="bmConst">${BOOT.areas.constituencies.map(c => `<option value="${c.id}" ${String(c.id) === String(constId) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Village</label><select id="bmVil">${vRes.villages.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select></div>
    </div>
    <div class="row">
      <div class="field"><label>Booth No. *</label><input type="number" id="bmNo"></div>
      <div class="field"><label>Booth Name</label><input type="text" id="bmName"></div>
      <div class="field"><label>Total Voters</label><input type="number" id="bmTotal" value="0"></div>
    </div>
    <div class="row">
      <div class="field"><label>Booth Incharge</label><input type="text" id="bmInc"></div>
      <div class="field"><label>Mobile</label><input type="tel" id="bmMob"></div>
    </div>
    <div class="actions"><button class="btn outline" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveNewBooth()">Save</button></div>
  `);
}
async function saveNewBooth() {
  try {
    await api('/api/areas/booths', { method: 'POST', body: JSON.stringify({ constituency_id: document.getElementById('bmConst').value, village_id: document.getElementById('bmVil').value || null, booth_no: document.getElementById('bmNo').value, booth_name: document.getElementById('bmName').value, total_voters: document.getElementById('bmTotal').value, booth_incharge: document.getElementById('bmInc').value, mobile: document.getElementById('bmMob').value }) });
    closeModal(); showToast('Booth added'); switchTab('booths');
  } catch (err) { showToast(err.message); }
}
async function deleteBooth(id) {
  if (!confirm('Delete this booth?')) return;
  try { await api(`/api/areas/booths/${id}`, { method: 'DELETE' }); showToast('Booth deleted'); switchTab('booths'); } catch (err) { showToast(err.message); }
}

/* ============================= EPIC 4: USERS, BULK LOGINS & RBAC PERMISSION MATRIX ============================= */
let USERS_SUBTAB = 'list';
let USER_FILTERS = { role_key: '', status: '', never_logged_in: false, q: '' };

PANEL_RENDERERS.users = async function (el) {
  el.innerHTML = `
  <div class="section-head">
    <div><h2>Users, Logins &amp; RBAC Permissions</h2><p>Admin creates all logins (single or bulk Excel), replaces office bearers seamlessly, and controls every role's permissions.</p></div>
    <div class="head-actions">
      <button class="btn outline" onclick="openBulkLoginModal()">⇪ Bulk Create Logins (Excel)</button>
      <button class="btn gold" onclick="openCreateLoginModal()">＋ Create Login</button>
    </div>
  </div>
  <div class="tabbar">
    <button class="${USERS_SUBTAB === 'list' ? 'active' : ''}" onclick="USERS_SUBTAB='list'; switchTab('users');">Users List</button>
    <button class="${USERS_SUBTAB === 'rbac' ? 'active' : ''}" onclick="USERS_SUBTAB='rbac'; switchTab('users');">Permission Matrix (RBAC)</button>
  </div>
  <div id="usersTabContent"></div>
  `;
  const box = document.getElementById('usersTabContent');
  if (USERS_SUBTAB === 'list') await renderUsersList(box);
  else await renderRbacMatrix(box);
};

async function renderUsersList(box) {
  const qs = new URLSearchParams();
  if (USER_FILTERS.role_key) qs.set('role_key', USER_FILTERS.role_key);
  if (USER_FILTERS.status) qs.set('status', USER_FILTERS.status);
  if (USER_FILTERS.never_logged_in) qs.set('never_logged_in', 'true');
  if (USER_FILTERS.q) qs.set('q', USER_FILTERS.q);
  if (AREA_CTX.district_id) qs.set('district_id', AREA_CTX.district_id);
  if (AREA_CTX.constituency_id) qs.set('constituency_id', AREA_CTX.constituency_id);

  const res = await api(`/api/users?${qs.toString()}`);
  box.innerHTML = `
    <div class="search-row">
      <input type="text" placeholder="Search name / username / mobile" value="${esc(USER_FILTERS.q)}" onchange="USER_FILTERS.q=this.value; switchTab('users');">
      <select onchange="USER_FILTERS.role_key=this.value; switchTab('users');">
        <option value="">All Roles</option>
        ${BOOT.roles.map(r => `<option value="${r.key}" ${USER_FILTERS.role_key === r.key ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}
      </select>
      <select onchange="USER_FILTERS.status=this.value; switchTab('users');">
        <option value="">All Status</option>
        <option value="active" ${USER_FILTERS.status === 'active' ? 'selected' : ''}>Active</option>
        <option value="inactive" ${USER_FILTERS.status === 'inactive' ? 'selected' : ''}>Inactive</option>
      </select>
      <label style="display:flex; gap:6px; align-items:center; text-transform:none; margin:0; font-size:12.5px;">
        <input type="checkbox" style="width:auto;" ${USER_FILTERS.never_logged_in ? 'checked' : ''} onchange="USER_FILTERS.never_logged_in=this.checked; switchTab('users');"> Never Logged In
      </label>
      <span class="hint" style="margin-left:auto;">${res.total} logins</span>
    </div>
    <div class="card"><div class="table-wrap"><table>
      <thead><tr><th>Name &amp; Username</th><th>Mobile</th><th>Role</th><th>Area / Cell</th><th>Status</th><th>Last Login</th><th>Actions</th></tr></thead>
      <tbody>
        ${res.users.map(u => {
          const area = u.booth_no ? `Booth ${u.booth_no} (${u.constituency_name})` : u.zone_name || u.constituency_name || u.district_name || u.cell_name || 'Haryana (All)';
          return `<tr>
            <td><b>${esc(u.name)}</b><div class="hint" style="margin:0;font-family:monospace;">${esc(u.username)}</div></td>
            <td>${esc(u.mobile || '—')}</td>
            <td><span class="badge ${u.role_key === 'admin' ? 'green' : 'gold'}">${esc(u.role_label)}</span></td>
            <td>${esc(area)}</td>
            <td><span class="badge ${u.status === 'active' ? 'green' : 'red'}">${esc(u.status)}</span></td>
            <td>${u.last_login_at ? new Date(u.last_login_at).toLocaleString('en-IN') : '<span class="badge gray">Never</span>'}</td>
            <td style="white-space:nowrap;">
              ${u.role_key !== 'admin' ? `
                <button class="btn sm outline" onclick="openReplacePersonModal('${u.id}', '${esc(u.username)}', '${esc(u.name)}')">⇄ Replace</button>
                <button class="btn sm outline" onclick="adminResetPassword('${u.id}')">🔑 Reset</button>
                <button class="btn sm ${u.status === 'active' ? 'danger' : 'green'}" onclick="toggleUserStatus('${u.id}', '${u.status === 'active' ? 'inactive' : 'active'}')">${u.status === 'active' ? 'Deactivate' : 'Activate'}</button>
              ` : '<span class="hint">Primary Admin</span>'}
            </td>
          </tr>`;
        }).join('')}
      </tbody>
    </table></div></div>
  `;
}

async function openCreateLoginModal() {
  openModal(`
    <h3>Create New Login (US-4.1)</h3>
    <div class="row">
      <div class="field"><label>Role *</label>
        <select id="clRole" onchange="clRoleChanged(this.value)">
          ${BOOT.roles.filter(r => r.key !== 'admin').map(r => `<option value="${r.key}">${esc(r.label)}</option>`).join('')}
        </select>
      </div>
      <div class="field"><label>Full Name *</label><input type="text" id="clName" placeholder="e.g. Ram Kumar"></div>
    </div>
    <div class="row">
      <div class="field"><label>Mobile (10 digits, unique) *</label><input type="tel" id="clMobile" maxlength="10"></div>
      <div class="field"><label>Username (auto-suggested if blank)</label><input type="text" id="clUsername" placeholder="e.g. sirsa_district"></div>
    </div>
    <div id="clAreaFields"></div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn" onclick="submitCreateLogin(false)">Create &amp; Dispatch Credentials</button>
    </div>
  `);
  clRoleChanged(document.getElementById('clRole').value);
}

async function clRoleChanged(roleKey) {
  const box = document.getElementById('clAreaFields');
  if (roleKey === 'cell_admin') {
    box.innerHTML = `<div class="field"><label>Cell *</label><select id="clCell">${BOOT.master.cells.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>`;
    return;
  }
  const distOpts = BOOT.areas.districts.map(d => `<option value="${d.id}" ${String(d.id) === AREA_CTX.district_id ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
  box.innerHTML = `
    <div class="row">
      <div class="field"><label>District *</label><select id="clDist" onchange="clLoadConsts(this.value, '${roleKey}')">${distOpts}</select></div>
      ${roleKey !== 'district_admin' ? `<div class="field"><label>Constituency *</label><select id="clConst" onchange="clLoadSub(this.value, '${roleKey}')"></select></div>` : ''}
    </div>
    <div id="clSubArea"></div>
  `;
  if (roleKey !== 'district_admin') clLoadConsts(document.getElementById('clDist').value, roleKey);
}
function clLoadConsts(distId, roleKey) {
  const cSel = document.getElementById('clConst');
  if (!cSel) return;
  const list = BOOT.areas.constituencies.filter(c => String(c.district_id) === String(distId));
  cSel.innerHTML = list.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  clLoadSub(cSel.value, roleKey);
}
async function clLoadSub(constId, roleKey) {
  const sub = document.getElementById('clSubArea');
  if (!sub || !constId) return;
  if (roleKey === 'zone_admin') {
    const zRes = await api(`/api/areas/zones?constituency_id=${constId}`);
    sub.innerHTML = `<div class="field"><label>Zone *</label><select id="clZone">${zRes.zones.map(z => `<option value="${z.id}">${esc(z.name)}</option>`).join('')}</select></div>`;
  } else if (roleKey === 'booth_admin') {
    const bRes = await api(`/api/areas/booths?constituency_id=${constId}`);
    sub.innerHTML = `<div class="field"><label>Booth *</label><select id="clBooth">${bRes.booths.map(b => `<option value="${b.id}">Booth ${b.booth_no} — ${esc(b.village_name || '')}</option>`).join('')}</select></div>`;
  } else {
    sub.innerHTML = '';
  }
}

async function submitCreateLogin(replaceExisting) {
  const payload = {
    role_key: document.getElementById('clRole').value,
    name: document.getElementById('clName').value.trim(),
    mobile: document.getElementById('clMobile').value.trim(),
    username: document.getElementById('clUsername').value.trim(),
    district_id: document.getElementById('clDist')?.value || null,
    constituency_id: document.getElementById('clConst')?.value || null,
    zone_id: document.getElementById('clZone')?.value || null,
    booth_id: document.getElementById('clBooth')?.value || null,
    cell_id: document.getElementById('clCell')?.value || null,
    replace_existing: replaceExisting
  };
  try {
    const r = await api('/api/users', { method: 'POST', body: JSON.stringify(payload) });
    openModal(`
      <h3>Login Created Successfully</h3>
      <p>${esc(r.deliveryNotice)}</p>
      <div class="dpdp-notice">
        <b>Username:</b> <code>${esc(r.user.username)}</code><br>
        <b>One-Time Temporary Password:</b> <code>${esc(r.oneTimeTempPassword)}</code><br>
        <span class="hint">Share privately with the user. They will be forced to set a permanent password + OTP on first login.</span>
      </div>
      <div class="actions"><button class="btn" onclick="closeModal(); switchTab('users');">Done</button></div>
    `);
  } catch (err) {
    if (err.status === 409 && err.data?.conflict) {
      if (confirm(err.message)) submitCreateLogin(true);
    } else showToast(err.message);
  }
}

function openReplacePersonModal(userId, username, oldName) {
  openModal(`
    <h3>Replace Person on '${esc(username)}' (US-4.4)</h3>
    <p class="hint">Current holder: <b>${esc(oldName)}</b>. Their access will stop immediately, role &amp; area stay intact, and all past records keep "Added by ${esc(oldName)}".</p>
    <div class="field"><label>New Person Full Name *</label><input type="text" id="rpName"></div>
    <div class="field"><label>New Person Mobile (10 digits) *</label><input type="tel" id="rpMob" maxlength="10"></div>
    <div class="actions"><button class="btn outline" onclick="closeModal()">Cancel</button><button class="btn" onclick="submitReplacePerson('${userId}')">Confirm Replacement</button></div>
  `);
}
async function submitReplacePerson(userId) {
  try {
    const r = await api(`/api/users/${userId}/replace`, { method: 'POST', body: JSON.stringify({ name: document.getElementById('rpName').value, mobile: document.getElementById('rpMob').value }) });
    openModal(`<h3>Person Replaced</h3><p>${esc(r.message)}</p><div class="dpdp-notice"><b>New One-Time Temporary Password:</b> <code>${esc(r.oneTimeTempPassword)}</code></div><div class="actions"><button class="btn" onclick="closeModal(); switchTab('users');">Done</button></div>`);
  } catch (err) { showToast(err.message); }
}
async function toggleUserStatus(userId, status) {
  if (!confirm(`Change login status to ${status}?`)) return;
  await api(`/api/users/${userId}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
  showToast(`Login ${status}`); switchTab('users');
}
async function adminResetPassword(userId) {
  if (!confirm('Reset password and log user out immediately?')) return;
  const r = await api(`/api/users/${userId}/reset-password`, { method: 'POST', body: JSON.stringify({}) });
  openModal(`<h3>Password Reset</h3><p>${esc(r.message)}</p><div class="dpdp-notice"><b>Temporary Password:</b> <code>${esc(r.oneTimeTempPassword)}</code></div><div class="actions"><button class="btn" onclick="closeModal();">Close</button></div>`);
}

// US-4.2: Bulk Create Logins from Excel
function openBulkLoginModal() {
  openModal(`
    <h3>Bulk Create Logins from Excel (US-4.2)</h3>
    <p class="hint">Upload hundreds of Booth/Zone Admins at once. Result file exports usernames only (no passwords).</p>
    <div style="margin-bottom:10px;"><button class="btn sm outline" onclick="downloadBulkLoginTemplate()">⇩ Download Template</button></div>
    <div class="field"><input type="file" accept=".xlsx,.xls,.csv" onchange="previewBulkLogins(event)"></div>
    <div id="blPreview"></div>
    <div class="actions"><button class="btn outline" onclick="closeModal()">Close</button></div>
  `, true);
}
function downloadBulkLoginTemplate() {
  const aoa = [
    ['Role', 'District', 'Constituency', 'Zone', 'Booth number', 'Cell', 'Name', 'Mobile'],
    ['Booth Admin', 'Fatehabad', 'Fatehabad', 'FATEHABAD SHEHRI', 10, '', 'Ramesh Kumar', '9812345678']
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Logins');
  XLSX.writeFile(wb, 'INLD_Bulk_Logins_Template.xlsx');
}
async function previewBulkLogins(evt) {
  const file = evt.target.files[0]; if (!file) return;
  const fd = new FormData(); fd.append('file', file);
  try {
    const res = await api('/api/users/bulk-preview', { method: 'POST', body: fd });
    window._blPreview = res;
    document.getElementById('blPreview').innerHTML = `
      <div class="grid cols-3" style="margin-bottom:10px;">
        <div class="kpi"><div class="n">${res.total}</div><div class="l">Total</div></div>
        <div class="kpi"><div class="n" style="color:var(--primary)">${res.goodCount}</div><div class="l">Ready to Create</div></div>
        <div class="kpi"><div class="n" style="color:var(--red)">${res.errorCount}</div><div class="l">Errors</div></div>
      </div>
      ${res.errorRows.length ? `<button class="btn sm outline" onclick="downloadErrorRows(window._blPreview.errorRows, 'Bulk_Login_Errors.xlsx')">⇩ Download Errors</button>` : ''}
      ${res.goodCount > 0 ? `<button class="btn" onclick="confirmBulkLogins()">✓ Create ${res.goodCount} Logins</button>` : ''}
    `;
  } catch (err) { showToast(err.message); }
}
async function confirmBulkLogins() {
  const p = window._blPreview;
  const res = await api('/api/users/bulk-confirm', { method: 'POST', body: JSON.stringify({ fileName: p.fileName, rows: p.goodRows }) });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(res.created), 'Created_Usernames');
  XLSX.writeFile(wb, 'INLD_Created_Usernames_NoPasswords.xlsx');
  closeModal(); showToast(`Created ${res.createdCount} logins! Usernames sheet downloaded.`); switchTab('users');
}

// US-4.5: Live RBAC Permission Matrix
const PERM_LABELS = [
  ['area_view', 'Area Master: View'],
  ['area_manage', 'Area Master: Add / Edit / Delete / Upload'],
  ['zones_manage', 'Zones: Create / Assign Villages'],
  ['master_settings', 'Master Settings (Posts, Cells, Categories)'],
  ['users_manage', 'Users & Logins Management'],
  ['rbac_manage', 'RBAC Permission Matrix'],
  ['people_view', 'Office Bearers / Workers: View'],
  ['people_add', 'Office Bearers / Workers: Add'],
  ['people_edit', 'Office Bearers / Workers: Edit'],
  ['people_delete', 'Office Bearers / Workers: Soft Delete'],
  ['people_move', 'Office Bearers / Workers: Move Booth'],
  ['import_manage', 'Bulk Import (PDF / Excel)'],
  ['export_data', 'Export Excel / PDF'],
  ['idcards_generate', 'ID Cards: Generate'],
  ['voters_view', 'Voter List: View'],
  ['voters_upload', 'Voter List: Upload'],
  ['voters_edit', 'Voter List: Add Voter Manually'],
  ['target_sheet_view', 'Target Sheet / Green Mark Sheet: View'],
  ['green_mark', 'Green Marking: Tick Supporter'],
  ['green_unmark', 'Green Marking: Remove Tick'],
  ['campaign_create', 'Campaign Task: Create'],
  ['campaign_view', 'Campaign Task: View'],
  ['campaign_done', 'Campaign Task: Mark Done'],
  ['audit_view', 'Audit Log: View'],
  ['maps_view', 'Maps: View'],
  ['maps_manage', 'Maps: Upload / Remove']
];

async function renderRbacMatrix(box) {
  const res = await api('/api/roles');
  const roles = res.roles;
  window._rbacRoles = roles;

  box.innerHTML = `
  <div class="card">
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; flex-wrap:wrap; gap:8px;">
      <p class="hint" style="margin:0;">Tick/untick permissions live. Changes take effect immediately on both UI and server APIs. Admin rights are locked.</p>
      <button class="btn sm outline" onclick="openAddRoleModal()">＋ Add Custom Role (e.g. Lok Sabha Admin)</button>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Module / Action</th>${roles.map(r => `<th style="text-align:center;">${esc(r.label)}<div class="hint" style="margin:0;font-weight:400;">(${r.scope})</div></th>`).join('')}</tr></thead>
        <tbody>
          ${PERM_LABELS.map(([pKey, pLbl]) => `
            <tr>
              <td><b>${pLbl}</b></td>
              ${roles.map(r => {
                const isAdm = r.key === 'admin';
                const checked = isAdm ? true : Boolean(r.permissions && r.permissions[pKey]);
                return `<td style="text-align:center;"><input type="checkbox" style="width:auto;" ${checked ? 'checked' : ''} ${isAdm ? 'disabled' : ''} onchange="toggleRolePerm('${r.key}','${pKey}',this.checked)"></td>`;
              }).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  </div>
  `;
}
async function toggleRolePerm(roleKey, permKey, val) {
  const role = window._rbacRoles.find(r => r.key === roleKey);
  if (!role) return;
  role.permissions = { ...(role.permissions || {}), [permKey]: val };
  try {
    await api(`/api/roles/${roleKey}`, { method: 'PUT', body: JSON.stringify({ permissions: role.permissions }) });
    showToast(`Saved ${role.label} permission`);
  } catch (err) { showToast(err.message); switchTab('users'); }
}
function openAddRoleModal() {
  openModal(`
    <h3>Add Custom Role (US-4.5 AC5)</h3>
    <div class="field"><label>Role Label *</label><input type="text" id="nrLabel" placeholder="e.g. Lok Sabha Admin"></div>
    <div class="field"><label>Data Scope *</label><select id="nrScope"><option value="state">State</option><option value="district">District</option><option value="constituency">Constituency</option><option value="zone">Zone</option><option value="booth">Booth</option><option value="cell">Cell</option></select></div>
    <div class="actions"><button class="btn outline" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveCustomRole()">Create Role</button></div>
  `);
}
async function saveCustomRole() {
  const label = document.getElementById('nrLabel').value.trim();
  const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  try {
    await api('/api/roles', { method: 'POST', body: JSON.stringify({ key, label, scope: document.getElementById('nrScope').value, permissions: { people_view: true, area_view: true } }) });
    closeModal(); showToast('Custom role added'); await enterPortal(); USERS_SUBTAB = 'rbac'; switchTab('users');
  } catch (err) { showToast(err.message); }
}

/* ============================= EPIC 2: MASTER SETTINGS ============================= */
let MASTER_SUBTAB = 'posts';
PANEL_RENDERERS.master = async function (el) {
  el.innerHTML = `
  <div class="section-head">
    <div><h2>Master Settings</h2><p>Manage Party Posts (with Rank), Cells, Categories &amp; Castes, and Fixed Target Formulas.</p></div>
    <div class="head-actions">
      ${MASTER_SUBTAB === 'posts' ? `<button class="btn outline" onclick="exportPostsPDF()">⇩ Export Posts PDF</button><button class="btn gold" onclick="openAddPostModal()">＋ Add Post</button>` : ''}
      ${MASTER_SUBTAB === 'cells' ? `<button class="btn gold" onclick="openAddCellModal()">＋ Add Cell</button>` : ''}
      ${MASTER_SUBTAB === 'categories' ? `<button class="btn gold" onclick="openAddCasteModal()">＋ Add Caste</button>` : ''}
    </div>
  </div>
  <div class="tabbar">
    <button class="${MASTER_SUBTAB === 'posts' ? 'active' : ''}" onclick="MASTER_SUBTAB='posts'; switchTab('master');">Posts (${BOOT.master.posts.length})</button>
    <button class="${MASTER_SUBTAB === 'cells' ? 'active' : ''}" onclick="MASTER_SUBTAB='cells'; switchTab('master');">Party Cells (${BOOT.master.cells.length})</button>
    <button class="${MASTER_SUBTAB === 'categories' ? 'active' : ''}" onclick="MASTER_SUBTAB='categories'; switchTab('master');">Categories &amp; Castes</button>
    <button class="${MASTER_SUBTAB === 'targets' ? 'active' : ''}" onclick="MASTER_SUBTAB='targets'; switchTab('master');">Target Settings (Fixed)</button>
  </div>
  <div id="masterBox"></div>
  `;
  const box = document.getElementById('masterBox');
  if (MASTER_SUBTAB === 'posts') {
    box.innerHTML = `<div class="card"><div class="table-wrap"><table>
      <thead><tr><th>Level</th><th>Rank</th><th>Post / Designation</th><th>Status</th><th></th></tr></thead>
      <tbody>${BOOT.master.posts.map(p => `
        <tr><td><span class="badge gold">${esc(p.level)}</span></td><td>${p.rank}</td><td><b>${esc(p.name)}</b></td>
        <td><span class="badge ${p.is_hidden ? 'gray' : 'green'}">${p.is_hidden ? 'Hidden' : 'Active'}</span></td>
        <td style="text-align:right; white-space:nowrap;">
          <button class="btn sm outline" onclick="toggleMasterHide('posts', ${p.id}, ${!p.is_hidden})">${p.is_hidden ? 'Show' : 'Hide'}</button>
          <button class="icon-btn" onclick="deleteMasterItem('posts', ${p.id})">🗑</button>
        </td></tr>
      `).join('')}</tbody></table></div></div>`;
  } else if (MASTER_SUBTAB === 'cells') {
    box.innerHTML = `<div class="card"><div class="table-wrap"><table>
      <thead><tr><th>Cell Name</th><th>Status</th><th></th></tr></thead>
      <tbody>${BOOT.master.cells.map(c => `
        <tr><td><b>${esc(c.name)}</b></td><td><span class="badge ${c.is_hidden ? 'gray' : 'green'}">${c.is_hidden ? 'Hidden' : 'Active'}</span></td>
        <td style="text-align:right;"><button class="btn sm outline" onclick="toggleMasterHide('cells', ${c.id}, ${!c.is_hidden})">${c.is_hidden ? 'Show' : 'Hide'}</button><button class="icon-btn" onclick="deleteMasterItem('cells', ${c.id})">🗑</button></td></tr>
      `).join('')}</tbody></table></div></div>`;
  } else if (MASTER_SUBTAB === 'categories') {
    box.innerHTML = `<div class="card"><div class="table-wrap"><table>
      <thead><tr><th>Category</th><th>Caste</th><th>Status</th><th></th></tr></thead>
      <tbody>${BOOT.master.castes.map(cs => `
        <tr><td><span class="badge gold">${esc(cs.category_name)}</span></td><td><b>${esc(cs.name)}</b></td><td><span class="badge ${cs.is_hidden ? 'gray' : 'green'}">${cs.is_hidden ? 'Hidden' : 'Active'}</span></td>
        <td style="text-align:right;"><button class="btn sm outline" onclick="toggleMasterHide('castes', ${cs.id}, ${!cs.is_hidden})">${cs.is_hidden ? 'Show' : 'Hide'}</button><button class="icon-btn" onclick="deleteMasterItem('castes', ${cs.id})">🗑</button></td></tr>
      `).join('')}</tbody></table></div></div>`;
  } else {
    box.innerHTML = `<div class="card" style="max-width:560px;">
      <h3 style="margin-top:0;">Election Target Formula Settings (US-2.4)</h3>
      <p class="hint">Fixed party-wide parameters used across every booth calculation, Target Sheet, and dashboard.</p>
      <div class="row">
        <div class="field"><label>Expected Voter Turnout (%)</label><input type="text" value="${BOOT.targets.turnoutPct}% (Fixed)" disabled></div>
        <div class="field"><label>Booth Win Target (%)</label><input type="text" value="${BOOT.targets.targetPct}% of Total Voters (Fixed)" disabled></div>
      </div>
      <div class="dpdp-notice">Formula: <b>Polled = ceil(Total Voters × 70%)</b> · <b>Win Target = ceil(Total Voters × 38%)</b> (35% half of poll + 3% winning margin). Shortfall = max(Target − Green Marked, 0).</div>
    </div>`;
  }
};

function openAddPostModal() {
  openModal(`
    <h3>Add Post (Designation)</h3>
    <div class="row">
      <div class="field"><label>Level *</label><select id="mpLvl"><option>National</option><option>State</option><option>District</option><option>Halka</option><option>Zone</option><option>Booth</option><option>Cell</option><option>Vidhan Sabha</option><option>Lok Sabha / Rajya Sabha</option></select></div>
      <div class="field"><label>Rank (1 = highest) *</label><input type="number" id="mpRank" value="1"></div>
    </div>
    <div class="field"><label>Post Name *</label><input type="text" id="mpName" placeholder="e.g. President"></div>
    <div class="actions"><button class="btn outline" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveNewPost()">Save</button></div>
  `);
}
async function saveNewPost() {
  try { await api('/api/master/posts', { method: 'POST', body: JSON.stringify({ level: document.getElementById('mpLvl').value, rank: document.getElementById('mpRank').value, name: document.getElementById('mpName').value }) }); closeModal(); await enterPortal(); switchTab('master'); } catch (e) { showToast(e.message); }
}
function openAddCellModal() {
  openModal(`<h3>Add Party Cell</h3><div class="field"><label>Cell Name *</label><input type="text" id="mcName"></div><div class="actions"><button class="btn outline" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveNewCell()">Save</button></div>`);
}
async function saveNewCell() {
  try { await api('/api/master/cells', { method: 'POST', body: JSON.stringify({ name: document.getElementById('mcName').value }) }); closeModal(); await enterPortal(); MASTER_SUBTAB = 'cells'; switchTab('master'); } catch (e) { showToast(e.message); }
}
function openAddCasteModal() {
  openModal(`
    <h3>Add Caste under Category</h3>
    <div class="field"><label>Category *</label><select id="mcsCat">${BOOT.master.categories.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Caste Name *</label><input type="text" id="mcsName"></div>
    <div class="actions"><button class="btn outline" onclick="closeModal()">Cancel</button><button class="btn" onclick="saveNewCaste()">Save</button></div>
  `);
}
async function saveNewCaste() {
  try { await api('/api/master/castes', { method: 'POST', body: JSON.stringify({ category_id: document.getElementById('mcsCat').value, name: document.getElementById('mcsName').value }) }); closeModal(); await enterPortal(); MASTER_SUBTAB = 'categories'; switchTab('master'); } catch (e) { showToast(e.message); }
}
async function toggleMasterHide(type, id, isHidden) {
  await api(`/api/master/${type}/${id}`, { method: 'PUT', body: JSON.stringify({ is_hidden: isHidden }) });
  await enterPortal(); switchTab('master');
}
async function deleteMasterItem(type, id) {
  if (!confirm('Delete this master entry?')) return;
  try { await api(`/api/master/${type}/${id}`, { method: 'DELETE' }); await enterPortal(); switchTab('master'); } catch (e) { showToast(e.message); }
}
function exportPostsPDF() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  doc.setFontSize(14); doc.setTextColor(11, 93, 46);
  doc.text('Indian National Lok Dal — Official Party Posts & Hierarchy', 14, 14);
  doc.autoTable({ startY: 22, head: [['Level', 'Rank', 'Designation']], body: BOOT.master.posts.filter(p => !p.is_hidden).map(p => [p.level, p.rank, p.name]), headStyles: { fillColor: [11, 93, 46] } });
  stampPdfWatermark(doc);
  doc.save('INLD_Party_Posts.pdf');
}

/* ============================= EPIC 6: IMPORT CENTER (PDF, EXCEL, HISTORY & UNDO) ============================= */
PANEL_RENDERERS.imports = async function (el) {
  const histRes = await api('/api/imports');
  el.innerHTML = `
  <div class="section-head">
    <div><h2>Import Center (PDF &amp; Excel)</h2><p>Directly import old Office Bearer PDFs (with editable review screen), bulk People Excel sheets, or safely Undo an import.</p></div>
  </div>

  <div class="grid cols-2" style="margin-bottom:16px;">
    <div class="card">
      <h3 style="margin:0 0 6px; font-size:16px;">1. Import Office Bearers directly from PDF (US-6.1)</h3>
      <p class="hint">No manual PDF→Excel conversion needed. Upload PDF, review highlighted rows, fix unmatched areas, and save.</p>
      <input type="file" accept=".pdf" onchange="handlePdfImportParse(event)">
      <div id="pdfReviewBox" style="margin-top:12px;"></div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 6px; font-size:16px;">2. Import People from Excel (US-6.2)</h3>
      <p class="hint">Upload district lists or old Excel backups with full mobile duplicate check and error reporting.</p>
      <div style="display:flex; gap:8px; margin-bottom:10px;">
        <button class="btn sm outline" onclick="downloadPeopleExcelTemplate()">⇩ Download Template</button>
      </div>
      <input type="file" accept=".xlsx,.xls,.csv" onchange="handlePeopleExcelPreview(event)">
      <div id="excelPeopleReviewBox" style="margin-top:12px;"></div>
    </div>
  </div>

  <div class="card">
    <h3 style="margin:0 0 10px; font-size:16px;">Import History &amp; Safe Undo (US-6.3)</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>File Name</th><th>Type</th><th>Uploaded By</th><th>Date</th><th>Saved / Failed</th><th>Status</th><th></th></tr></thead>
      <tbody>
        ${histRes.batches.map(b => `
          <tr>
            <td><b>${esc(b.file_name)}</b></td>
            <td><span class="badge gray">${esc(b.import_type)}</span></td>
            <td>${esc(b.uploaded_by_name || '—')}</td>
            <td>${new Date(b.created_at).toLocaleString('en-IN')}</td>
            <td><b style="color:var(--primary)">${fmt(b.saved_rows)}</b> / <span style="color:var(--red)">${fmt(b.failed_rows)}</span></td>
            <td><span class="badge ${b.status === 'completed' ? 'green' : b.status === 'undone' ? 'gray' : 'amber'}">${esc(b.status)}</span></td>
            <td style="text-align:right;">
              ${b.status === 'completed' && (b.import_type.startsWith('people') || b.import_type === 'voters') ? `<button class="btn sm danger" onclick="undoImportBatch('${b.id}')">↶ Undo Import</button>` : ''}
            </td>
          </tr>
        `).join('') || '<tr><td colspan="7" class="empty">No imports recorded yet.</td></tr>'}
      </tbody>
    </table></div>
  </div>
  `;
};

function downloadPeopleExcelTemplate() {
  const aoa = [
    ['District', 'Constituency', 'Name', 'Fathers Name', 'DOB', 'Mobile', 'WhatsApp', 'Gender', 'Level of Post', 'Post', 'Cell', 'Zone', 'Village', 'Booth Number', 'Category', 'Caste', 'Email', 'Address', 'City', 'Pin Code'],
    ['Fatehabad', 'Fatehabad', 'Ravikant', 'Ram Singh', '1990-03-12', '9812345601', '9812345601', 'Male', 'Booth', 'Incharge', 'Youth Cell', 'FATEHABAD SHEHRI', 'KASBA FATEHABAD', 10, 'BC', 'Saini', 'ravi@example.com', 'Fatehabad', 'Fatehabad', '125050']
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'PeopleTemplate');
  XLSX.writeFile(wb, 'INLD_People_Import_Template.xlsx');
}

async function handlePdfImportParse(evt) {
  const file = evt.target.files[0]; if (!file) return;
  const fd = new FormData(); fd.append('file', file);
  document.getElementById('pdfReviewBox').innerHTML = '<div class="hint">Parsing PDF…</div>';
  try {
    const res = await api('/api/people/import-pdf-parse', { method: 'POST', body: fd });
    window._pdfRows = res.rows || [];
    window._pdfFile = res.fileName;
    const constOpts = ['<option value="">Select Constituency…</option>'].concat(BOOT.areas.constituencies.map(c => `<option value="${c.id}" data-dist="${c.district_id}">${esc(c.name)} (${esc(c.district_name)})</option>`)).join('');
    document.getElementById('pdfReviewBox').innerHTML = `
      <div class="hint" style="margin-bottom:8px;">Read <b>${res.totalRead}</b> rows (${res.flaggedCount} highlighted for review).</div>
      <div class="table-wrap" style="max-height:240px; overflow-y:auto;"><table>
        <thead><tr><th>Name</th><th>Mobile</th><th>Constituency</th><th>Status</th></tr></thead>
        <tbody>${window._pdfRows.slice(0, 50).map((r, i) => `
          <tr style="${r.doubtful ? 'background:var(--amber-soft)' : ''}">
            <td><input type="text" value="${esc(r.name)}" onchange="window._pdfRows[${i}].name=this.value"></td>
            <td><input type="text" value="${esc(r.mobile)}" onchange="window._pdfRows[${i}].mobile=this.value" style="width:105px;"></td>
            <td><select onchange="const o=this.selectedOptions[0]; window._pdfRows[${i}].constituency_id=this.value; window._pdfRows[${i}].district_id=o.dataset.dist;">${constOpts}</select></td>
            <td style="font-size:11px;">${r.flags.join('; ') || 'OK'}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>
      ${window._pdfRows.length ? `<button class="btn sm" style="margin-top:8px;" onclick="saveReviewedImport('people_pdf', window._pdfFile, window._pdfRows)">✓ Save Reviewed PDF Records</button>` : ''}
    `;
  } catch (err) { showToast(err.message); }
}

async function handlePeopleExcelPreview(evt) {
  const file = evt.target.files[0]; if (!file) return;
  const fd = new FormData(); fd.append('file', file);
  document.getElementById('excelPeopleReviewBox').innerHTML = '<div class="hint">Analyzing Excel file…</div>';
  try {
    const res = await api('/api/people/import-excel-preview', { method: 'POST', body: fd });
    window._adminExcelPreview = res;
    document.getElementById('excelPeopleReviewBox').innerHTML = `
      <div class="hint">Sheet: <b>${esc(res.selectedSheet)}</b> · Ready: <b style="color:var(--primary)">${fmt(res.goodCount)}</b> (OB: ${fmt(res.officeBearersCount)}, Workers: ${fmt(res.workersCount)}) · Duplicates: <b>${fmt(res.duplicateDbCount + res.duplicateFileCount)}</b> · Errors: <b style="color:var(--red)">${fmt(res.errorCount)}</b></div>
      <div style="display:flex; gap:8px; margin-top:8px; flex-wrap:wrap;">
        <button class="btn sm outline" onclick="openAdminPeopleExcelUploadModal(window._adminExcelPreview)">🔍 Open Full Preview</button>
        ${res.goodCount ? `<button class="btn sm" onclick="commitAdminExcelImport('skip', 'imports')">✓ Save ${fmt(res.goodCount)} Records</button>` : ''}
      </div>
    `;
  } catch (err) {
    document.getElementById('excelPeopleReviewBox').innerHTML = `<div class="err-msg">${esc(err.message)}</div>`;
    showToast(err.message);
  }
}

async function saveReviewedImport(importType, fileName, rows) {
  try {
    const res = await api('/api/people/import-save', { method: 'POST', body: JSON.stringify({ importType, fileName, rows }) });
    showToast(`Saved ${res.saved} records (${res.skippedCount} skipped)`);
    switchTab('imports');
  } catch (err) { showToast(err.message); }
}

async function undoImportBatch(id) {
  if (!confirm('Undo this import? Only records created by this batch that were not edited since will be removed.')) return;
  try {
    const res = await api(`/api/imports/${id}/undo`, { method: 'POST', body: JSON.stringify({}) });
    showToast(`Undo complete: removed ${res.removed}, kept ${res.keptEdited} edited records`);
    switchTab('imports');
  } catch (err) { showToast(err.message); }
}

/* ============================= EPIC 13: IMMUTABLE AUDIT LOG (US-13.2) ============================= */
let AUDIT_FILTERS = { user_q: '', module: '', date_from: '', date_to: '', page: 1 };
PANEL_RENDERERS.audit = async function (el) {
  const qs = new URLSearchParams({ page: String(AUDIT_FILTERS.page) });
  if (AUDIT_FILTERS.user_q) qs.set('user_q', AUDIT_FILTERS.user_q);
  if (AUDIT_FILTERS.module) qs.set('module', AUDIT_FILTERS.module);
  if (AUDIT_FILTERS.date_from) qs.set('date_from', AUDIT_FILTERS.date_from);
  if (AUDIT_FILTERS.date_to) qs.set('date_to', AUDIT_FILTERS.date_to);
  const res = await api(`/api/audit-logs?${qs.toString()}`);

  el.innerHTML = `
  <div class="section-head">
    <div><h2>Immutable Audit Log</h2><p>Append-only security trail of every add, edit, delete, green mark, export, and login change. Cannot be modified or deleted.</p></div>
  </div>
  <div class="search-row">
    <input type="text" placeholder="Filter by user name" value="${esc(AUDIT_FILTERS.user_q)}" onchange="AUDIT_FILTERS.user_q=this.value; AUDIT_FILTERS.page=1; switchTab('audit');">
    <select onchange="AUDIT_FILTERS.module=this.value; AUDIT_FILTERS.page=1; switchTab('audit');">
      <option value="">All Modules</option>
      <option value="auth" ${AUDIT_FILTERS.module === 'auth' ? 'selected' : ''}>Auth / Login</option>
      <option value="users" ${AUDIT_FILTERS.module === 'users' ? 'selected' : ''}>Users &amp; Roles</option>
      <option value="rbac" ${AUDIT_FILTERS.module === 'rbac' ? 'selected' : ''}>RBAC</option>
      <option value="voters" ${AUDIT_FILTERS.module === 'voters' ? 'selected' : ''}>Voters / Green Mark</option>
      <option value="worker" ${AUDIT_FILTERS.module === 'worker' ? 'selected' : ''}>Workers</option>
      <option value="office_bearer" ${AUDIT_FILTERS.module === 'office_bearer' ? 'selected' : ''}>Office Bearers</option>
      <option value="campaign" ${AUDIT_FILTERS.module === 'campaign' ? 'selected' : ''}>Campaign</option>
      <option value="import" ${AUDIT_FILTERS.module === 'import' ? 'selected' : ''}>Imports</option>
    </select>
    <input type="date" value="${esc(AUDIT_FILTERS.date_from)}" onchange="AUDIT_FILTERS.date_from=this.value; switchTab('audit');" style="max-width:150px;">
    <input type="date" value="${esc(AUDIT_FILTERS.date_to)}" onchange="AUDIT_FILTERS.date_to=this.value; switchTab('audit');" style="max-width:150px;">
    <span class="hint" style="margin-left:auto;">${fmt(res.total)} entries</span>
  </div>
  <div class="card"><div class="table-wrap"><table>
    <thead><tr><th>Time</th><th>User</th><th>Role</th><th>Action</th><th>Summary</th><th>IP</th></tr></thead>
    <tbody>
      ${res.logs.map(l => `
        <tr>
          <td style="white-space:nowrap; font-size:11.5px;">${new Date(l.created_at).toLocaleString('en-IN')}</td>
          <td><b>${esc(l.user_name || 'System')}</b></td>
          <td><span class="badge gray">${esc(l.user_role || '')}</span></td>
          <td><span class="badge gold">${esc(l.action)}</span></td>
          <td>${esc(l.summary)}</td>
          <td style="font-family:monospace; font-size:11px;">${esc(l.ip_address || '')}</td>
        </tr>
      `).join('') || '<tr><td colspan="6" class="empty">No audit entries match.</td></tr>'}
    </tbody>
  </table></div></div>
  `;
};

/* ============================= MAPS ============================= */
PANEL_RENDERERS.maps = async function (el) {
  const res = await api('/api/maps');
  const maps = res.maps;
  const vEntries = Object.keys(maps.villages || {});
  el.innerHTML = `
  <div class="section-head"><div><h2>Constituency &amp; Village Maps</h2><p>Field reference maps.</p></div></div>
  <div class="card" style="margin-bottom:14px;">
    <h3 style="margin-top:0; font-size:16px;">Constituency Map</h3>
    ${maps.constituency ? `<div class="map-tile" style="max-width:440px;"><img src="${maps.constituency}"><div class="cap"><span>Constituency Map</span>${hasPerm('maps_manage') ? `<button class="icon-btn" onclick="deleteMap('constituency')">🗑</button>` : ''}</div></div>` :
      (hasPerm('maps_manage') ? `<input type="file" accept="image/*" onchange="uploadConstMap(event)">` : '<div class="hint">No map uploaded yet.</div>')}
  </div>
  <div class="card">
    <h3 style="margin-top:0; font-size:16px;">Village Road Maps (${vEntries.length})</h3>
    <div class="grid cols-4">${vEntries.map(n => `<div class="map-tile"><img src="${maps.villages[n]}"><div class="cap"><span>${esc(n)}</span>${hasPerm('maps_manage') ? `<button class="icon-btn" onclick="deleteMap('village:${esc(n)}')">🗑</button>` : ''}</div></div>`).join('') || '<div class="empty" style="grid-column:1/-1;">No village maps uploaded.</div>'}</div>
  </div>
  `;
};
async function uploadConstMap(evt) {
  const f = evt.target.files[0]; if (!f) return;
  const imageData = await fileToBase64(f);
  await api('/api/maps', { method: 'POST', body: JSON.stringify({ type: 'constituency', imageData }) });
  showToast('Map uploaded'); switchTab('maps');
}
async function deleteMap(key) {
  await api(`/api/maps?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
  switchTab('maps');
}

/* ============================= MY PROFILE (US-1.4) ============================= */
let _profilePhotoData = null;
PANEL_RENDERERS.profile = async function (el) {
  const u = CURRENT_USER;
  _profilePhotoData = u.photo || null;
  const areaStr = [u.state_name || 'Haryana', u.district_name, u.constituency_name, u.zone_name, u.booth_no ? `Booth ${u.booth_no}` : '', u.cell_name].filter(Boolean).join(' → ');

  el.innerHTML = `
  <div class="section-head"><div><h2>My Profile</h2><p>Role and Area are controlled by Admin. You may update your photo, password, or mobile (OTP required).</p></div></div>
  <div class="grid cols-2">
    <div class="card">
      <h3 style="margin-top:0; font-size:16px;">Account &amp; Role (Read-Only)</h3>
      <div class="row">
        <div class="field"><label>Username</label><input type="text" value="${esc(u.username)}" disabled></div>
        <div class="field"><label>Role</label><input type="text" value="${esc(u.role_label)}" disabled></div>
      </div>
      <div class="field"><label>Assigned Area / Scope</label><input type="text" value="${esc(areaStr)}" disabled></div>
      <div class="field"><label>Full Name</label><input type="text" id="prName" value="${esc(u.name)}"></div>
      <div class="field"><label>Profile Photo (JPG/PNG &lt; 2MB)</label><input type="file" accept="image/*" onchange="handleProfilePhoto(event)"></div>
      <hr style="border:none;border-top:1px solid var(--line);margin:14px 0;">
      <h4 style="margin:0 0 8px;">Change Mobile Number (OTP Verified)</h4>
      <div class="row">
        <div class="field"><label>Mobile</label><input type="tel" id="prMob" maxlength="10" value="${esc(u.mobile || '')}"></div>
        <div class="field"><button class="btn outline sm" onclick="requestProfileMobOtp()">Send OTP to New Mobile</button></div>
      </div>
      <div id="prMobHint" class="hint" style="color:var(--primary); font-weight:600; margin-bottom:8px;"></div>
      <div class="field"><label>Mobile Change OTP (only if changing mobile)</label><input type="text" id="prMobOtp" maxlength="6"></div>
      <button class="btn" onclick="saveProfile()">Save Profile</button>
    </div>

    <div class="card">
      <h3 style="margin-top:0; font-size:16px;">Change Password</h3>
      <div class="field"><label>Current Password</label><input type="password" id="prOldPass"></div>
      <div class="field"><label>New Password (8+ chars with letters &amp; number)</label><input type="password" id="prNewPass"></div>
      <button class="btn gold" onclick="saveProfilePassword()">Update Password</button>
    </div>
  </div>
  `;
};
async function handleProfilePhoto(evt) {
  const f = evt.target.files[0]; if (!f) return;
  try { _profilePhotoData = await processPassportPhoto(f); showToast('Photo ready — click Save Profile'); } catch (e) { showToast(e.message); }
}
async function requestProfileMobOtp() {
  const mob = document.getElementById('prMob').value.trim();
  try {
    const r = await api('/api/auth/request-otp', { method: 'POST', body: JSON.stringify({ purpose: 'change_mobile', mobile: mob }) });
    document.getElementById('prMobHint').textContent = r.message + (r.devOtp ? ` (OTP: ${r.devOtp})` : '');
  } catch (e) { showToast(e.message); }
}
async function saveProfile() {
  try {
    await api('/api/auth/profile', { method: 'PUT', body: JSON.stringify({ name: document.getElementById('prName').value, photo: _profilePhotoData, newMobile: document.getElementById('prMob').value, mobileOtp: document.getElementById('prMobOtp').value }) });
    showToast('Profile saved'); await enterPortal(); switchTab('profile');
  } catch (e) { showToast(e.message); }
}
async function saveProfilePassword() {
  try {
    await api('/api/auth/profile', { method: 'PUT', body: JSON.stringify({ oldPassword: document.getElementById('prOldPass').value, newPassword: document.getElementById('prNewPass').value }) });
    showToast('Password updated successfully');
    document.getElementById('prOldPass').value = ''; document.getElementById('prNewPass').value = '';
  } catch (e) { showToast(e.message); }
}
