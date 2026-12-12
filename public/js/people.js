/* ============================= PEOPLE (OFFICE BEARERS & WORKERS) — EPICS 5, 7, 8 ============================= */
let PEOPLE_FILTERS = {
  person_type: 'both',
  district_id: '', constituency_id: '', zone_id: '', village_id: '', booth_id: '',
  post_level: '', post_ids: '', cell_ids: '', gender: '',
  category_names: '', caste_names: '', min_age: '', max_age: '',
  dob_from: '', dob_to: '', name: '', father_name: '', mobile: '',
  has_photo: '', has_login: '', added_by: '', added_from: '', added_to: '',
  status: 'active', page: 1
};
let OB_VIEW_MODE = 'cards'; // 'cards' | 'table' (US-5.4 AC1)
let SHOW_ADV_FILTERS = false;
let LAST_PEOPLE_ROWS = [];

function buildPeopleQuery(overrideType = null, all = false) {
  const qs = new URLSearchParams();
  const f = PEOPLE_FILTERS;
  const distId = AREA_CTX.district_id || f.district_id;
  const constId = AREA_CTX.constituency_id || f.constituency_id;
  const zoneId = AREA_CTX.zone_id || f.zone_id;

  if (distId) qs.set('district_id', distId);
  if (constId) qs.set('constituency_id', constId);
  if (zoneId) qs.set('zone_id', zoneId);
  if (f.village_id) qs.set('village_id', f.village_id);
  if (f.booth_id) qs.set('booth_id', f.booth_id);

  const pType = overrideType || f.person_type;
  if (pType && pType !== 'both') qs.set('person_type', pType);
  if (f.post_level) qs.set('post_level', f.post_level);
  if (f.post_ids) qs.set('post_ids', f.post_ids);
  const effCell = AREA_CTX.cell_id || f.cell_ids;
  if (effCell) qs.set('cell_ids', effCell);
  if (f.gender) qs.set('gender', f.gender);
  if (f.category_names) qs.set('category_names', f.category_names);
  if (f.caste_names) qs.set('caste_names', f.caste_names);
  if (f.min_age) qs.set('min_age', f.min_age);
  if (f.max_age) qs.set('max_age', f.max_age);
  if (f.dob_from) qs.set('dob_from', f.dob_from);
  if (f.dob_to) qs.set('dob_to', f.dob_to);
  if (f.name) qs.set('name', f.name);
  if (f.father_name) qs.set('father_name', f.father_name);
  if (f.mobile) qs.set('mobile', f.mobile);
  if (f.has_photo) qs.set('has_photo', f.has_photo);
  if (f.has_login) qs.set('has_login', f.has_login);
  if (f.added_by) qs.set('added_by', f.added_by);
  if (f.added_from) qs.set('added_from', f.added_from);
  if (f.added_to) qs.set('added_to', f.added_to);
  if (f.status) qs.set('status', f.status);
  if (all) qs.set('all', 'true');
  else qs.set('page', String(f.page || 1));
  return qs;
}

function clearPeopleFilters() {
  Object.assign(PEOPLE_FILTERS, {
    village_id: '', booth_id: '', post_level: '', post_ids: '', cell_ids: '', gender: '',
    category_names: '', caste_names: '', min_age: '', max_age: '', dob_from: '', dob_to: '',
    name: '', father_name: '', mobile: '', has_photo: '', has_login: '',
    added_by: '', added_from: '', added_to: '', status: 'active', page: 1
  });
  switchTab(ACTIVE_TAB);
}

function renderPeopleFilterBar(isOB) {
  const f = PEOPLE_FILTERS;
  const cellsOpts = BOOT.master.cells.filter(c => !c.is_hidden).map(c => `<option value="${c.id}" ${f.cell_ids === String(c.id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const catsOpts = BOOT.master.categories.filter(c => !c.is_hidden).map(c => `<option value="${esc(c.name)}" ${f.category_names === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  const postsOpts = BOOT.master.posts.filter(p => !p.is_hidden).map(p => `<option value="${p.id}" ${f.post_ids === String(p.id) ? 'selected' : ''}>${esc(p.level)} — ${esc(p.name)}</option>`).join('');

  return `
  <div class="filter-box">
    <div class="search-row" style="margin-bottom:${SHOW_ADV_FILTERS ? '10px' : '0'};">
      <input type="text" placeholder="Search name / ID" value="${esc(f.name)}" onchange="PEOPLE_FILTERS.name=this.value; PEOPLE_FILTERS.page=1; switchTab(ACTIVE_TAB);">
      <input type="text" placeholder="Mobile" value="${esc(f.mobile)}" onchange="PEOPLE_FILTERS.mobile=this.value; PEOPLE_FILTERS.page=1; switchTab(ACTIVE_TAB);" style="max-width:140px;">
      <select onchange="PEOPLE_FILTERS.gender=this.value; PEOPLE_FILTERS.page=1; switchTab(ACTIVE_TAB);" style="max-width:130px;">
        <option value="">All Genders</option>
        <option value="Male" ${f.gender === 'Male' ? 'selected' : ''}>Male</option>
        <option value="Female" ${f.gender === 'Female' ? 'selected' : ''}>Female</option>
        <option value="Other" ${f.gender === 'Other' ? 'selected' : ''}>Other</option>
      </select>
      <select onchange="PEOPLE_FILTERS.category_names=this.value; PEOPLE_FILTERS.page=1; switchTab(ACTIVE_TAB);" style="max-width:145px;">
        <option value="">All Categories</option>${catsOpts}
      </select>
      <select onchange="PEOPLE_FILTERS.cell_ids=this.value; PEOPLE_FILTERS.page=1; switchTab(ACTIVE_TAB);" style="max-width:165px;">
        <option value="">All Cells</option>${cellsOpts}
      </select>
      <button class="btn sm outline" onclick="SHOW_ADV_FILTERS=!SHOW_ADV_FILTERS; switchTab(ACTIVE_TAB);">${SHOW_ADV_FILTERS ? '▲ Less Filters' : '▼ More Filters (17)'}</button>
      <button class="btn sm outline" onclick="clearPeopleFilters()">Clear All</button>
    </div>
    ${SHOW_ADV_FILTERS ? `
    <div class="row" style="border-top:1px solid var(--line); padding-top:10px;">
      <div><label>Father's Name</label><input type="text" value="${esc(f.father_name)}" onchange="PEOPLE_FILTERS.father_name=this.value; switchTab(ACTIVE_TAB);"></div>
      <div><label>Post / Designation</label><select onchange="PEOPLE_FILTERS.post_ids=this.value; switchTab(ACTIVE_TAB);"><option value="">All Posts</option>${postsOpts}</select></div>
      <div><label>Min Age</label><input type="number" value="${esc(f.min_age)}" onchange="PEOPLE_FILTERS.min_age=this.value; switchTab(ACTIVE_TAB);"></div>
      <div><label>Max Age</label><input type="number" value="${esc(f.max_age)}" onchange="PEOPLE_FILTERS.max_age=this.value; switchTab(ACTIVE_TAB);"></div>
      <div><label>DOB From</label><input type="date" value="${esc(f.dob_from)}" onchange="PEOPLE_FILTERS.dob_from=this.value; switchTab(ACTIVE_TAB);"></div>
      <div><label>DOB To</label><input type="date" value="${esc(f.dob_to)}" onchange="PEOPLE_FILTERS.dob_to=this.value; switchTab(ACTIVE_TAB);"></div>
      <div><label>Has Photo</label>
        <select onchange="PEOPLE_FILTERS.has_photo=this.value; switchTab(ACTIVE_TAB);">
          <option value="">Any</option><option value="yes" ${f.has_photo === 'yes' ? 'selected' : ''}>Yes</option><option value="no" ${f.has_photo === 'no' ? 'selected' : ''}>Missing Photo</option>
        </select>
      </div>
      <div><label>Has Login</label>
        <select onchange="PEOPLE_FILTERS.has_login=this.value; switchTab(ACTIVE_TAB);">
          <option value="">Any</option><option value="yes" ${f.has_login === 'yes' ? 'selected' : ''}>Yes</option><option value="no" ${f.has_login === 'no' ? 'selected' : ''}>No</option>
        </select>
      </div>
      <div><label>Added By</label><input type="text" value="${esc(f.added_by)}" onchange="PEOPLE_FILTERS.added_by=this.value; switchTab(ACTIVE_TAB);"></div>
      <div><label>Status</label>
        <select onchange="PEOPLE_FILTERS.status=this.value; switchTab(ACTIVE_TAB);">
          <option value="active" ${f.status === 'active' ? 'selected' : ''}>Active</option>
          <option value="deleted" ${f.status === 'deleted' ? 'selected' : ''}>Soft Deleted</option>
        </select>
      </div>
    </div>` : ''}
  </div>`;
}

let UNIFIED_PEOPLE_MODE = 'both'; // 'both' | 'worker' | 'office_bearer'
let PEOPLE_VIEW_MODE = 'table';   // 'table' | 'cards'

function openUnifiedPeople(mode = 'both') {
  UNIFIED_PEOPLE_MODE = mode;
  PEOPLE_VIEW_MODE = mode === 'office_bearer' ? 'cards' : 'table';
  PEOPLE_FILTERS.page = 1;
  switchTab('workers');
}

// Unified Workers & Office Bearers Screen (Opens in ONE key — Client Feedback #8 & #9)
PANEL_RENDERERS.workers = async function (el) {
  const qs = buildPeopleQuery(UNIFIED_PEOPLE_MODE);
  const res = await api(`/api/people?${qs.toString()}`);
  LAST_PEOPLE_ROWS = res.people || [];

  const titleLabel = UNIFIED_PEOPLE_MODE === 'office_bearer'
    ? 'Office Bearers'
    : UNIFIED_PEOPLE_MODE === 'worker'
      ? 'Workers'
      : 'Workers & Office Bearers';

  el.innerHTML = `
  <div class="section-head">
    <div>
      <h2>${titleLabel} <span class="badge green">${fmt(res.total)}</span></h2>
      <p>View and manage Workers and Office Bearers together from one screen. Click any record for full profile.</p>
    </div>
    <div class="head-actions">
      <div class="seg-switch">
        <button class="${UNIFIED_PEOPLE_MODE === 'both' ? 'active' : ''}" onclick="UNIFIED_PEOPLE_MODE='both'; PEOPLE_FILTERS.page=1; switchTab('workers');">All</button>
        <button class="${UNIFIED_PEOPLE_MODE === 'worker' ? 'active' : ''}" onclick="UNIFIED_PEOPLE_MODE='worker'; PEOPLE_FILTERS.page=1; switchTab('workers');">Workers</button>
        <button class="${UNIFIED_PEOPLE_MODE === 'office_bearer' ? 'active' : ''}" onclick="UNIFIED_PEOPLE_MODE='office_bearer'; PEOPLE_FILTERS.page=1; switchTab('workers');">Office Bearers</button>
      </div>
      <button class="btn sm ${PEOPLE_VIEW_MODE === 'table' ? '' : 'outline'}" onclick="PEOPLE_VIEW_MODE='table'; switchTab('workers');">☰ Table</button>
      <button class="btn sm ${PEOPLE_VIEW_MODE === 'cards' ? '' : 'outline'}" onclick="PEOPLE_VIEW_MODE='cards'; switchTab('workers');">⊞ Cards</button>
      ${hasPerm('idcards_generate') ? `<button class="btn sm outline" onclick="openBulkIdCardsFromCurrentFilter(UNIFIED_PEOPLE_MODE)">▭ Bulk ID Cards</button>` : ''}
      ${hasPerm('export_data') ? `
        <button class="btn sm outline" onclick="exportPeopleExcel(UNIFIED_PEOPLE_MODE)">⇩ Excel</button>
        <button class="btn sm outline" onclick="exportPeoplePDF(UNIFIED_PEOPLE_MODE)">⇩ PDF</button>
      ` : ''}
      ${CURRENT_USER?.role_key === 'admin' ? `<button class="btn sm outline" style="border-color:var(--primary);color:var(--primary-dark);font-weight:600;" onclick="openAdminPeopleExcelUploadModal()">⇪ Upload Excel</button>` : ''}
      ${hasPerm('people_add') ? `<button class="btn sm gold" onclick="openPersonFormModal()">＋ Add Worker / OB</button>` : ''}
    </div>
  </div>
  ${renderPeopleFilterBar(UNIFIED_PEOPLE_MODE === 'office_bearer')}
  ${PEOPLE_VIEW_MODE === 'cards' ? `
    <div class="photo-card-grid">
      ${LAST_PEOPLE_ROWS.map(p => `
        <div class="person-card" onclick="openPersonDetailModal('${p.id}')">
          ${p.photo ? `<img class="avatar" src="${p.photo}">` : `<div class="avatar">${p.person_type === 'office_bearer' ? '★' : '☺'}</div>`}
          <div style="min-width:0; flex:1;">
            <span class="badge ${p.person_type === 'office_bearer' ? 'gold' : 'green'}" style="margin-bottom:4px;">${p.post_name ? `${p.post_level ? esc(p.post_level) + ': ' : ''}${esc(p.post_name)}` : 'Worker'}</span>
            <div style="font-weight:700; font-size:14.5px; color:var(--primary-dark);">${esc(p.name)}</div>
            <div class="hint" style="margin:2px 0;">${esc(p.constituency_name || p.district_name || p.party_zone || 'Haryana')}${p.booth_no ? ' · Booth ' + p.booth_no : (p.district_name && p.constituency_name ? ' · ' + esc(p.district_name) : '')}</div>
            <div style="font-size:12px; font-weight:600; margin-top:4px;">📞 ${esc(p.mobile || '—')}</div>
            ${p.cell_name ? `<span class="badge green" style="margin-top:4px;">${esc(p.cell_name)}</span>` : ''}
          </div>
        </div>
      `).join('') || '<div class="card empty" style="grid-column:1/-1;">No matching workers or office bearers found.</div>'}
    </div>
  ` : `
  <div class="card">
    <div class="table-wrap">
      <table>
        <thead><tr>
          <th>Photo</th><th>Name</th><th>Father's Name</th><th>District / Halka</th><th>Cell / Caste</th><th>Mobile</th>
          <th>Village / Booth</th><th>Zone</th><th>Post / Role</th><th></th>
        </tr></thead>
        <tbody>
          ${LAST_PEOPLE_ROWS.map(p => `
            <tr style="cursor:pointer" onclick="openPersonDetailModal('${p.id}')">
              <td>${p.photo ? `<img class="photo-thumb" src="${p.photo}">` : `<div class="photo-thumb" style="display:flex;align-items:center;justify-content:center;color:#9eb3a5;">☺</div>`}</td>
              <td><b>${esc(p.name)}</b><div class="hint" style="margin:0">${esc(p.member_code || '')}</div></td>
              <td>${esc(p.father_name || '—')}</td>
              <td>
                <div><b>${esc(p.district_name || 'State / HQ')}</b></div>
                <div class="hint" style="margin:0">${esc(p.constituency_name || '—')}</div>
              </td>
              <td>
                ${p.cell_name ? `<span class="badge green">${esc(p.cell_name)}</span>` : '—'}
                ${p.caste_name || p.category_name ? `<div class="hint" style="margin:2px 0 0">${esc(p.caste_name || p.category_name)}</div>` : ''}
              </td>
              <td>${esc(p.mobile || '—')}</td>
              <td>${esc(p.village_name || '—')}${p.booth_no ? ` · <b>B-${p.booth_no}</b>` : ''}</td>
              <td>${esc(p.zone_name || p.party_zone || '—')}</td>
              <td>
                ${p.post_name
                  ? `<span class="badge gold">${p.post_level ? esc(p.post_level) + ': ' : ''}${esc(p.post_name)}</span>${p.post_name_hi && p.post_name_hi !== p.post_name ? `<div class="hint" style="margin:2px 0 0">${esc(p.post_name_hi)}</div>` : ''}`
                  : '<span class="badge green">Worker</span>'}
              </td>
              <td style="text-align:right; white-space:nowrap;" onclick="event.stopPropagation()">
                ${hasPerm('idcards_generate') ? `<button class="icon-btn" title="ID Card" onclick="openSingleIdCard('${p.id}')">▭</button>` : ''}
                ${hasPerm('people_edit') ? `<button class="icon-btn" title="Edit" onclick="openPersonFormModal('${p.id}')">✎</button>` : ''}
                ${hasPerm('people_move') ? `<button class="icon-btn" title="Move Booth" onclick="openMoveBoothModal('${p.id}')">⇄</button>` : ''}
                ${hasPerm('people_delete') && !p.is_deleted ? `<button class="icon-btn" title="Soft Delete" onclick="openSoftDeletePersonModal('${p.id}')">🗑</button>` : ''}
              </td>
            </tr>
          `).join('') || '<tr><td colspan="10" class="empty">No matching workers or office bearers found.</td></tr>'}
        </tbody>
      </table>
    </div>
    ${res.pages > 1 ? `
      <div style="display:flex; justify-content:center; gap:8px; margin-top:14px; align-items:center;">
        <button class="btn sm outline" onclick="PEOPLE_FILTERS.page=Math.max(1,PEOPLE_FILTERS.page-1); switchTab('workers');" ${res.page <= 1 ? 'disabled' : ''}>← Prev</button>
        <span class="hint">Page ${res.page} of ${res.pages} (${fmt(res.total)} total)</span>
        <button class="btn sm outline" onclick="PEOPLE_FILTERS.page=Math.min(${res.pages},PEOPLE_FILTERS.page+1); switchTab('workers');" ${res.page >= res.pages ? 'disabled' : ''}>Next →</button>
      </div>` : ''}
  </div>`}
  `;
};

// Keep alias in case any deep link opens office_bearers directly
PANEL_RENDERERS.office_bearers = async function (el) {
  UNIFIED_PEOPLE_MODE = 'office_bearer';
  PEOPLE_VIEW_MODE = 'cards';
  await PANEL_RENDERERS.workers(el);
};

/* ============================= COMMON ADD / EDIT PERSON FORM (US-5.1, US-5.2, US-5.3, US-13.1) ============================= */
let _personFormPhoto = null;

async function openPersonFormModal(editId = null) {
  let p = null;
  if (editId) {
    const r = await api(`/api/people/${editId}`);
    p = r.person;
  }
  _personFormPhoto = p ? p.photo : null;

  const lockedDist = CURRENT_USER.role_key !== 'admin' && CURRENT_USER.district_id ? String(CURRENT_USER.district_id) : '';
  const lockedConst = CURRENT_USER.role_key !== 'admin' && CURRENT_USER.constituency_id ? String(CURRENT_USER.constituency_id) : '';
  const initDist = p ? String(p.district_id || '') : (lockedDist || AREA_CTX.district_id || '');
  const initConst = p ? String(p.constituency_id || '') : (lockedConst || AREA_CTX.constituency_id || '');

  const distOpts = ['<option value="">Select District…</option>'].concat(
    BOOT.areas.districts.map(d => `<option value="${d.id}" ${String(d.id) === initDist ? 'selected' : ''}>${esc(d.name)}</option>`)
  ).join('');

  const levels = [...new Set(BOOT.master.posts.filter(x => !x.is_hidden).map(x => x.level))];
  const levelOpts = ['<option value="">— No Post (Save as Worker) —</option>'].concat(
    levels.map(l => `<option value="${esc(l)}" ${p && p.post_level === l ? 'selected' : ''}>${esc(l)}</option>`)
  ).join('');
  const cellOpts = ['<option value="">— None —</option>'].concat(
    BOOT.master.cells.filter(x => !x.is_hidden).map(c => `<option value="${c.id}" ${p && p.cell_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`)
  ).join('');
  const catOpts = ['<option value="">Select Category…</option>'].concat(
    BOOT.master.categories.filter(x => !x.is_hidden).map(c => `<option value="${c.id}" ${p && p.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`)
  ).join('');

  openModal(`
    <h3>${p ? 'Edit Party Member' : 'Add Office Bearer / Worker (Common Form)'}</h3>
    <p class="hint" style="margin-top:-6px; margin-bottom:12px;">Choosing a Post automatically marks the person as an <b>Office Bearer</b>; leaving Post empty saves as a <b>Worker</b>.</p>

    <!-- Step 1: State / District / Constituency (US-5.1 AC1) -->
    <div style="background:var(--primary-soft); padding:10px 12px; border-radius:8px; margin-bottom:12px;">
      <div class="row">
        <div class="field" style="margin:0;"><label>1. State *</label><input type="text" value="Haryana" disabled></div>
        <div class="field" style="margin:0;"><label>2. District *</label>
          <select id="pfDistrict" ${lockedDist ? 'disabled' : ''} onchange="pfOnDistrictChange(this.value)">${distOpts}</select>
        </div>
        <div class="field" style="margin:0;"><label>3. Constituency *</label>
          <select id="pfConstituency" ${lockedConst ? 'disabled' : ''} onchange="pfOnConstChange(this.value)"></select>
        </div>
      </div>
    </div>

    <div id="pfRestBody">
      <div class="row">
        <div class="field"><label>4. Full Name (Hindi/English) *</label><input type="text" id="pfName" value="${esc(p ? p.name : '')}"></div>
        <div class="field"><label>5. Father's / Husband's Name *</label><input type="text" id="pfFather" value="${esc(p ? p.father_name : '')}"></div>
      </div>

      <div class="row">
        <div class="field"><label>6. Date of Birth <span id="pfAgePreview" style="color:var(--primary)"></span></label>
          <input type="date" id="pfDob" value="${p && p.dob ? String(p.dob).slice(0, 10) : ''}" onchange="pfUpdateAge(this.value)">
        </div>
        <div class="field">
          <label>7. Mobile Number (10 digits) *</label>
          <input type="tel" id="pfMobile" maxlength="10" value="${esc(p ? p.mobile || '' : '')}" onblur="pfCheckDuplicateMobile('${p ? p.id : ''}')" placeholder="98XXXXXXXX">
          <div id="pfMobDupAlert" class="err-msg"></div>
        </div>
        <div class="field">
          <label>8. WhatsApp <label style="display:inline; text-transform:none; font-weight:500;"><input type="checkbox" id="pfSameWa" style="width:auto;" onchange="if(this.checked) document.getElementById('pfWhatsapp').value=document.getElementById('pfMobile').value;"> Same</label></label>
          <input type="tel" id="pfWhatsapp" maxlength="10" value="${esc(p ? p.whatsapp || '' : '')}">
        </div>
      </div>

      <div class="row">
        <div class="field"><label>9. Gender *</label>
          <select id="pfGender">
            <option value="Male" ${!p || p.gender === 'Male' ? 'selected' : ''}>Male</option>
            <option value="Female" ${p && p.gender === 'Female' ? 'selected' : ''}>Female</option>
            <option value="Other" ${p && p.gender === 'Other' ? 'selected' : ''}>Other</option>
          </select>
        </div>
        <div class="field"><label>10. Level of Post</label><select id="pfPostLevel" onchange="pfPopulatePosts(this.value)">${levelOpts}</select></div>
        <div class="field"><label>11. Post (Empty = Worker)</label><select id="pfPostId"></select></div>
        <div class="field"><label>12. Party Cell</label><select id="pfCellId">${cellOpts}</select></div>
      </div>

      <div class="row">
        <div class="field"><label>13. Zone *</label><select id="pfZone" onchange="pfOnZoneChange(this.value)"></select></div>
        <div class="field"><label>14. Village *</label><select id="pfVillage" onchange="pfOnVillageChange(this.value)"></select></div>
        <div class="field"><label>15. Booth Number *</label><select id="pfBooth"></select></div>
      </div>

      <div class="row">
        <div class="field"><label>16. Email ID</label><input type="email" id="pfEmail" value="${esc(p ? p.email || '' : '')}"></div>
        <div class="field"><label>17. Category *</label><select id="pfCategory" onchange="pfPopulateCastes(this.value)">${catOpts}</select></div>
        <div class="field"><label>18. Caste</label><select id="pfCaste"></select></div>
      </div>

      <div class="row">
        <div class="field" style="flex:2;"><label>19. Address (Auto-built + Editable)</label><input type="text" id="pfAddress" value="${esc(p ? p.address || '' : '')}"></div>
        <div class="field"><label>20. City</label><input type="text" id="pfCity" value="${esc(p ? p.city || '' : '')}"></div>
        <div class="field"><label>21. Pin Code</label><input type="text" id="pfPincode" maxlength="6" value="${esc(p ? p.pincode || '' : '')}"></div>
      </div>

      <div class="row" style="align-items:center;">
        <div class="field" style="flex:1;">
          <label>22. Passport Photo (JPG/PNG, max 2 MB — Auto Cropped)</label>
          <input type="file" accept="image/jpeg,image/png" onchange="pfHandlePhotoUpload(event)">
        </div>
        <div id="pfPhotoPreview" style="flex:0 0 68px;">
          ${_personFormPhoto ? `<img src="${_personFormPhoto}" style="width:60px;height:75px;object-fit:cover;border-radius:6px;border:1px solid var(--line);">` : ''}
        </div>
      </div>

      <!-- 23. DPDP Consent (US-13.1) -->
      <div class="dpdp-notice" style="margin-top:8px;">
        <label style="display:flex; gap:8px; align-items:flex-start; text-transform:none; color:var(--primary-dark); cursor:pointer; margin:0;">
          <input type="checkbox" id="pfConsent" style="width:auto; margin-top:2px;" ${p ? 'checked' : ''}>
          <span><b>23. DPDP Consent *:</b> The person has been informed that this information is collected solely for INLD party organisation &amp; election work and consents to its storage. (व्यक्ति को सूचित कर दिया गया है कि यह जानकारी केवल इनेलो संगठन कार्य हेतु है और वे इसके लिए सहमत हैं।)</span>
        </label>
      </div>
    </div>

    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn" onclick="submitPersonForm(${p ? `'${p.id}'` : 'null'}, false)">Save Record</button>
      ${!p ? `<button class="btn gold" onclick="submitPersonForm(null, true)">Save &amp; Add Another</button>` : ''}
    </div>
  `, true);

  // Initialize cascading dropdowns
  pfOnDistrictChange(initDist, initConst, p);
  pfPopulatePosts(p ? p.post_level : '', p ? p.post_id : null);
  pfPopulateCastes(p ? p.category_id : '', p ? p.caste_id : null);
  if (p && p.dob) pfUpdateAge(String(p.dob).slice(0, 10));
}

function pfUpdateAge(dobStr) {
  const el = document.getElementById('pfAgePreview');
  if (!dobStr || !el) return;
  const dob = new Date(dobStr);
  if (dob > new Date()) { el.textContent = '(Future date invalid!)'; el.style.color = 'var(--red)'; return; }
  const age = Math.floor((Date.now() - dob.getTime()) / (365.25 * 24 * 3600 * 1000));
  el.textContent = `(${age} yrs)`;
  el.style.color = 'var(--primary)';
}

async function pfCheckDuplicateMobile(excludeId) {
  const mob = document.getElementById('pfMobile').value.replace(/\D/g, '');
  const alertEl = document.getElementById('pfMobDupAlert');
  if (!alertEl) return;
  alertEl.innerHTML = '';
  if (mob.length !== 10) return;
  const res = await api(`/api/people/check-mobile?mobile=${mob}&exclude_id=${excludeId}`);
  if (res.exists) {
    alertEl.innerHTML = `⚠ ${esc(res.message)}` + (res.inScope && res.person ? ` <a style="color:var(--primary);text-decoration:underline;cursor:pointer;" onclick="openPersonDetailModal('${res.person.id}')">View</a>` : '');
    showToast(res.message);
  }
}

async function pfHandlePhotoUpload(evt) {
  const file = evt.target.files[0];
  if (!file) return;
  try {
    _personFormPhoto = await processPassportPhoto(file);
    document.getElementById('pfPhotoPreview').innerHTML = `<img src="${_personFormPhoto}" style="width:60px;height:75px;object-fit:cover;border-radius:6px;border:1px solid var(--line);">`;
  } catch (err) {
    showToast(err.message);
    evt.target.value = '';
  }
}

function pfPopulatePosts(level, selectedPostId = null) {
  const sel = document.getElementById('pfPostId');
  if (!sel) return;
  const list = level ? BOOT.master.posts.filter(x => x.level === level && !x.is_hidden) : [];
  sel.innerHTML = '<option value="">— No Post (Worker) —</option>' +
    list.map(x => `<option value="${x.id}" ${Number(selectedPostId) === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
}

function pfPopulateCastes(catId, selectedCasteId = null) {
  const sel = document.getElementById('pfCaste');
  if (!sel) return;
  const list = catId ? BOOT.master.castes.filter(x => String(x.category_id) === String(catId) && !x.is_hidden) : [];
  sel.innerHTML = '<option value="">— Select Caste —</option>' +
    list.map(x => `<option value="${x.id}" ${Number(selectedCasteId) === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
}

function pfOnDistrictChange(distId, presetConstId = '', presetPerson = null) {
  const cSel = document.getElementById('pfConstituency');
  const list = distId ? BOOT.areas.constituencies.filter(c => String(c.district_id) === String(distId)) : [];
  cSel.innerHTML = '<option value="">Select Constituency…</option>' +
    list.map(c => `<option value="${c.id}" ${String(c.id) === String(presetConstId) ? 'selected' : ''}>${c.ac_no ? c.ac_no + ' - ' : ''}${esc(c.name)}</option>`).join('');
  pfOnConstChange(presetConstId || cSel.value, presetPerson);
}

async function pfOnConstChange(constId, presetPerson = null) {
  const rest = document.getElementById('pfRestBody');
  if (rest) rest.style.opacity = constId ? '1' : '0.45';
  const zSel = document.getElementById('pfZone');
  if (!constId) {
    zSel.innerHTML = '<option value="">Pick Constituency first…</option>';
    document.getElementById('pfVillage').innerHTML = '';
    document.getElementById('pfBooth').innerHTML = '';
    return;
  }
  const [zRes, vRes] = await Promise.all([
    api(`/api/areas/zones?constituency_id=${constId}`),
    api(`/api/areas/villages?constituency_id=${constId}`)
  ]);
  window._pfVillages = vRes.villages || [];
  zSel.innerHTML = '<option value="">— All / Select Zone —</option>' +
    (zRes.zones || []).map(z => `<option value="${z.id}" ${presetPerson && presetPerson.zone_id === z.id ? 'selected' : ''}>${esc(z.name)}</option>`).join('');
  pfOnZoneChange(presetPerson?.zone_id || '', presetPerson);
}

async function pfOnZoneChange(zoneId, presetPerson = null) {
  const vSel = document.getElementById('pfVillage');
  const list = zoneId ? (window._pfVillages || []).filter(v => String(v.zone_id) === String(zoneId)) : (window._pfVillages || []);
  vSel.innerHTML = '<option value="">Select Village…</option>' +
    list.map(v => `<option value="${v.id}" ${presetPerson && presetPerson.village_id === v.id ? 'selected' : ''}>${esc(v.name)}</option>`).join('');
  pfOnVillageChange(presetPerson?.village_id || vSel.value, presetPerson);
}

async function pfOnVillageChange(vilId, presetPerson = null) {
  const bSel = document.getElementById('pfBooth');
  const constId = document.getElementById('pfConstituency').value;
  const qs = vilId ? `village_id=${vilId}` : `constituency_id=${constId}`;
  const bRes = await api(`/api/areas/booths?${qs}`);
  bSel.innerHTML = '<option value="">Select Booth…</option>' +
    (bRes.booths || []).map(b => `<option value="${b.id}" ${presetPerson && presetPerson.booth_id === b.id ? 'selected' : ''}>Booth ${b.booth_no} — ${esc(b.village_name || b.booth_name)}</option>`).join('');

  // Auto-build address if empty (US-5.1 Field 19)
  const addrEl = document.getElementById('pfAddress');
  if (addrEl && !addrEl.value && vilId) {
    const vTxt = document.getElementById('pfVillage').selectedOptions[0]?.text || '';
    const cTxt = document.getElementById('pfConstituency').selectedOptions[0]?.text.replace(/^\d+\s*-\s*/, '') || '';
    const dTxt = document.getElementById('pfDistrict').selectedOptions[0]?.text || '';
    addrEl.value = [vTxt, cTxt, dTxt].filter(Boolean).join(', ');
  }
}

async function submitPersonForm(editId, addAnother) {
  const payload = {
    district_id: document.getElementById('pfDistrict').value,
    constituency_id: document.getElementById('pfConstituency').value,
    name: document.getElementById('pfName').value.trim(),
    father_name: document.getElementById('pfFather').value.trim(),
    dob: document.getElementById('pfDob').value || null,
    mobile: document.getElementById('pfMobile').value.trim(),
    whatsapp: document.getElementById('pfWhatsapp').value.trim(),
    gender: document.getElementById('pfGender').value,
    post_level: document.getElementById('pfPostLevel').value,
    post_id: document.getElementById('pfPostId').value || null,
    cell_id: document.getElementById('pfCellId').value || null,
    zone_id: document.getElementById('pfZone').value || null,
    village_id: document.getElementById('pfVillage').value || null,
    booth_id: document.getElementById('pfBooth').value || null,
    email: document.getElementById('pfEmail').value.trim(),
    category_id: document.getElementById('pfCategory').value || null,
    caste_id: document.getElementById('pfCaste').value || null,
    address: document.getElementById('pfAddress').value.trim(),
    city: document.getElementById('pfCity').value.trim(),
    pincode: document.getElementById('pfPincode').value.trim(),
    photo: _personFormPhoto,
    consent_given: document.getElementById('pfConsent').checked
  };

  try {
    if (editId) {
      await api(`/api/people/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
      showToast('Record updated successfully');
      closeModal();
    } else {
      await api('/api/people', { method: 'POST', body: JSON.stringify(payload) });
      showToast('Person saved successfully');
      if (addAnother) {
        openPersonFormModal();
      } else {
        closeModal();
      }
    }
    await switchTab(ACTIVE_TAB);
  } catch (err) {
    showToast(err.message);
  }
}

async function openPersonDetailModal(id) {
  try {
    const r = await api(`/api/people/${id}`);
    const p = r.person;
    openModal(`
      <div style="display:flex; gap:16px; align-items:flex-start; flex-wrap:wrap;">
        ${p.photo ? `<img src="${p.photo}" style="width:96px;height:120px;object-fit:cover;border-radius:8px;border:1px solid var(--line);">` : `<div style="width:96px;height:120px;border-radius:8px;background:var(--primary-soft);display:flex;align-items:center;justify-content:center;font-size:38px;color:var(--primary);">☺</div>`}
        <div style="flex:1; min-width:220px;">
          <span class="badge ${p.person_type === 'office_bearer' ? 'gold' : 'green'}">${p.post_name ? `${esc(p.post_level)} — ${esc(p.post_name)}` : 'Worker'}</span>
          <h3 style="margin:6px 0 2px;">${esc(p.name)}</h3>
          <div class="hint" style="margin:0 0 8px;">Member ID: <b>${esc(p.member_code || p.id)}</b> · S/o / W/o: <b>${esc(p.father_name || '—')}</b></div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; font-size:12.5px;">
            <div>Mobile: <b>${esc(p.mobile || '—')}</b></div>
            <div>WhatsApp: <b>${esc(p.whatsapp || '—')}</b></div>
            <div>Gender / Age: <b>${esc(p.gender || '—')} / ${p.age || '—'}</b></div>
            <div>Category / Caste: <b>${esc(p.category_name || '—')} / ${esc(p.caste_name || '—')}</b></div>
            <div>District: <b>${esc(p.district_name || '—')}</b></div>
            <div>Constituency: <b>${esc(p.constituency_name || '—')}</b></div>
            <div>Zone / Village: <b>${esc(p.zone_name || p.party_zone || '—')} / ${esc(p.village_name || '—')}</b></div>
            <div>Booth: <b>${p.booth_no || '—'}</b></div>
            <div>Cell: <b>${esc(p.cell_name || '—')}</b></div>
            ${p.post_name_hi ? `<div>Post (Hindi): <b>${esc(p.post_name_hi)}</b></div>` : ''}
            ${p.urban_rural ? `<div>Urban / Rural: <b>${esc(p.urban_rural)}</b></div>` : ''}
            ${p.occupation ? `<div>Occupation: <b>${esc(p.occupation)}</b></div>` : ''}
            <div>DPDP Consent: <span class="badge ${p.consent_status === 'collected' ? 'green' : 'amber'}">${p.consent_status === 'collected' ? 'Collected' : 'To be collected'}</span></div>
          </div>
          <div class="hint" style="margin-top:8px;">Address: ${esc(p.address || '—')} ${esc(p.city || '')} ${esc(p.pincode || '')}</div>
          <div class="hint">Added by <b>${esc(p.created_by_name || 'System')}</b> on ${new Date(p.created_at).toLocaleDateString('en-IN')}</div>
        </div>
      </div>
      ${Array.isArray(p.booth_history) && p.booth_history.length ? `
        <div style="margin-top:12px; padding-top:10px; border-top:1px solid var(--line);">
          <b style="font-size:12px;">Booth Transfer History:</b>
          ${p.booth_history.map(h => `<div class="hint">Booth ${h.from_booth_no || '—'} → Booth ${h.to_booth_no} by ${esc(h.moved_by)} (${new Date(h.moved_at).toLocaleDateString('en-IN')})</div>`).join('')}
        </div>` : ''}
      <div class="actions">
        ${hasPerm('idcards_generate') ? `<button class="btn outline sm" onclick="closeModal(); openSingleIdCard('${p.id}')">▭ ID Card</button>` : ''}
        ${hasPerm('people_edit') ? `<button class="btn outline sm" onclick="closeModal(); openPersonFormModal('${p.id}')">✎ Edit</button>` : ''}
        ${hasPerm('people_move') ? `<button class="btn outline sm" onclick="closeModal(); openMoveBoothModal('${p.id}')">⇄ Move Booth</button>` : ''}
        <button class="btn" onclick="closeModal()">Close</button>
      </div>
    `);
  } catch (err) { showToast(err.message); }
}

async function openMoveBoothModal(personId) {
  const pRes = await api(`/api/people/${personId}`);
  const p = pRes.person;
  const bRes = await api(`/api/areas/booths?constituency_id=${p.constituency_id}`);
  openModal(`
    <h3>Move ${esc(p.name)} to Another Booth</h3>
    <p class="hint">Current Booth: <b>${p.booth_no || 'None'}</b> (History will be preserved automatically)</p>
    <div class="field"><label>Select New Booth</label>
      <select id="mvBoothId">
        ${bRes.booths.map(b => `<option value="${b.id}" ${b.id === p.booth_id ? 'selected' : ''}>Booth ${b.booth_no} — ${esc(b.village_name || b.booth_name)}</option>`).join('')}
      </select>
    </div>
    <div class="field"><label>Note (optional)</label><input type="text" id="mvNote" placeholder="Reason for booth transfer"></div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn" onclick="confirmMoveBooth('${p.id}')">Confirm Move</button>
    </div>
  `);
}
async function confirmMoveBooth(personId) {
  try {
    await api(`/api/people/${personId}/move-booth`, {
      method: 'POST',
      body: JSON.stringify({ new_booth_id: document.getElementById('mvBoothId').value, note: document.getElementById('mvNote').value })
    });
    closeModal(); showToast('Person moved to new booth'); switchTab(ACTIVE_TAB);
  } catch (err) { showToast(err.message); }
}

function openSoftDeletePersonModal(personId) {
  openModal(`
    <h3>Remove Person (Soft Delete)</h3>
    <p class="hint">The record will be hidden from active lists, while preserving full audit &amp; party history.</p>
    <div class="field"><label>Reason for removal *</label><input type="text" id="delReason" placeholder="e.g. Left party / Shifted residence"></div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn danger" onclick="confirmSoftDelete('${personId}')">Confirm Delete</button>
    </div>
  `);
}
async function confirmSoftDelete(personId) {
  const reason = document.getElementById('delReason').value.trim();
  if (!reason) { showToast('Reason is required'); return; }
  try {
    await api(`/api/people/${personId}`, { method: 'DELETE', body: JSON.stringify({ reason }) });
    closeModal(); showToast('Record soft-deleted'); switchTab(ACTIVE_TAB);
  } catch (err) { showToast(err.message); }
}

/* ============================= EXPORTS (US-7.3 — EXCEL & WATERMARKED PDF) ============================= */
async function exportPeopleExcel(type) {
  const qs = buildPeopleQuery(type, true);
  const res = await api(`/api/people?${qs.toString()}`);
  const rows = res.people || [];
  const header = ['Member ID', 'Type', 'Name', 'Father Name', 'Gender', 'Age', 'Category', 'Caste', 'Mobile', 'WhatsApp', 'Level', 'Post', 'Cell', 'District', 'Constituency', 'Zone', 'Village', 'Booth'];
  const aoa = [header, ...rows.map(p => [
    p.member_code, p.person_type, p.name, p.father_name, p.gender, p.age || '', p.category_name, p.caste_name,
    p.mobile, p.whatsapp, p.post_level, p.post_name, p.cell_name, p.district_name, p.constituency_name, p.zone_name, p.village_name, p.booth_no || ''
  ])];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'INLD_List');
  XLSX.writeFile(wb, `INLD_${type}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  await logExportAudit('EXCEL', type, PEOPLE_FILTERS, rows.length);
  showToast(`Exported ${rows.length} records to Excel`);
}

async function exportPeoplePDF(type) {
  const qs = buildPeopleQuery(type, true);
  const res = await api(`/api/people?${qs.toString()}`);
  const rows = res.people || [];
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFontSize(14);
  doc.setTextColor(11, 93, 46);
  doc.text(`MY INLD — INDIAN NATIONAL LOKDAL (${type === 'office_bearer' ? 'Office Bearers List' : type === 'worker' ? 'Workers List' : 'Workers & Office Bearers List'})`, 14, 14);
  doc.setFontSize(9);
  doc.setTextColor(80);
  doc.text(`Total: ${rows.length} · Generated: ${new Date().toLocaleDateString('en-IN')}`, 14, 20);

  doc.autoTable({
    startY: 25,
    head: [['S.No', 'Name', 'Father Name', 'Post / Role', 'Category', 'Mobile', 'Constituency', 'Zone', 'Booth']],
    body: rows.map((p, i) => [
      i + 1, p.name, p.father_name || '', p.post_name ? `${p.post_level}: ${p.post_name}` : 'Worker',
      p.category_name || '', p.mobile || '', p.constituency_name || '', p.zone_name || '', p.booth_no || ''
    ]),
    styles: { fontSize: 8 },
    headStyles: { fillColor: [11, 93, 46] }
  });
  stampPdfWatermark(doc);
  doc.save(`INLD_${type}_${new Date().toISOString().slice(0, 10)}.pdf`);
  await logExportAudit('PDF', type, PEOPLE_FILTERS, rows.length);
  showToast(`Exported watermarked PDF (${rows.length} records)`);
}

/* ============================= EPIC 8: SINGLE & BULK A4 ID CARDS WITH QR CODE ============================= */
let IDCARD_PAYLOAD = { ids: null, booth_id: '', zone_id: '', person_type: 'both' };

function openSingleIdCard(personId) {
  IDCARD_PAYLOAD = { ids: [personId], booth_id: '', zone_id: '', person_type: 'both' };
  switchTab('idcards');
}
function openBulkIdCardsFromCurrentFilter(type) {
  IDCARD_PAYLOAD = { ids: null, booth_id: PEOPLE_FILTERS.booth_id, zone_id: AREA_CTX.zone_id || PEOPLE_FILTERS.zone_id, person_type: type };
  switchTab('idcards');
}

PANEL_RENDERERS.idcards = async function (el) {
  const bRes = await api(`/api/areas/booths?${AREA_CTX.constituency_id ? 'constituency_id=' + AREA_CTX.constituency_id : ''}`);
  const body = {
    ids: IDCARD_PAYLOAD.ids,
    district_id: AREA_CTX.district_id || null,
    constituency_id: AREA_CTX.constituency_id || null,
    zone_id: IDCARD_PAYLOAD.zone_id || AREA_CTX.zone_id || null,
    booth_id: IDCARD_PAYLOAD.booth_id || null,
    person_type: IDCARD_PAYLOAD.person_type
  };
  const data = await api('/api/people/idcards-data', { method: 'POST', body: JSON.stringify(body) });

  el.innerHTML = `
  <div class="section-head no-print">
    <div>
      <h2>Party ID Cards <span class="badge green">${data.total} cards ready</span></h2>
      <p>Official INLD ID Cards with QR code. Print multiple cards per A4 sheet directly or save as PDF.</p>
    </div>
    <div class="head-actions">
      <button class="btn gold" onclick="window.print()">🖶 Print / Save Bulk A4 PDF (${data.total})</button>
    </div>
  </div>

  <div class="card no-print" style="margin-bottom:14px;">
    <div class="row">
      <div><label>Filter by Booth</label>
        <select onchange="IDCARD_PAYLOAD={ids:null,booth_id:this.value,zone_id:'',person_type:IDCARD_PAYLOAD.person_type}; switchTab('idcards');">
          <option value="">All booths in selected area</option>
          ${bRes.booths.slice(0, 300).map(b => `<option value="${b.id}" ${String(IDCARD_PAYLOAD.booth_id) === String(b.id) ? 'selected' : ''}>Booth ${b.booth_no} — ${esc(b.village_name || b.booth_name)}</option>`).join('')}
        </select>
      </div>
      <div><label>Type</label>
        <select onchange="IDCARD_PAYLOAD.ids=null; IDCARD_PAYLOAD.person_type=this.value; switchTab('idcards');">
          <option value="both" ${IDCARD_PAYLOAD.person_type === 'both' ? 'selected' : ''}>Office Bearers + Workers</option>
          <option value="office_bearer" ${IDCARD_PAYLOAD.person_type === 'office_bearer' ? 'selected' : ''}>Office Bearers Only</option>
          <option value="worker" ${IDCARD_PAYLOAD.person_type === 'worker' ? 'selected' : ''}>Workers Only</option>
        </select>
      </div>
      ${IDCARD_PAYLOAD.ids ? `<div><button class="btn outline" onclick="IDCARD_PAYLOAD.ids=null; switchTab('idcards');">Show All in Area</button></div>` : ''}
    </div>
    ${data.missingPhotos.length ? `
      <div style="margin-top:10px; padding:9px 12px; border-radius:7px; background:var(--amber-soft); color:#92400E; font-size:12px;">
        ⚠ <b>Missing Photo Warning (US-8.1 AC4):</b> ${data.missingPhotos.length} person(s) do not have a photo uploaded yet (${data.missingPhotos.slice(0, 5).map(x => esc(x.name)).join(', ')}${data.missingPhotos.length > 5 ? '…' : ''}). Default avatar will be shown.
      </div>` : ''}
  </div>

  <div class="idcard-grid">
    ${data.cards.map(w => `
      <div class="idcard">
        <div class="head">
          <div>
            <div class="t">INDIAN NATIONAL LOKDAL</div>
            <div class="t2">MY INLD · ${esc(w.constituency_name || w.district_name || 'Haryana')}</div>
          </div>
          <img src="assets/inld-square-logo.png" class="inld-square-img" style="width:32px;height:32px;border-radius:6px;" alt="INLD">
        </div>
        <div class="body">
          ${w.photo ? `<img class="id-photo" src="${w.photo}">` : `<div class="id-photo">☺</div>`}
          <div class="info">
            <p class="name">${esc(w.name)}</p>
            <span class="role">${esc(w.post_name || 'Worker')}</span>
            <dl>
              <dt>Father</dt><dd>${esc(w.father_name || '—')}</dd>
              <dt>Booth</dt><dd>${w.booth_no ? 'Booth ' + w.booth_no : '—'}</dd>
              <dt>Village</dt><dd>${esc(w.village_name || '—')}</dd>
              <dt>Seat</dt><dd>${esc(w.constituency_name || '—')}</dd>
              <dt>Mobile</dt><dd>${esc(w.mobile || '—')}</dd>
            </dl>
          </div>
        </div>
        <div class="bottom-row">
          <div style="font-size:10px; color:var(--ink-soft);">
            ID: <b style="font-family:monospace; color:var(--ink);">${esc(w.member_code || w.id.slice(-8).toUpperCase())}</b><br>
            ${w.cell_name ? `Cell: <b>${esc(w.cell_name)}</b>` : 'Haryana State Unit'}
          </div>
          <img class="qr" src="${w.qrDataUrl}" alt="QR">
        </div>
        <div class="strip"></div>
        <div class="foot"><img src="assets/inld-glasses-green.png" style="height:13px;width:auto;" alt=""> Valid for MY INLD organisation &amp; campaign work</div>
      </div>
    `).join('') || '<div class="empty">No active party members found for ID card generation.</div>'}
  </div>
  `;
};


/* ============================= ADMIN-ONLY EXCEL UPLOAD FOR WORKERS & OFFICE BEARERS ============================= */
function downloadInldMainDataTemplate() {
  const aoa = [
    ['क्र', 'ज़ोन', 'जिला', 'विधानसभा / हल्का', 'शहरी/ग्रामीण', 'इकाई', 'सेल', 'पद (English)', 'पद (हिंदी)', 'नाम', 'पिता/पति', 'फोन', 'जाति', 'व्यवसाय', 'पता'],
    [1, 'Hisar Zone', 'Fatehabad', '40-Fatehabad', '', 'Assembly', 'Kisan Cell', 'Assembly President', 'हल्का प्रधान', 'रमेश कुमार', 'राम सिंह', '9812345601', 'जाट', 'कृषि', 'फतेहाबाद']
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'CLEAN MAIN DATA');
  XLSX.writeFile(wb, 'INLD_Haryana_Main_Data_Template.xlsx');
}

function openAdminPeopleExcelUploadModal(existingPreview = null) {
  if (!CURRENT_USER || CURRENT_USER.role_key !== 'admin') {
    showToast('Only Admin (State HQ) can upload Workers & Office Bearers Excel files.');
    return;
  }
  window._adminExcelPreview = existingPreview || null;

  openModal(`
    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap; margin-bottom:8px;">
      <div>
        <h3 style="margin:0;">⇪ Upload Workers &amp; Office Bearers Excel (Admin Only)</h3>
        <p class="hint" style="margin:4px 0 0;">Supports the official <b>INLD Haryana - MAIN DATA</b> Hindi/English format (15 columns: ज़ोन, जिला, विधानसभा/हल्का, इकाई, सेल, पद, नाम, पिता/पति, फोन, जाति, व्यवसाय, पता) as well as standard English sheets.</p>
      </div>
      <button class="btn sm outline" onclick="downloadInldMainDataTemplate()">⇩ Sample Format</button>
    </div>

    <div style="background:var(--primary-soft); border:1px dashed var(--primary); border-radius:10px; padding:12px 14px; margin-bottom:12px;">
      <label style="display:block; font-weight:700; font-size:12.5px; color:var(--primary-dark); margin-bottom:6px;">Select Excel File (.xlsx / .xls / .csv)</label>
      <input type="file" id="adminPeopleExcelInput" accept=".xlsx,.xls,.csv" onchange="handleAdminPeopleExcelFile(event)">
      <div class="hint" style="margin:6px 0 0;">Rows with a Post (English or Hindi) are saved as <b>Office Bearers</b>; rows without a Post are saved as <b>Workers</b>. Saved imports can also be safely undone from <b>Settings → Import Center</b>.</div>
    </div>

    <div id="adminExcelPreviewBody"></div>

    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Close</button>
    </div>
  `, true);

  if (existingPreview) {
    renderAdminExcelPreview(existingPreview);
  }
}

async function handleAdminPeopleExcelFile(evt) {
  const file = evt.target.files[0];
  if (!file) return;
  const box = document.getElementById('adminExcelPreviewBody');
  box.innerHTML = `<div class="card" style="text-align:center; padding:18px;"><b>Reading &amp; mapping "${esc(file.name)}"…</b><div class="hint">Matching Haryana districts, 90 constituencies, cells, posts &amp; checking duplicate mobiles.</div></div>`;

  const fd = new FormData();
  fd.append('file', file);
  try {
    const res = await api('/api/people/import-excel-preview', { method: 'POST', body: fd });
    window._adminExcelPreview = res;
    renderAdminExcelPreview(res);
  } catch (err) {
    box.innerHTML = `<div class="err-msg" style="padding:10px; background:#fef2f2; border-radius:8px;">${esc(err.message)}</div>`;
    showToast(err.message);
  }
}

async function switchAdminExcelSheet(sheetName) {
  const cur = window._adminExcelPreview;
  if (!cur || !cur.previewId) return;
  const box = document.getElementById('adminExcelPreviewBody');
  box.innerHTML = `<div class="card" style="text-align:center; padding:18px;"><b>Switching to sheet "${esc(sheetName)}"…</b></div>`;
  try {
    const res = await api('/api/people/import-excel-sheet', {
      method: 'POST',
      body: JSON.stringify({ previewId: cur.previewId, sheetName })
    });
    window._adminExcelPreview = res;
    renderAdminExcelPreview(res);
  } catch (err) {
    box.innerHTML = `<div class="err-msg" style="padding:10px; background:#fef2f2; border-radius:8px;">${esc(err.message)}</div>`;
    showToast(err.message);
  }
}

function renderAdminExcelPreview(res) {
  const box = document.getElementById('adminExcelPreviewBody');
  if (!box) return;

  const sheetOptions = (res.sheets || []).map(s =>
    `<option value="${esc(s)}" ${s === res.selectedSheet ? 'selected' : ''}>${esc(s)}</option>`
  ).join('');

  const dupTotal = (res.duplicateDbCount || 0) + (res.duplicateFileCount || 0);

  box.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
        <span style="font-size:12.5px; font-weight:700;">Active Sheet:</span>
        <select style="width:auto; min-width:190px; padding:5px 8px;" onchange="switchAdminExcelSheet(this.value)">${sheetOptions}</select>
        <span class="badge gray">${fmt(res.total)} rows read</span>
      </div>
      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
        <span style="font-size:12px; font-weight:600;">If mobile exists in DB:</span>
        <select id="adminExcelDupMode" style="width:auto; padding:5px 8px;">
          <option value="skip" selected>Skip duplicates (Recommended)</option>
          <option value="update">Update existing DB records</option>
        </select>
      </div>
    </div>

    <div class="grid cols-4" style="margin-bottom:12px;">
      <div class="kpi"><div class="n" style="color:var(--primary)">${fmt(res.goodCount)}</div><div class="l">Ready to Insert</div></div>
      <div class="kpi"><div class="n" style="color:#b45309">${fmt(res.officeBearersCount)}</div><div class="l">Office Bearers</div></div>
      <div class="kpi"><div class="n" style="color:#15803d">${fmt(res.workersCount)}</div><div class="l">Workers</div></div>
      <div class="kpi"><div class="n" style="color:${dupTotal ? '#b45309' : 'var(--ink-soft)'}">${fmt(dupTotal)}</div><div class="l">Duplicates (DB: ${fmt(res.duplicateDbCount)}, File: ${fmt(res.duplicateFileCount)})</div></div>
    </div>

    ${res.missingMobileCount || res.invalidMobileCount || (res.newCellsToCreate && res.newCellsToCreate.length) ? `
      <div class="dpdp-notice" style="margin-bottom:10px; font-size:12px;">
        ${res.missingMobileCount ? `• <b>${fmt(res.missingMobileCount)}</b> rows have no phone number (will still be saved cleanly). ` : ''}
        ${res.invalidMobileCount ? `• <b>${fmt(res.invalidMobileCount)}</b> rows have non-standard phone text (saved in remarks). ` : ''}
        ${res.newCellsToCreate && res.newCellsToCreate.length ? `• New Party Cells will be auto-added to Master Settings: <b>${res.newCellsToCreate.map(esc).join(', ')}</b>.` : ''}
      </div>` : ''}

    ${res.districtBreakdown && res.districtBreakdown.length ? `
      <div style="margin-bottom:10px;">
        <div style="font-size:11.5px; font-weight:700; color:var(--ink-soft); margin-bottom:5px; text-transform:uppercase;">Top Districts Detected</div>
        <div style="display:flex; flex-wrap:wrap; gap:5px;">
          ${res.districtBreakdown.map(d => `<span class="badge gray">${esc(d.name)}: <b>${fmt(d.count)}</b></span>`).join('')}
        </div>
      </div>` : ''}

    <div style="font-size:12px; font-weight:700; margin-bottom:6px;">Preview of Mapped Records (first ${res.sampleRows.length} of ${fmt(res.goodCount)})</div>
    <div class="table-wrap" style="max-height:230px; overflow-y:auto; margin-bottom:12px; border:1px solid var(--line); border-radius:8px;">
      <table>
        <thead><tr>
          <th>Row</th><th>Type</th><th>Name</th><th>Father/Husband</th><th>District / Halka</th><th>Cell</th><th>Post (En / Hi)</th><th>Mobile</th><th>Caste</th>
        </tr></thead>
        <tbody>
          ${res.sampleRows.map(r => `
            <tr>
              <td>${r.rowNum}</td>
              <td><span class="badge ${r.person_type === 'office_bearer' ? 'gold' : 'green'}">${r.person_type === 'office_bearer' ? 'OB' : 'Worker'}</span></td>
              <td><b>${esc(r.name)}</b></td>
              <td>${esc(r.father_name || '—')}</td>
              <td>${esc(r.district_name || 'State / HQ')}${r.constituency_name ? `<div class="hint" style="margin:0">${esc(r.constituency_name)}</div>` : ''}</td>
              <td>${esc(r.cell_name || '—')}</td>
              <td>${esc(r.post_name || '—')}${r.post_name_hi && r.post_name_hi !== r.post_name ? `<div class="hint" style="margin:0">${esc(r.post_name_hi)}</div>` : ''}</td>
              <td>${esc(r.mobile || '—')}</td>
              <td>${esc(r.caste_name || '—')}</td>
            </tr>
          `).join('') || '<tr><td colspan="9" class="empty">No new rows ready to insert.</td></tr>'}
        </tbody>
      </table>
    </div>

    <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        ${res.duplicateSamples && res.duplicateSamples.length ? `<button class="btn sm outline" onclick="downloadErrorRows(window._adminExcelPreview.duplicateSamples, 'Duplicate_Rows_Sample.xlsx')">⇩ Sample Duplicates</button>` : ''}
        ${res.errorRows && res.errorRows.length ? `<button class="btn sm outline" onclick="downloadErrorRows(window._adminExcelPreview.errorRows, 'Import_Errors.xlsx')">⇩ Error Rows (${res.errorCount})</button>` : ''}
      </div>
      <div id="adminExcelCommitAction">
        ${(res.goodCount > 0 || res.duplicateDbCount > 0) ? `
          <button class="btn gold" id="btnCommitAdminExcel" onclick="commitAdminExcelImport()">✓ Confirm &amp; Save ${fmt(res.goodCount)} Records to Database</button>
        ` : '<span class="hint">Nothing new to save.</span>'}
      </div>
    </div>
  `;
}

async function commitAdminExcelImport(overrideDupMode = null, redirectTab = 'workers') {
  const cur = window._adminExcelPreview;
  if (!cur || !cur.previewId) {
    showToast('Please upload an Excel file first.');
    return;
  }
  const dupSel = document.getElementById('adminExcelDupMode');
  const duplicateMode = overrideDupMode || (dupSel ? dupSel.value : 'skip');
  const btn = document.getElementById('btnCommitAdminExcel');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Saving to database… please wait';
  }

  try {
    const res = await api('/api/people/import-excel-commit', {
      method: 'POST',
      body: JSON.stringify({ previewId: cur.previewId, duplicateMode })
    });
    window._adminExcelPreview = null;
    closeModal();
    showToast(`Import complete! Inserted ${fmt(res.inserted)}${res.updated ? `, Updated ${fmt(res.updated)}` : ''}, Skipped ${fmt(res.skippedDuplicates)} duplicates.`);
    await enterPortal();
    switchTab(redirectTab);
  } catch (err) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = `✓ Confirm & Save ${fmt(cur.goodCount)} Records to Database`;
    }
    showToast(err.message);
  }
}


/* ============================= CELL-WISE 3-LEVEL DESIGNATION VIEW =============================
 * Displays ONLY 3 levels of office bearers across all cells:
 *   1. State Level: State President & his office bearers
 *   2. District Level: District President & his office bearers
 *   3. Halka / Constituency Level: Halka/Constituency President & his office bearers
 * Strictly filtered by Role-Based Data Visibility (State / District / Constituency).
 */
let CELL_VIEW_STATE = { levelTab: 'ALL', q: '' };

function renderCellBearerCard(p, isFeaturedPresident = false) {
  const areaLine = p.canonical_level === 'State'
    ? (p.district_name ? `Haryana · ${p.district_name}` : 'Haryana State')
    : p.canonical_level === 'District'
      ? (p.district_name || 'District')
      : `${p.constituency_name || 'Constituency'}${p.district_name ? ' · ' + p.district_name : ''}`;

  return `
    <div class="person-card" onclick="openPersonDetailModal('${p.id}')" style="${isFeaturedPresident ? 'border:2px solid var(--primary); background:linear-gradient(135deg,#f0fdf4,#ffffff);' : ''}">
      ${p.photo ? `<img class="avatar" src="${p.photo}">` : `<div class="avatar" style="${isFeaturedPresident ? 'background:var(--primary);color:#fff;' : ''}">★</div>`}
      <div style="min-width:0; flex:1;">
        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; margin-bottom:4px;">
          <span class="badge ${isFeaturedPresident ? 'green' : 'gold'}">${esc(p.post_name || p.post_name_hi)}</span>
          ${p.cell_name ? `<span class="badge gray">${esc(p.cell_name)}</span>` : ''}
        </div>
        <div style="font-weight:700; font-size:14.5px; color:var(--primary-dark);">${esc(p.name)}</div>
        ${p.post_name_hi && p.post_name_hi !== p.post_name ? `<div class="hint" style="margin:1px 0; color:var(--primary); font-weight:600;">${esc(p.post_name_hi)}</div>` : ''}
        <div class="hint" style="margin:2px 0;">${esc(areaLine)}</div>
        <div style="font-size:12px; font-weight:600; margin-top:4px;">📞 ${esc(p.mobile || '—')}</div>
      </div>
    </div>
  `;
}

function renderCellLevelBlock(title, subtitle, bucket, badgeColor) {
  const pres = bucket.presidents || [];
  const bearers = bucket.officeBearers || [];
  return `
    <div class="card" style="margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; padding-bottom:10px; border-bottom:1px solid var(--line); margin-bottom:12px;">
        <div>
          <h3 style="margin:0; font-size:16px; color:var(--primary-dark);">${title} <span class="badge ${badgeColor}">${fmt(bucket.total)}</span></h3>
          <div class="hint" style="margin:2px 0 0;">${subtitle}</div>
        </div>
        <div class="hint" style="margin:0;">Presidents: <b>${fmt(pres.length)}</b> · Office Bearers: <b>${fmt(bearers.length)}</b></div>
      </div>

      ${bucket.total === 0 ? `<div class="empty" style="padding:18px;">No ${title.toLowerCase()} office bearers found for this selection.</div>` : `
        ${pres.length ? `
          <div style="font-size:11.5px; font-weight:700; color:var(--primary); text-transform:uppercase; letter-spacing:.05em; margin-bottom:8px;">President</div>
          <div class="photo-card-grid" style="margin-bottom:${bearers.length ? '14px' : '0'};">
            ${pres.map(p => renderCellBearerCard(p, true)).join('')}
          </div>
        ` : ''}
        ${bearers.length ? `
          <div style="font-size:11.5px; font-weight:700; color:var(--ink-soft); text-transform:uppercase; letter-spacing:.05em; margin-bottom:8px;">Office Bearers (${fmt(bearers.length)})</div>
          <div class="photo-card-grid">
            ${bearers.slice(0, 120).map(p => renderCellBearerCard(p, false)).join('')}
          </div>
          ${bearers.length > 120 ? `<div class="hint" style="margin-top:10px; text-align:center;">Showing first 120 of ${fmt(bearers.length)} office bearers. Use District / Constituency selector at top or search to narrow results.</div>` : ''}
        ` : ''}
      `}
    </div>
  `;
}

PANEL_RENDERERS.cell_view = async function (el) {
  const qs = new URLSearchParams();
  if (AREA_CTX.cell_id) qs.set('cell_id', AREA_CTX.cell_id);
  if (AREA_CTX.district_id) qs.set('district_id', AREA_CTX.district_id);
  if (AREA_CTX.constituency_id) qs.set('constituency_id', AREA_CTX.constituency_id);
  if (CELL_VIEW_STATE.q) qs.set('q', CELL_VIEW_STATE.q);

  const res = await api(`/api/people/cell-view?${qs.toString()}`);
  const allowed = res.allowedLevels || ['State', 'District', 'Halka'];
  if (CELL_VIEW_STATE.levelTab !== 'ALL' && !allowed.includes(CELL_VIEW_STATE.levelTab)) {
    CELL_VIEW_STATE.levelTab = 'ALL';
  }

  const activeCells = (BOOT.master.cells || []).filter(c => !c.is_hidden);
  const selectedCellObj = AREA_CTX.cell_id ? activeCells.find(c => String(c.id) === String(AREA_CTX.cell_id)) : null;
  const scopeLabel = res.scope === 'state'
    ? 'State Level Access (State · District · Halka)'
    : res.scope === 'district'
      ? `District Level Access (${CURRENT_USER.district_name || 'District'} · District & Halka)`
      : `Constituency Level Access (${CURRENT_USER.constituency_name || 'Constituency'} · Halka Only)`;

  el.innerHTML = `
    <div class="section-head">
      <div>
        <h2>${selectedCellObj ? esc(selectedCellObj.name) : 'All Party Cells'} — Office Bearers <span class="badge green">${fmt(res.total)}</span></h2>
        <p>Standard 3-Level Designation Structure (State, District &amp; Halka/Constituency President &amp; Office Bearers only) · <b>${esc(scopeLabel)}</b></p>
      </div>
      <div class="head-actions">
        <input type="text" placeholder="Search name / post / mobile…" value="${esc(CELL_VIEW_STATE.q)}" style="width:210px;" onchange="CELL_VIEW_STATE.q=this.value; switchTab('cell_view');">
        ${CELL_VIEW_STATE.q ? `<button class="btn sm outline" onclick="CELL_VIEW_STATE.q=''; switchTab('cell_view');">Clear</button>` : ''}
      </div>
    </div>

    <div class="tabbar" style="margin-bottom:14px;">
      <button class="${CELL_VIEW_STATE.levelTab === 'ALL' ? 'active' : ''}" onclick="CELL_VIEW_STATE.levelTab='ALL'; switchTab('cell_view');">All Permitted Levels (${fmt(res.total)})</button>
      ${allowed.includes('State') ? `<button class="${CELL_VIEW_STATE.levelTab === 'State' ? 'active' : ''}" onclick="CELL_VIEW_STATE.levelTab='State'; switchTab('cell_view');">State Level (${fmt(res.levels.State.total)})</button>` : ''}
      ${allowed.includes('District') ? `<button class="${CELL_VIEW_STATE.levelTab === 'District' ? 'active' : ''}" onclick="CELL_VIEW_STATE.levelTab='District'; switchTab('cell_view');">District Level (${fmt(res.levels.District.total)})</button>` : ''}
      ${allowed.includes('Halka') ? `<button class="${CELL_VIEW_STATE.levelTab === 'Halka' ? 'active' : ''}" onclick="CELL_VIEW_STATE.levelTab='Halka'; switchTab('cell_view');">Halka / Constituency Level (${fmt(res.levels.Halka.total)})</button>` : ''}
    </div>

    ${(CELL_VIEW_STATE.levelTab === 'ALL' || CELL_VIEW_STATE.levelTab === 'State') && allowed.includes('State')
      ? renderCellLevelBlock('1. State Level', 'State President and State Office Bearers', res.levels.State, 'green') : ''}
    ${(CELL_VIEW_STATE.levelTab === 'ALL' || CELL_VIEW_STATE.levelTab === 'District') && allowed.includes('District')
      ? renderCellLevelBlock('2. District Level', 'District President and District Office Bearers', res.levels.District, 'gold') : ''}
    ${(CELL_VIEW_STATE.levelTab === 'ALL' || CELL_VIEW_STATE.levelTab === 'Halka') && allowed.includes('Halka')
      ? renderCellLevelBlock('3. Halka / Constituency Level', 'Halka / Constituency President and Office Bearers', res.levels.Halka, 'amber') : ''}
  `;
};
