/* ============================= EPICS 9, 10, 11: VOTERS, TARGET SHEET, GREEN MARKING & CAMPAIGN ============================= */
let VOTER_FILTERS = {
  booth_id: '', village_id: '', gender: '', min_age: '', max_age: '', status: '', q: '', page: 1
};
let SELECTED_VOTERS = new Set();

function openBoothVoterList(boothId, boothNo) {
  VOTER_FILTERS.booth_id = String(boothId);
  VOTER_FILTERS.page = 1;
  switchTab('voters');
}

/* ============================= VOTER LIST & GREEN MARKING (US-9.1 to US-9.4, US-10.3, US-10.5) ============================= */
PANEL_RENDERERS.voters = async function (el) {
  // Fetch booths for dropdown
  const bQs = new URLSearchParams();
  if (AREA_CTX.district_id) bQs.set('district_id', AREA_CTX.district_id);
  if (AREA_CTX.constituency_id) bQs.set('constituency_id', AREA_CTX.constituency_id);
  if (AREA_CTX.zone_id) bQs.set('zone_id', AREA_CTX.zone_id);
  const bRes = await api(`/api/areas/booths?${bQs.toString()}`);
  const booths = bRes.booths || [];

  if (CURRENT_USER.role_scope === 'booth' && CURRENT_USER.booth_id) {
    VOTER_FILTERS.booth_id = String(CURRENT_USER.booth_id);
  } else if (!VOTER_FILTERS.booth_id && booths.length) {
    VOTER_FILTERS.booth_id = String(booths[0].id);
  }

  const vQs = new URLSearchParams({ page: String(VOTER_FILTERS.page || 1), pageSize: '50' });
  if (AREA_CTX.district_id) vQs.set('district_id', AREA_CTX.district_id);
  if (AREA_CTX.constituency_id) vQs.set('constituency_id', AREA_CTX.constituency_id);
  if (AREA_CTX.zone_id) vQs.set('zone_id', AREA_CTX.zone_id);
  if (VOTER_FILTERS.booth_id) vQs.set('booth_id', VOTER_FILTERS.booth_id);
  if (VOTER_FILTERS.gender) vQs.set('gender', VOTER_FILTERS.gender);
  if (VOTER_FILTERS.min_age) vQs.set('min_age', VOTER_FILTERS.min_age);
  if (VOTER_FILTERS.max_age) vQs.set('max_age', VOTER_FILTERS.max_age);
  if (VOTER_FILTERS.status) vQs.set('status', VOTER_FILTERS.status);
  if (VOTER_FILTERS.q) vQs.set('q', VOTER_FILTERS.q);

  const res = await api(`/api/voters?${vQs.toString()}`);
  const selBooth = booths.find(b => String(b.id) === String(VOTER_FILTERS.booth_id));
  const pending = Math.max(0, res.contextTotal - res.contextGreen);
  const target38 = Math.ceil((res.contextTotal || 0) * (Number(BOOT.targets.targetPct || 38) / 100));
  const shortfall = Math.max(0, target38 - res.contextGreen);
  SELECTED_VOTERS.clear();

  const canMark = hasPerm('green_mark');
  const canUnmark = hasPerm('green_unmark');

  el.innerHTML = `
  <div class="section-head">
    <div>
      <h2>Voter List &amp; Green Marking</h2>
      <p><b>${fmt(res.contextTotal)} voters in database</b> · <b style="color:var(--primary)">${fmt(res.contextGreen)} green</b> · <b>${fmt(pending)} pending</b> ${selBooth ? `· Target 38%: <b>${fmt(target38)}</b> (Shortfall: <b style="color:${shortfall > 0 ? 'var(--red)' : 'var(--primary)'}">${fmt(shortfall)}</b>)` : ''}</p>
    </div>
    <div class="head-actions">
      ${hasPerm('export_data') && selBooth ? `<button class="btn outline" onclick="exportFieldListPDF(${selBooth.id})">⎙ Field List PDF (with Target)</button>` : ''}
      ${hasPerm('export_data') ? `<button class="btn outline" onclick="exportVotersExcel()">⇩ CSV/Excel</button>` : ''}
      ${hasPerm('voters_upload') ? `<button class="btn outline" onclick="openVoterUploadModal()">⇪ Upload Voter Excel</button>` : ''}
      ${hasPerm('voters_edit') ? `<button class="btn gold" onclick="openAddVoterModal()">＋ Add Voter</button>` : ''}
    </div>
  </div>

  <!-- Progress Banner -->
  <div class="card" style="margin-bottom:14px; padding:14px 18px;">
    <div style="display:flex; justify-content:space-between; font-size:12.5px; margin-bottom:5px;">
      <span>${selBooth ? `Booth ${selBooth.booth_no} — ${esc(selBooth.village_name || selBooth.booth_name)}` : 'All Booths in Scope'}</span>
      <b>${pct(res.contextGreen, target38)}% of Win Target (${fmt(res.contextGreen)} / ${fmt(target38)})</b>
    </div>
    <div class="barbg" style="height:10px;"><div class="barfill" style="width:${Math.min(100, pct(res.contextGreen, target38))}%; background:${shortfall === 0 && target38 > 0 ? 'var(--primary)' : 'var(--gold)'};"></div></div>
  </div>

  <!-- Filter Row -->
  <div class="search-row">
    <select ${CURRENT_USER.role_scope === 'booth' ? 'disabled' : ''} onchange="VOTER_FILTERS.booth_id=this.value; VOTER_FILTERS.page=1; switchTab('voters');" style="max-width:260px;">
      ${CURRENT_USER.role_scope === 'booth' ? '' : '<option value="">All Booths in Scope</option>'}
      ${booths.map(b => `<option value="${b.id}" ${String(b.id) === String(VOTER_FILTERS.booth_id) ? 'selected' : ''}>Booth ${b.booth_no} — ${esc(b.village_name || b.booth_name)} (${b.green_count}/${b.total_voters})</option>`).join('')}
    </select>
    <input type="text" placeholder="Search Name / Hindi / S.No / EPIC" value="${esc(VOTER_FILTERS.q)}" onchange="VOTER_FILTERS.q=this.value; VOTER_FILTERS.page=1; switchTab('voters');" style="max-width:250px;">
    <select onchange="VOTER_FILTERS.status=this.value; VOTER_FILTERS.page=1; switchTab('voters');" style="max-width:140px;">
      <option value="">All Status</option>
      <option value="green" ${VOTER_FILTERS.status === 'green' ? 'selected' : ''}>✓ Green Marked</option>
      <option value="pending" ${VOTER_FILTERS.status === 'pending' ? 'selected' : ''}>Pending</option>
      <option value="manual" ${VOTER_FILTERS.status === 'manual' ? 'selected' : ''}>Added Manually</option>
    </select>
    <select onchange="VOTER_FILTERS.gender=this.value; VOTER_FILTERS.page=1; switchTab('voters');" style="max-width:120px;">
      <option value="">Gender</option>
      <option value="Male" ${VOTER_FILTERS.gender === 'Male' ? 'selected' : ''}>Male</option>
      <option value="Female" ${VOTER_FILTERS.gender === 'Female' ? 'selected' : ''}>Female</option>
    </select>
    <input type="number" placeholder="Min Age" value="${esc(VOTER_FILTERS.min_age)}" onchange="VOTER_FILTERS.min_age=this.value; VOTER_FILTERS.page=1; switchTab('voters');">
    <input type="number" placeholder="Max Age" value="${esc(VOTER_FILTERS.max_age)}" onchange="VOTER_FILTERS.max_age=this.value; VOTER_FILTERS.page=1; switchTab('voters');">
    <span class="hint" style="margin-left:auto;">${fmt(res.total)} match${res.total === 1 ? '' : 'es'}</span>
  </div>

  <div id="voterBulkBar" class="bulk-bar hidden">
    <div id="voterBulkCount">0 selected</div>
    <div style="display:flex; gap:8px;">
      ${canMark ? `<button class="btn sm green" onclick="bulkToggleVoters(true)">✓ Mark Selected Green</button>` : ''}
      ${canUnmark ? `<button class="btn sm outline" style="color:#fff;border-color:#fff;" onclick="bulkToggleVoters(false)">Unmark</button>` : ''}
    </div>
  </div>

  <div class="card">
    <div class="table-wrap">
      <table>
        <thead><tr>
          ${canMark ? '<th style="width:30px;"><input type="checkbox" style="width:auto;" onchange="selectAllVotersOnPage(this.checked)"></th>' : ''}
          <th>S.No</th><th>Booth</th><th>Voter Name</th><th>Father / Husband</th><th>Age / Gen</th>
          <th>House</th><th>EPIC (Voter ID)</th><th>Mobile</th><th>Supporter Status</th>
        </tr></thead>
        <tbody>
          ${res.voters.map(v => `
            <tr id="vrow_${v.id}" style="${v.green ? 'background:var(--primary-soft)' : ''}">
              ${canMark ? `<td><input type="checkbox" class="v-chk" value="${v.id}" style="width:auto;" onchange="toggleVoterSel(${v.id}, this.checked)"></td>` : ''}
              <td><b>${v.sno || ''}</b></td>
              <td>${v.booth_no}</td>
              <td>
                <b>${esc(v.name_en || v.name_hi)}</b>
                ${v.name_en && v.name_hi ? `<div class="hint" style="margin:0">${esc(v.name_hi)}</div>` : ''}
                ${v.added_manually ? `<span class="badge gold" style="font-size:9.5px;">Added manually</span>` : ''}
              </td>
              <td>${esc(v.father_en || v.father_hi || '')}${v.father_en && v.father_hi ? `<div class="hint" style="margin:0">${esc(v.father_hi)}</div>` : ''}</td>
              <td>${v.age || '—'} / ${esc(v.gender || '—')}</td>
              <td>${esc(v.house_no || '—')}</td>
              <td style="font-family:monospace; font-size:11.5px;">${esc(v.epic_no || '—')}</td>
              <td>${esc(v.mobile || '—')}</td>
              <td>
                ${(v.green && canUnmark) || (!v.green && canMark) ? `
                  <button class="green-tick-btn ${v.green ? 'on' : ''}" onclick="toggleSingleVoterGreen(${v.id}, ${!v.green})">
                    ${v.green ? '✓ Green' : '☐ Mark Green'}
                  </button>
                ` : `<span class="badge ${v.green ? 'green' : 'gray'}">${v.green ? '✓ Green' : 'Pending'}</span>`}
                ${v.green && v.green_marked_by_name ? `<div class="hint" style="margin:2px 0 0; font-size:10px;">by ${esc(v.green_marked_by_name)}</div>` : ''}
              </td>
            </tr>
          `).join('') || '<tr><td colspan="10" class="empty">No voters match your selection.</td></tr>'}
        </tbody>
      </table>
    </div>
    ${res.pages > 1 ? `
      <div style="display:flex; justify-content:center; gap:8px; margin-top:14px; align-items:center;">
        <button class="btn sm outline" onclick="VOTER_FILTERS.page=Math.max(1,VOTER_FILTERS.page-1); switchTab('voters');" ${res.page <= 1 ? 'disabled' : ''}>← Prev</button>
        <span class="hint">Page ${res.page} of ${res.pages}</span>
        <button class="btn sm outline" onclick="VOTER_FILTERS.page=Math.min(${res.pages},VOTER_FILTERS.page+1); switchTab('voters');" ${res.page >= res.pages ? 'disabled' : ''}>Next →</button>
      </div>` : ''}
  </div>
  `;
};

function toggleVoterSel(id, checked) {
  if (checked) SELECTED_VOTERS.add(id); else SELECTED_VOTERS.delete(id);
  const bar = document.getElementById('voterBulkBar');
  if (bar) {
    bar.classList.toggle('hidden', SELECTED_VOTERS.size === 0);
    document.getElementById('voterBulkCount').textContent = `${SELECTED_VOTERS.size} voter(s) selected`;
  }
}
function selectAllVotersOnPage(checked) {
  document.querySelectorAll('.v-chk').forEach(cb => {
    cb.checked = checked;
    toggleVoterSel(Number(cb.value), checked);
  });
}

async function toggleSingleVoterGreen(voterId, nextGreen) {
  try {
    await api(`/api/voters/${voterId}/green`, { method: 'PATCH', body: JSON.stringify({ green: nextGreen }) });
    await switchTab('voters');
  } catch (err) { showToast(err.message); }
}

async function bulkToggleVoters(green) {
  const ids = Array.from(SELECTED_VOTERS);
  if (!ids.length) return;
  try {
    await api('/api/voters/bulk-green', { method: 'POST', body: JSON.stringify({ ids, green }) });
    showToast(`${ids.length} voter(s) ${green ? 'marked green' : 'unmarked'}`);
    await switchTab('voters');
  } catch (err) { showToast(err.message); }
}

// US-10.5: Printable Field List PDF with Target & blank tick box
async function exportFieldListPDF(boothId) {
  const [bRes, vRes] = await Promise.all([
    api(`/api/target-sheet?booth_id=${boothId}`),
    api(`/api/voters?booth_id=${boothId}&all=true`)
  ]);
  const b = bRes.rows[0];
  const voters = vRes.voters || [];
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  doc.setFontSize(14);
  doc.setTextColor(11, 93, 46);
  doc.text(`INLD Door-to-Door Field List — Booth ${b.booth_no} (${b.village_name || ''})`, 14, 14);
  doc.setFontSize(10);
  doc.setTextColor(40);
  doc.text(`Constituency: ${b.constituency_name} | Zone: ${b.zone_name || '—'} | Total Voters: ${b.total_voters}`, 14, 21);
  doc.setFontSize(11);
  doc.setTextColor(193, 59, 50);
  doc.text(`WIN TARGET (38%): ${b.target38}   |   GREEN SO FAR: ${b.green}   |   SHORTFALL: ${b.shortfall}`, 14, 28);

  doc.autoTable({
    startY: 33,
    head: [['S.No', 'Voter Name', 'Father / Husband Name', 'Age', 'Gen', 'House', 'EPIC No.', 'Tick']],
    body: voters.map(v => [
      v.sno || '', v.name_en || v.name_hi, v.father_en || v.father_hi || '', v.age || '', v.gender || '', v.house_no || '', v.epic_no || '', v.green ? '[✓]' : '[   ]'
    ]),
    styles: { fontSize: 7.5 },
    headStyles: { fillColor: [11, 93, 46] }
  });
  stampPdfWatermark(doc);
  doc.save(`Field_List_Booth_${b.booth_no}.pdf`);
  await logExportAudit('PDF', 'field_list', { booth_id: boothId }, voters.length);
  showToast(`Field List PDF downloaded for Booth ${b.booth_no}`);
}

async function exportVotersExcel() {
  const vQs = new URLSearchParams({ all: 'true' });
  if (VOTER_FILTERS.booth_id) vQs.set('booth_id', VOTER_FILTERS.booth_id);
  if (VOTER_FILTERS.status) vQs.set('status', VOTER_FILTERS.status);
  if (VOTER_FILTERS.gender) vQs.set('gender', VOTER_FILTERS.gender);
  if (VOTER_FILTERS.q) vQs.set('q', VOTER_FILTERS.q);
  const res = await api(`/api/voters?${vQs.toString()}`);
  const header = ['S.No', 'Booth', 'Name (EN)', 'Name (HI)', 'Father (EN)', 'Age', 'Gender', 'House', 'EPIC No', 'Mobile', 'Green', 'Marked By'];
  const aoa = [header, ...res.voters.map(v => [v.sno, v.booth_no, v.name_en, v.name_hi, v.father_en, v.age, v.gender, v.house_no, v.epic_no, v.mobile, v.green ? 'YES' : 'NO', v.green_marked_by_name])];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Voters');
  XLSX.writeFile(wb, `INLD_Voters_${new Date().toISOString().slice(0, 10)}.xlsx`);
  await logExportAudit('EXCEL', 'voters', VOTER_FILTERS, res.voters.length);
  showToast(`Exported ${res.voters.length} voters`);
}

// US-9.3: Manual Add Voter Modal
async function openAddVoterModal() {
  const bRes = await api(`/api/areas/booths?${AREA_CTX.constituency_id ? 'constituency_id=' + AREA_CTX.constituency_id : ''}`);
  openModal(`
    <h3>Add Voter Manually</h3>
    <p class="hint">Record will be tagged "Added manually" and checked for duplicate EPIC number.</p>
    <div class="row">
      <div class="field"><label>Booth *</label>
        <select id="avBooth">${bRes.booths.map(b => `<option value="${b.id}" ${String(b.id) === String(VOTER_FILTERS.booth_id) ? 'selected' : ''}>Booth ${b.booth_no} — ${esc(b.village_name || '')}</option>`).join('')}</select>
      </div>
      <div class="field"><label>S.No (optional)</label><input type="number" id="avSno"></div>
    </div>
    <div class="row">
      <div class="field"><label>Voter Name (English) *</label><input type="text" id="avNameEn"></div>
      <div class="field"><label>Voter Name (Hindi)</label><input type="text" id="avNameHi"></div>
    </div>
    <div class="row">
      <div class="field"><label>Father / Husband Name</label><input type="text" id="avFather"></div>
      <div class="field"><label>EPIC (Voter ID) No.</label><input type="text" id="avEpic"></div>
    </div>
    <div class="row">
      <div class="field"><label>Age</label><input type="number" id="avAge"></div>
      <div class="field"><label>Gender</label><select id="avGen"><option>Male</option><option>Female</option><option>Other</option></select></div>
      <div class="field"><label>House No.</label><input type="text" id="avHouse"></div>
      <div class="field"><label>Mobile</label><input type="tel" id="avMob" maxlength="10"></div>
    </div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn" onclick="submitManualVoter()">Save Voter</button>
    </div>
  `);
}
async function submitManualVoter() {
  try {
    await api('/api/voters', {
      method: 'POST',
      body: JSON.stringify({
        booth_id: document.getElementById('avBooth').value,
        sno: document.getElementById('avSno').value || null,
        name_en: document.getElementById('avNameEn').value.trim(),
        name_hi: document.getElementById('avNameHi').value.trim(),
        father_en: document.getElementById('avFather').value.trim(),
        epic_no: document.getElementById('avEpic').value.trim(),
        age: document.getElementById('avAge').value || null,
        gender: document.getElementById('avGen').value,
        house_no: document.getElementById('avHouse').value.trim(),
        mobile: document.getElementById('avMob').value.trim()
      })
    });
    closeModal(); showToast('Voter added manually'); switchTab('voters');
  } catch (err) { showToast(err.message); }
}

// US-9.1: Admin Voter Excel Upload with background progress bar
function openVoterUploadModal() {
  const constOpts = BOOT.areas.constituencies.map(c => `<option value="${c.id}" ${String(c.id) === String(AREA_CTX.constituency_id) ? 'selected' : ''}>${c.ac_no ? c.ac_no + ' - ' : ''}${esc(c.name)} (${esc(c.district_name)})</option>`).join('');
  openModal(`
    <h3>Upload Constituency Voter List (Excel)</h3>
    <p class="hint">Columns: <b>Serial No, Booth No, Voter Name, Father/Husband Name, Age, Gender, House No, EPIC No</b>. Re-uploading matches by EPIC and preserves all existing Green marks!</p>
    <div class="field"><label>Constituency *</label><select id="vuConst">${constOpts}</select></div>
    <div class="field"><label>Excel File (.xlsx / .csv) *</label><input type="file" id="vuFile" accept=".xlsx,.xls,.csv"></div>
    <div id="vuProgressArea" class="hidden">
      <div id="vuStatusTxt" class="hint" style="font-weight:600; color:var(--primary);">Uploading…</div>
      <div class="progress-wrap"><div class="progress-fill" id="vuBar" style="width:10%"></div></div>
    </div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Close</button>
      <button class="btn" id="vuStartBtn" onclick="startVoterUpload()">Start Upload</button>
    </div>
  `);
}
async function startVoterUpload() {
  const file = document.getElementById('vuFile').files[0];
  const constId = document.getElementById('vuConst').value;
  if (!file || !constId) { showToast('Pick constituency and Excel file'); return; }
  const fd = new FormData();
  fd.append('file', file);
  fd.append('constituency_id', constId);
  document.getElementById('vuStartBtn').disabled = true;
  document.getElementById('vuProgressArea').classList.remove('hidden');
  try {
    const res = await api('/api/voters/upload', { method: 'POST', body: fd });
    const poll = setInterval(async () => {
      const st = await api(`/api/imports/${res.batchId}`);
      const b = st.batch;
      document.getElementById('vuBar').style.width = `${b.progress_pct}%`;
      document.getElementById('vuStatusTxt').textContent = `${b.status.toUpperCase()} — ${b.progress_pct}% (${fmt(b.saved_rows)} saved, ${fmt(b.failed_rows)} failed)`;
      if (b.status === 'completed' || b.status === 'failed') {
        clearInterval(poll);
        showToast(b.status === 'completed' ? `Voter list upload complete (${fmt(b.saved_rows)} rows)!` : 'Upload failed');
        if (b.status === 'completed') switchTab('voters');
      }
    }, 1500);
  } catch (err) {
    document.getElementById('vuStartBtn').disabled = false;
    showToast(err.message);
  }
}

/* ============================= TARGET SHEET / COMPARISON SHEET (US-10.2) ============================= */
let TS_FILTER = { status: '', sort: 'shortfall' };
let LAST_TS_DATA = null;

PANEL_RENDERERS.targetsheet = async function (el) {
  const qs = new URLSearchParams({ sort: TS_FILTER.sort });
  if (AREA_CTX.district_id) qs.set('district_id', AREA_CTX.district_id);
  if (AREA_CTX.constituency_id) qs.set('constituency_id', AREA_CTX.constituency_id);
  if (AREA_CTX.zone_id) qs.set('zone_id', AREA_CTX.zone_id);
  if (TS_FILTER.status) qs.set('status', TS_FILTER.status);

  const data = await api(`/api/target-sheet?${qs.toString()}`);
  LAST_TS_DATA = data;
  const t = data.totals;

  el.innerHTML = `
  <div class="section-head">
    <div>
      <h2>Target Sheet (Comparison Sheet)</h2>
      <p>Booth-by-booth micro-voter targets: Polled (${data.settings.turnoutPct}%) · Win Target (${data.settings.targetPct}% of Total) · Default sorted highest shortfall first.</p>
    </div>
    <div class="head-actions">
      ${hasPerm('export_data') ? `
        <button class="btn outline" onclick="exportTargetSheetExcel()">⇩ Export Excel</button>
        <button class="btn gold" onclick="exportTargetSheetPDF()">⇩ Export Watermarked PDF</button>
      ` : ''}
    </div>
  </div>

  <div class="search-row">
    <select onchange="TS_FILTER.status=this.value; switchTab('targetsheet');">
      <option value="">All Statuses</option>
      <option value="No marking" ${TS_FILTER.status === 'No marking' ? 'selected' : ''}>No marking (Grey)</option>
      <option value="In progress" ${TS_FILTER.status === 'In progress' ? 'selected' : ''}>In progress (Amber)</option>
      <option value="On Target" ${TS_FILTER.status === 'On Target' ? 'selected' : ''}>On Target (Green)</option>
    </select>
    <select onchange="TS_FILTER.sort=this.value; switchTab('targetsheet');">
      <option value="shortfall" ${TS_FILTER.sort === 'shortfall' ? 'selected' : ''}>Sort: Highest Shortfall First</option>
      <option value="booth" ${TS_FILTER.sort === 'booth' ? 'selected' : ''}>Sort: Booth Number</option>
      <option value="green_desc" ${TS_FILTER.sort === 'green_desc' ? 'selected' : ''}>Sort: Highest Green First</option>
    </select>
    <span class="hint" style="margin-left:auto;">${data.rows.length} booths</span>
  </div>

  <div class="card">
    <div class="table-wrap">
      <table>
        <thead><tr>
          <th>Village</th><th>Zone</th><th>Booth</th><th>Total Voters</th>
          <th>Polled (${data.settings.turnoutPct}%)</th><th>Target (${data.settings.targetPct}%)</th>
          <th>Green Marked</th><th>Shortfall</th><th>Status</th><th></th>
        </tr></thead>
        <tbody>
          ${data.rows.map(r => `
            <tr>
              <td><b>${esc(r.village_name || r.booth_name)}</b></td>
              <td>${esc(r.zone_name || '—')}</td>
              <td><b>${r.booth_no}</b></td>
              <td>${fmt(r.total_voters)}</td>
              <td>${fmt(r.poll70)}</td>
              <td><b>${fmt(r.target38)}</b></td>
              <td style="color:var(--primary); font-weight:700;">${fmt(r.green)}</td>
              <td style="color:${r.shortfall > 0 ? 'var(--red)' : 'var(--primary)'}; font-weight:700;">${fmt(r.shortfall)}</td>
              <td><span class="badge ${r.status === 'On Target' ? 'green' : r.status === 'In progress' ? 'amber' : 'gray'}">${r.status}</span></td>
              <td style="white-space:nowrap;">
                <button class="btn sm outline" onclick="openBoothVoterList(${r.id}, ${r.booth_no})">Open Voters</button>
              </td>
            </tr>
          `).join('') || '<tr><td colspan="10" class="empty">No booths match.</td></tr>'}
        </tbody>
        <tfoot>
          <tr style="font-weight:700; background:var(--paper); border-top:2px solid var(--line);">
            <td colspan="3">TOTAL (${data.rows.length} booths)</td>
            <td>${fmt(t.total_voters)}</td><td>${fmt(t.poll70)}</td><td>${fmt(t.target38)}</td>
            <td style="color:var(--primary)">${fmt(t.green)}</td>
            <td style="color:${t.shortfall > 0 ? 'var(--red)' : 'var(--primary)'}">${fmt(t.shortfall)}</td>
            <td colspan="2"></td>
          </tr>
        </tfoot>
      </table>
    </div>
  </div>
  `;
};

async function exportTargetSheetExcel() {
  if (!LAST_TS_DATA) return;
  const header = ['Booth', 'Village', 'Zone', 'Total Voters', 'Polled 70%', 'Target 38%', 'Green Marked', 'Shortfall', 'Status'];
  const aoa = [header, ...LAST_TS_DATA.rows.map(r => [r.booth_no, r.village_name, r.zone_name, r.total_voters, r.poll70, r.target38, r.green, r.shortfall, r.status])];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Target Sheet');
  XLSX.writeFile(wb, `INLD_Target_Sheet_${new Date().toISOString().slice(0, 10)}.xlsx`);
  await logExportAudit('EXCEL', 'target_sheet', TS_FILTER, LAST_TS_DATA.rows.length);
  showToast('Target Sheet Excel exported');
}

async function exportTargetSheetPDF() {
  if (!LAST_TS_DATA) return;
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFontSize(14);
  doc.setTextColor(11, 93, 46);
  doc.text('MY INLD — Target Sheet (Comparison Sheet)', 14, 14);
  doc.autoTable({
    startY: 20,
    head: [['Booth', 'Village', 'Zone', 'Total Voters', 'Polled 70%', 'Target 38%', 'Green Marked', 'Shortfall', 'Status']],
    body: LAST_TS_DATA.rows.map(r => [r.booth_no, r.village_name || '', r.zone_name || '', r.total_voters, r.poll70, r.target38, r.green, r.shortfall, r.status]),
    styles: { fontSize: 8 },
    headStyles: { fillColor: [11, 93, 46] }
  });
  stampPdfWatermark(doc);
  doc.save(`INLD_Target_Sheet_${new Date().toISOString().slice(0, 10)}.pdf`);
  await logExportAudit('PDF', 'target_sheet', TS_FILTER, LAST_TS_DATA.rows.length);
  showToast('Target Sheet PDF exported');
}

/* ============================= GREEN MARK SHEET (US-10.4) ============================= */
PANEL_RENDERERS.greensheet = async function (el) {
  const qs = new URLSearchParams({ sort: 'booth' });
  if (AREA_CTX.district_id) qs.set('district_id', AREA_CTX.district_id);
  if (AREA_CTX.constituency_id) qs.set('constituency_id', AREA_CTX.constituency_id);
  if (AREA_CTX.zone_id) qs.set('zone_id', AREA_CTX.zone_id);
  const data = await api(`/api/target-sheet?${qs.toString()}`);
  window._lastGreenSheetRows = data.rows;

  el.innerHTML = `
  <div class="section-head">
    <div>
      <h2>Green Mark Sheet</h2>
      <p>Per-booth confirmed green supporters and % marked out of total voters.</p>
    </div>
    ${hasPerm('export_data') ? `<button class="btn gold" onclick="exportGreenSheetPDF()">⇩ Export Watermarked PDF</button>` : ''}
  </div>
  <div class="card">
    <div class="table-wrap">
      <table>
        <thead><tr><th>Booth</th><th>Village</th><th>Zone</th><th>Total Voters</th><th>Green Marked</th><th>% Marked</th><th>Progress</th></tr></thead>
        <tbody>
          ${data.rows.map(r => `
            <tr>
              <td><b>${r.booth_no}</b></td>
              <td>${esc(r.village_name || '')}</td>
              <td>${esc(r.zone_name || '—')}</td>
              <td>${fmt(r.total_voters)}</td>
              <td style="font-weight:700; color:var(--primary)">${fmt(r.green)}</td>
              <td><span class="badge ${r.greenPct >= 38 ? 'green' : r.greenPct > 0 ? 'amber' : 'gray'}">${r.greenPct}%</span></td>
              <td style="width:160px;"><div class="barbg"><div class="barfill" style="width:${Math.min(100, r.greenPct * 2)}%; background:var(--primary)"></div></div></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  </div>
  `;
};

async function exportGreenSheetPDF() {
  const rows = window._lastGreenSheetRows || [];
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  doc.setFontSize(14);
  doc.setTextColor(11, 93, 46);
  doc.text('MY INLD — Green Mark Sheet', 14, 14);
  doc.autoTable({
    startY: 22,
    head: [['Booth', 'Village', 'Zone', 'Total Voters', 'Green Marked', '% Marked']],
    body: rows.map(r => [r.booth_no, r.village_name || '', r.zone_name || '', r.total_voters, r.green, `${r.greenPct}%`]),
    styles: { fontSize: 8 },
    headStyles: { fillColor: [11, 93, 46] }
  });
  stampPdfWatermark(doc);
  doc.save(`INLD_Green_Mark_Sheet_${new Date().toISOString().slice(0, 10)}.pdf`);
  await logExportAudit('PDF', 'green_mark_sheet', AREA_CTX, rows.length);
  showToast('Green Mark Sheet PDF exported');
}

/* ============================= EPIC 11: TARGET & CAMPAIGN TASKS ============================= */
let CAMP_STATUS_FILTER = '';
PANEL_RENDERERS.campaign = async function (el) {
  const qs = new URLSearchParams();
  if (AREA_CTX.constituency_id) qs.set('constituency_id', AREA_CTX.constituency_id);
  if (AREA_CTX.zone_id) qs.set('zone_id', AREA_CTX.zone_id);
  if (CAMP_STATUS_FILTER) qs.set('status', CAMP_STATUS_FILTER);

  const [tRes, tsRes] = await Promise.all([
    api(`/api/campaign?${qs.toString()}`),
    api(`/api/target-sheet?${qs.toString()}`)
  ]);

  el.innerHTML = `
  <div class="section-head">
    <div>
      <h2>Target &amp; Campaign Tasks</h2>
      <p>Assign time-bound campaign targets to booths or entire zones. Booth Admins see tasks on login and mark Done.</p>
    </div>
    ${hasPerm('campaign_create') ? `<button class="btn gold" onclick="openCreateCampaignModal()">＋ Add Campaign Task</button>` : ''}
  </div>

  <div class="search-row">
    <select onchange="CAMP_STATUS_FILTER=this.value; switchTab('campaign');">
      <option value="">All Task Statuses</option>
      <option value="Pending" ${CAMP_STATUS_FILTER === 'Pending' ? 'selected' : ''}>Pending</option>
      <option value="In Progress" ${CAMP_STATUS_FILTER === 'In Progress' ? 'selected' : ''}>In Progress</option>
      <option value="Overdue" ${CAMP_STATUS_FILTER === 'Overdue' ? 'selected' : ''}>Overdue (Red)</option>
      <option value="Done" ${CAMP_STATUS_FILTER === 'Done' ? 'selected' : ''}>Done</option>
    </select>
    <span class="hint" style="margin-left:auto;">${tRes.tasks.length} tasks</span>
  </div>

  <div class="card" style="margin-bottom:16px;">
    <h3 style="margin:0 0 10px; font-size:16px;">Campaign Task Tracker</h3>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Task &amp; Details</th><th>Booth / Zone</th><th>Assignee</th><th>Due Date</th><th>Status</th><th>Completion Note</th><th></th></tr></thead>
        <tbody>
          ${tRes.tasks.map(t => `
            <tr style="${t.isOverdue ? 'background:var(--red-soft)' : ''}">
              <td><b>${esc(t.title)}</b><div class="hint" style="margin:0">${esc(t.details || '')}</div></td>
              <td>${t.booth_no ? `<b>Booth ${t.booth_no}</b> (${esc(t.village_name || '')})` : esc(t.zone_name || t.constituency_name || '—')}</td>
              <td>${esc(t.assignee_name || '—')}</td>
              <td style="font-weight:${t.isOverdue ? '700' : '400'}; color:${t.isOverdue ? 'var(--red)' : 'inherit'}">${t.due_str || '—'}</td>
              <td><span class="badge ${t.displayStatus === 'Done' ? 'green' : t.displayStatus === 'Overdue' ? 'red' : 'amber'}">${t.displayStatus}</span></td>
              <td>${t.completion_note ? `${esc(t.completion_note)}<div class="hint" style="margin:0">by ${esc(t.completed_by_name)}</div>` : '—'}</td>
              <td style="white-space:nowrap; text-align:right;">
                ${t.status !== 'Done' && hasPerm('campaign_done') ? `<button class="btn sm green" onclick="openCompleteTaskModal('${t.id}')">✓ Mark Done</button>` : ''}
                ${hasPerm('campaign_create') ? `<button class="icon-btn" onclick="deleteCampaignTask('${t.id}')">🗑</button>` : ''}
              </td>
            </tr>
          `).join('') || '<tr><td colspan="7" class="empty">No campaign tasks match.</td></tr>'}
        </tbody>
      </table>
    </div>
  </div>

  <div class="card">
    <h3 style="margin:0 0 10px; font-size:16px;">Top Shortfall Booths Needing Campaign Push</h3>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Rank</th><th>Booth</th><th>Village</th><th>Zone</th><th>Target 38%</th><th>Green</th><th>Shortfall</th></tr></thead>
        <tbody>
          ${tsRes.rows.slice(0, 12).map((r, i) => `
            <tr><td>${i + 1}</td><td><b>${r.booth_no}</b></td><td>${esc(r.village_name || '')}</td><td>${esc(r.zone_name || '—')}</td><td>${fmt(r.target38)}</td><td>${fmt(r.green)}</td><td><span class="badge red">${fmt(r.shortfall)}</span></td></tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  </div>
  `;
};

async function openCreateCampaignModal() {
  const constId = AREA_CTX.constituency_id || CURRENT_USER.constituency_id || BOOT.areas.constituencies[0]?.id;
  const [zRes, bRes] = await Promise.all([
    api(`/api/areas/zones?constituency_id=${constId}`),
    api(`/api/areas/booths?constituency_id=${constId}`)
  ]);
  openModal(`
    <h3>Create Campaign Task</h3>
    <div class="field"><label>Task Title *</label><input type="text" id="ctTitle" placeholder="e.g. Complete green marking of 339 supporters"></div>
    <div class="field"><label>Details / Instructions</label><textarea id="ctDetails" rows="2"></textarea></div>
    <div class="row">
      <div class="field"><label>Assign to Zone (optional)</label>
        <select id="ctZone">
          <option value="">— Select Zone —</option>
          ${zRes.zones.map(z => `<option value="${z.id}">${esc(z.name)} (${z.booth_count} booths)</option>`).join('')}
        </select>
      </div>
      <div class="field" style="display:flex; align-items:center; gap:6px; padding-top:18px;">
        <input type="checkbox" id="ctWholeZone" style="width:auto;">
        <label for="ctWholeZone" style="margin:0; text-transform:none;">Assign to ALL booths in selected zone</label>
      </div>
    </div>
    <div class="field"><label>Or Select Specific Booth(s) (Ctrl+Click for multiple)</label>
      <select id="ctBooths" multiple size="5">
        ${bRes.booths.map(b => `<option value="${b.id}">Booth ${b.booth_no} — ${esc(b.village_name || '')}</option>`).join('')}
      </select>
    </div>
    <div class="row">
      <div class="field"><label>Start Date</label><input type="date" id="ctStart" value="${new Date().toISOString().slice(0, 10)}"></div>
      <div class="field"><label>Due Date *</label><input type="date" id="ctDue"></div>
      <div class="field"><label>Assignee Name (optional)</label><input type="text" id="ctAssignee"></div>
    </div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn" onclick="submitCampaignTask(${constId})">Assign Task</button>
    </div>
  `);
}

async function submitCampaignTask(constId) {
  const boothSel = document.getElementById('ctBooths');
  const boothIds = Array.from(boothSel.selectedOptions).map(o => Number(o.value));
  try {
    const r = await api('/api/campaign', {
      method: 'POST',
      body: JSON.stringify({
        title: document.getElementById('ctTitle').value.trim(),
        details: document.getElementById('ctDetails').value.trim(),
        constituency_id: constId,
        zone_id: document.getElementById('ctZone').value || null,
        assign_whole_zone: document.getElementById('ctWholeZone').checked,
        booth_ids: boothIds,
        start_date: document.getElementById('ctStart').value || null,
        due_date: document.getElementById('ctDue').value || null,
        assignee_name: document.getElementById('ctAssignee').value.trim()
      })
    });
    closeModal(); showToast(`Assigned task to ${r.createdCount} booth(s)`); switchTab('campaign');
  } catch (err) { showToast(err.message); }
}

function openCompleteTaskModal(taskId) {
  openModal(`
    <h3>Mark Campaign Task Done</h3>
    <div class="field"><label>Completion Note</label><textarea id="doneNote" rows="3" placeholder="e.g. Completed door-to-door survey and marked supporters green."></textarea></div>
    <div class="actions">
      <button class="btn outline" onclick="closeModal()">Cancel</button>
      <button class="btn green" onclick="submitCompleteTask('${taskId}')">✓ Confirm Done</button>
    </div>
  `);
}
async function submitCompleteTask(taskId) {
  try {
    await api(`/api/campaign/${taskId}/complete`, { method: 'PATCH', body: JSON.stringify({ status: 'Done', completion_note: document.getElementById('doneNote').value }) });
    closeModal(); showToast('Task marked Done!'); switchTab(ACTIVE_TAB);
  } catch (err) { showToast(err.message); }
}
async function deleteCampaignTask(taskId) {
  if (!confirm('Delete this campaign task?')) return;
  await api(`/api/campaign/${taskId}`, { method: 'DELETE' });
  switchTab('campaign');
}


/* ============================= INLD CAMPAIGN MANAGEMENT SYSTEM (DAILY TASK & MESSAGE PORTAL) ============================= */
let CMS_RUN_TOKEN = 0;

PANEL_RENDERERS.campaign_system = async function (el) {
  CMS_RUN_TOKEN++;
  const D = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long' }).toUpperCase();
  const STEPS = [
    ['8:00 AM', 'Generate'],
    ['8:30 AM', 'Distribute'],
    ['12:00 PM', 'Reminder'],
    ['5:00 PM', 'Collect'],
    ['6:00 PM', 'Verify'],
    ['8:00 PM', 'Report']
  ];

  el.innerHTML = `
  <div class="cms-shell">
    <div class="section-head" style="margin-bottom:12px;">
      <div>
        <h2>INLD Campaign Management System</h2>
        <p style="letter-spacing:.05em; font-weight:600;">DAILY TASK &amp; MESSAGE PORTAL · ${esc(D)}</p>
      </div>
    </div>

    <button id="cmsGoBtn" class="cms-run-btn" onclick="runCampaignSystemCycle()">▶ Run Today’s Cycle</button>

    <div class="card" style="margin-top:12px;">
      <div class="cms-steps" id="cmsSteps">
        ${STEPS.map((s, i) => `<div class="cms-st" id="cmsStep${i}"><b>${s[0]}</b>${s[1]}</div>`).join('')}
      </div>
    </div>

    <div class="card" style="margin-top:12px;">
      <h3 style="margin:0 0 10px; font-size:13px; color:var(--ink-soft); text-transform:uppercase; letter-spacing:.05em;">Live Dashboard</h3>
      <div class="cms-stats">
        <div><span id="cmsA">0</span>Assigned</div>
        <div><span id="cmsC" style="color:var(--primary)">0</span>Completed</div>
        <div><span id="cmsP" style="color:#b45309">0</span>In progress</div>
        <div><span id="cmsN" style="color:#c2410c">0</span>Not submitted</div>
      </div>
      <div class="cms-bar"><i id="cmsBar"></i></div>
    </div>

    <div class="card" style="margin-top:12px;">
      <h3 style="margin:0 0 6px; font-size:13px; color:var(--ink-soft); text-transform:uppercase; letter-spacing:.05em;">WhatsApp</h3>
      <div id="cmsChat" style="color:var(--ink-soft); font-size:13px;">Press the button to start.</div>
    </div>

    <div class="card" style="margin-top:12px;">
      <h3 style="margin:0 0 8px; font-size:13px; color:var(--ink-soft); text-transform:uppercase; letter-spacing:.05em;">Booth Tasks</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>ID</th><th>Booth</th><th>Done</th><th>Status</th></tr></thead>
          <tbody id="cmsTb"><tr><td colspan="4" class="empty" style="padding:16px;">No tasks generated yet — click <b>Run Today’s Cycle</b> above.</td></tr></tbody>
        </table>
      </div>
    </div>

    <div class="card" id="cmsRep" style="display:none; margin-top:12px; border-left:4px solid var(--primary);">
      <h3 style="margin:0 0 6px; font-size:13px; color:var(--primary-dark); text-transform:uppercase; letter-spacing:.05em;">8:00 PM Management Report</h3>
      <div id="cmsRt" style="font-size:14px; line-height:1.6;"></div>
    </div>
  </div>
  `;
};

async function runCampaignSystemCycle() {
  const myToken = ++CMS_RUN_TOKEN;
  const D = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long' }).toUpperCase();
  const booths = [
    ['KHAN-001', '1 – Khanpur', 339],
    ['SONI-002', '2 – Sonipat', 280],
    ['ROHT-003', '3 – Rohtak', 210],
    ['HISR-004', '4 – Hisar', 305],
    ['SIRS-005', '5 – Sirsa', 190],
    ['FATE-006', '6 – Fatehabad', 250],
    ['JIND-007', '7 – Jind', 175],
    ['ELLE-008', '8 – Ellenabad', 320]
  ];

  const byId = id => document.getElementById(id);
  const alive = () => myToken === CMS_RUN_TOKEN && Boolean(byId('cmsGoBtn'));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  let T = [];

  const render = () => {
    if (!alive()) return;
    byId('cmsTb').innerHTML = T.map(t =>
      `<tr><td><b>${esc(t.id)}</b></td><td>${esc(t.b)}</td><td>${t.d}/${t.n}</td><td><span class="cms-tag ${t.s}">${t.s}</span></td></tr>`
    ).join('');
    const c = T.filter(t => t.s === 'Done').length;
    const p = T.filter(t => t.s === 'Partial').length;
    const n = T.filter(t => t.s === 'Missed').length;
    byId('cmsA').textContent = T.length;
    byId('cmsC').textContent = c;
    byId('cmsP').textContent = p;
    byId('cmsN').textContent = n;
    byId('cmsBar').style.width = (T.length ? (c / T.length) * 100 : 0) + '%';
  };

  const setChat = html => { if (alive()) byId('cmsChat').innerHTML = html; };
  const setStep = idx => {
    if (!alive()) return;
    document.querySelectorAll('.cms-st').forEach((e, j) => e.classList.toggle('on', j <= idx));
  };

  byId('cmsGoBtn').disabled = true;
  byId('cmsRep').style.display = 'none';
  T = [];
  render();

  // Step 1: 8:00 AM Generate
  setStep(0);
  T = booths.map(b => ({ id: b[0], b: b[1], n: b[2], d: 0, s: 'Pending' }));
  render();
  setChat('Tasks generated for ' + T.length + ' booth coordinators.');
  await wait(1200);
  if (!alive()) return;

  // Step 2: 8:30 AM Distribute
  setStep(1);
  const t0 = T[0];
  setChat(`<div class="cms-wa-msg">NEW TASK ASSIGNED – ${D}\nBooth: ${t0.b}\nTask ID: ${t0.id}\nTask: Verify voter field list and update supporter records.\nTarget: ${t0.n} records · Deadline: 6:00 PM\n\nReply:\nTASK ID: ${t0.id}\nCOMPLETED: ___\nPENDING: ___\nPROBLEM: ___</div>`);
  await wait(2200);
  if (!alive()) return;

  // Step 3: 12:00 PM Reminder
  setStep(2);
  setChat('Midday reminder sent to workers with no progress.');
  T.forEach(x => { x.d = Math.round(x.n * Math.random() * 0.4); x.s = 'Partial'; });
  render();
  await wait(1500);
  if (!alive()) return;

  // Step 4: 5:00 PM Collect
  setStep(3);
  T.forEach(x => {
    const r = Math.random();
    if (r < 0.15) { x.s = 'Missed'; x.d = 0; }
    else if (r < 0.65) { x.d = x.n; x.s = 'Done'; }
    else { x.d = Math.round(x.n * (0.3 + Math.random() * 0.5)); x.s = 'Partial'; }
  });
  render();
  const sample = T.find(q => q.s === 'Partial') || T[0];
  setChat(
    `<div class="cms-wa-msg reply">TASK ID: ${sample.id}\nCOMPLETED: ${sample.d}\nPENDING: ${sample.n - sample.d}\nSTATUS: PARTIAL</div>` +
    `<div class="cms-wa-msg">Your report has been received.\n${sample.d} completed out of ${sample.n}.\nCompletion: ${((sample.d / sample.n) * 100).toFixed(1)}%\nStatus: PARTIAL. Please submit the remaining work before the deadline.</div>`
  );
  await wait(2400);
  if (!alive()) return;

  // Step 5: 6:00 PM Verify
  setStep(4);
  setChat('Supervisor verified submissions. Approved data updated the tracker. Missed tasks escalated to Zone Coordinator.');
  await wait(1500);
  if (!alive()) return;

  // Step 6: 8:00 PM Report
  setStep(5);
  const doneCnt = T.filter(q => q.s === 'Done').length;
  const missedCnt = T.filter(q => q.s === 'Missed').length;
  const tot = T.reduce((s, q) => s + q.n, 0);
  const dn = T.reduce((s, q) => s + q.d, 0);
  byId('cmsRt').innerHTML = `Tasks: <b>${T.length}</b> · Completed: <b>${doneCnt}</b> · Partial: <b>${T.length - doneCnt - missedCnt}</b> · Not submitted: <b>${missedCnt}</b><br>Records done: <b>${fmt(dn)}</b> of <b>${fmt(tot)}</b> (<b>${((dn / tot) * 100).toFixed(0)}%</b>)<br>Overdue escalated: <b>${missedCnt}</b>`;
  byId('cmsRep').style.display = 'block';
  setChat('Daily report sent to District, Halka and State dashboards.');
  byId('cmsGoBtn').disabled = false;
  byId('cmsGoBtn').textContent = '↻ Run Again';
}
