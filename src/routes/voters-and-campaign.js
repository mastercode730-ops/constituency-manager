const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const { pool, uid, logAudit } = require('../db');
const { requireAuth, requirePermission, hasPerm, isRecordInUserScope } = require('../middleware/auth');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1024 * 1024 } });

async function getTargetSettings() {
  const r = await pool.query(`SELECT value FROM app_settings WHERE key = 'targets'`);
  return r.rows[0]?.value || { turnoutPct: 70, targetPct: 38, formula: 'total', locked: true };
}

function calcTargets(totalVoters, settings) {
  const tv = Number(totalVoters) || 0;
  const poll70 = Math.ceil(tv * (Number(settings.turnoutPct || 70) / 100));
  const target38 = settings.formula === 'polled'
    ? Math.ceil(poll70 * (Number(settings.targetPct || 38) / 100))
    : Math.ceil(tv * (Number(settings.targetPct || 38) / 100));
  return { poll70, target38 };
}

/* ============================= EPIC 9: VOTERS LIST & SEARCH ============================= */
router.get('/voters', requireAuth, requirePermission('voters_view'), async (req, res) => {
  try {
    const {
      district_id, constituency_id, zone_id, village_id, booth_id, booth_no,
      gender, min_age, max_age, status, q, page = 1, pageSize = 50, all = 'false'
    } = req.query;

    const conds = [];
    const params = [];

    // Strict area scope (US-4.6 & US-9.2 AC3)
    if (req.user.role_key !== 'admin') {
      if (req.user.booth_id) { params.push(req.user.booth_id); conds.push(`v.booth_id = $${params.length}`); }
      else if (req.user.zone_id) { params.push(req.user.zone_id); conds.push(`b.zone_id = $${params.length}`); }
      else if (req.user.constituency_id) { params.push(req.user.constituency_id); conds.push(`v.constituency_id = $${params.length}`); }
      else if (req.user.district_id) { params.push(req.user.district_id); conds.push(`c.district_id = $${params.length}`); }
    }

    if (district_id) { params.push(Number(district_id)); conds.push(`c.district_id = $${params.length}`); }
    if (constituency_id) { params.push(Number(constituency_id)); conds.push(`v.constituency_id = $${params.length}`); }
    if (zone_id) { params.push(Number(zone_id)); conds.push(`b.zone_id = $${params.length}`); }
    if (village_id) { params.push(Number(village_id)); conds.push(`b.village_id = $${params.length}`); }
    if (booth_id) { params.push(Number(booth_id)); conds.push(`v.booth_id = $${params.length}`); }
    if (booth_no) { params.push(Number(booth_no)); conds.push(`v.booth_no = $${params.length}`); }

    // Context stats (before status/search/gender filter so header shows "X voters · Y green · Z pending" per US-9.2 AC1)
    const ctxWhere = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const ctxRes = await pool.query(
      `SELECT COUNT(*)::int AS total,
              SUM(CASE WHEN v.green THEN 1 ELSE 0 END)::int AS green
       FROM voters v
       JOIN booths b ON b.id = v.booth_id
       JOIN constituencies c ON c.id = v.constituency_id
       ${ctxWhere}`,
      params
    );
    const contextTotal = ctxRes.rows[0]?.total || 0;
    const contextGreen = ctxRes.rows[0]?.green || 0;

    if (gender) { params.push(gender); conds.push(`LOWER(v.gender) = LOWER($${params.length})`); }
    if (min_age) { params.push(Number(min_age)); conds.push(`v.age >= $${params.length}`); }
    if (max_age) { params.push(Number(max_age)); conds.push(`v.age <= $${params.length}`); }
    if (status === 'green') conds.push(`v.green = TRUE`);
    else if (status === 'pending') conds.push(`v.green = FALSE`);
    else if (status === 'manual') conds.push(`v.added_manually = TRUE`);

    if (q && q.trim()) {
      const term = q.trim();
      if (/^\d+$/.test(term)) {
        params.push(Number(term), `%${term}%`);
        conds.push(`(v.sno = $${params.length - 1} OR v.house_no ILIKE $${params.length} OR v.mobile ILIKE $${params.length})`);
      } else {
        params.push(`%${term}%`);
        conds.push(`(v.name_en ILIKE $${params.length} OR v.name_hi ILIKE $${params.length} OR v.father_en ILIKE $${params.length} OR v.epic_no ILIKE $${params.length} OR v.mobile ILIKE $${params.length})`);
      }
    }

    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const countRes = await pool.query(
      `SELECT COUNT(*)::int AS total
       FROM voters v JOIN booths b ON b.id = v.booth_id JOIN constituencies c ON c.id = v.constituency_id
       ${where}`,
      params
    );
    const total = countRes.rows[0].total;

    const baseSelect = `
      SELECT v.*, b.booth_name, vl.name AS master_village_name, z.name AS zone_name, c.name AS constituency_name
      FROM voters v
      JOIN booths b ON b.id = v.booth_id
      LEFT JOIN villages vl ON vl.id = b.village_id
      LEFT JOIN zones z ON z.id = b.zone_id
      JOIN constituencies c ON c.id = v.constituency_id
      ${where}
      ORDER BY v.booth_no ASC, COALESCE(v.sno, 999999) ASC
    `;

    if (all === 'true') {
      const r = await pool.query(`${baseSelect} LIMIT 15000`, params);
      return res.json({ voters: r.rows, total, contextTotal, contextGreen });
    }

    const pNum = Math.max(1, Number(page) || 1);
    const pSize = Math.min(200, Math.max(10, Number(pageSize) || 50));
    params.push(pSize, (pNum - 1) * pSize);
    const r = await pool.query(`${baseSelect} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);

    res.json({
      voters: r.rows,
      total,
      page: pNum,
      pageSize: pSize,
      pages: Math.max(1, Math.ceil(total / pSize)),
      contextTotal,
      contextGreen
    });
  } catch (err) {
    console.error('Voters query error:', err);
    res.status(500).json({ error: err.message });
  }
});

// US-9.3: Add a voter by hand (Admin only, EPIC duplicate check, marked added_manually=TRUE)
router.post('/voters', requireAuth, requirePermission('voters_edit'), async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.booth_id) return res.status(400).json({ error: 'Booth is required' });
    if (!b.name_en && !b.name_hi) return res.status(400).json({ error: 'Voter name is required' });

    const bRes = await pool.query(`SELECT b.*, v.name AS village_name FROM booths b LEFT JOIN villages v ON v.id = b.village_id WHERE b.id = $1`, [Number(b.booth_id)]);
    if (!bRes.rows.length) return res.status(404).json({ error: 'Booth not found' });
    const booth = bRes.rows[0];

    const epic = String(b.epic_no || '').trim().toUpperCase();
    if (epic) {
      const dup = await pool.query(`SELECT id, booth_no, name_en, name_hi FROM voters WHERE constituency_id = $1 AND UPPER(epic_no) = $2 LIMIT 1`, [booth.constituency_id, epic]);
      if (dup.rows.length) {
        return res.status(409).json({ error: `EPIC ${epic} already exists in Booth ${dup.rows[0].booth_no} (${dup.rows[0].name_en || dup.rows[0].name_hi})` });
      }
    }

    const nextSno = b.sno ? Number(b.sno) : ((await pool.query(`SELECT COALESCE(MAX(sno),0)::int AS m FROM voters WHERE booth_id = $1`, [booth.id])).rows[0].m + 1);
    const ins = await pool.query(
      `INSERT INTO voters (constituency_id, booth_id, booth_no, sno, name_en, name_hi, father_en, father_hi, age, gender, house_no, village_name, epic_no, mobile, added_manually)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,TRUE) RETURNING *`,
      [
        booth.constituency_id, booth.id, booth.booth_no, nextSno,
        (b.name_en || '').trim(), (b.name_hi || '').trim(),
        (b.father_en || '').trim(), (b.father_hi || '').trim(),
        b.age ? Number(b.age) : null, b.gender || 'Male',
        String(b.house_no || '').trim(), booth.village_name || '',
        epic, String(b.mobile || '').replace(/\D/g, '')
      ]
    );
    await pool.query(`UPDATE booths SET total_voters = total_voters + 1 WHERE id = $1`, [booth.id]);
    await logAudit({ user: req.user, action: 'ADD_VOTER_MANUAL', module: 'voters', recordId: ins.rows[0].id, summary: `Manually added voter ${b.name_en || b.name_hi} to Booth ${booth.booth_no}`, req });
    res.json({ voter: ins.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= US-10.3: INSTANT GREEN MARKING ============================= */
router.patch('/voters/:id/green', requireAuth, async (req, res) => {
  try {
    const vRes = await pool.query(
      `SELECT v.*, b.zone_id, c.district_id FROM voters v JOIN booths b ON b.id = v.booth_id JOIN constituencies c ON c.id = v.constituency_id WHERE v.id = $1`,
      [Number(req.params.id)]
    );
    if (!vRes.rows.length) return res.status(404).json({ error: 'Voter not found' });
    const voter = vRes.rows[0];

    if (!isRecordInUserScope(req.user, voter)) {
      return res.status(403).json({ error: 'Not allowed — you can only mark voters inside your own booth/area.' });
    }

    const nextGreen = req.body.green !== undefined ? Boolean(req.body.green) : !voter.green;
    if (nextGreen && !hasPerm(req.user, 'green_mark')) {
      return res.status(403).json({ error: 'Not allowed to mark green supporters.' });
    }
    if (!nextGreen && !hasPerm(req.user, 'green_unmark')) {
      return res.status(403).json({ error: 'Not allowed to remove a green mark.' });
    }

    await pool.query(
      `UPDATE voters
       SET green = $1, green_marked_by_id = $2, green_marked_by_name = $3, green_marked_at = NOW(), updated_at = NOW()
       WHERE id = $4`,
      [nextGreen, req.user.id, req.user.name, voter.id]
    );

    // Recalculate booth green_count accurately
    const gRes = await pool.query(`SELECT COUNT(*)::int AS g FROM voters WHERE booth_id = $1 AND green = TRUE`, [voter.booth_id]);
    const liveGreen = gRes.rows[0].g;
    await pool.query(`UPDATE booths SET green_count = $1 WHERE id = $2`, [liveGreen, voter.booth_id]);

    await logAudit({
      user: req.user,
      action: nextGreen ? 'GREEN_MARK' : 'GREEN_UNMARK',
      module: 'voters',
      recordId: voter.id,
      summary: `${nextGreen ? 'Marked green' : 'Un-marked'} ${voter.name_en || voter.name_hi} (Booth ${voter.booth_no}, S.No ${voter.sno || '-'})`,
      oldValue: { green: voter.green },
      newValue: { green: nextGreen },
      req
    });

    res.json({ ok: true, id: voter.id, booth_id: voter.booth_id, green: nextGreen, boothGreenCount: liveGreen });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/voters/bulk-green', requireAuth, async (req, res) => {
  try {
    const { ids, green } = req.body || {};
    if (!Array.isArray(ids) || !ids.length) return res.status(400).json({ error: 'No voters selected' });
    const nextGreen = Boolean(green);
    if (nextGreen && !hasPerm(req.user, 'green_mark')) return res.status(403).json({ error: 'Not allowed to mark green' });
    if (!nextGreen && !hasPerm(req.user, 'green_unmark')) return res.status(403).json({ error: 'Not allowed to unmark green' });

    const r = await pool.query(
      `UPDATE voters SET green = $1, green_marked_by_id = $2, green_marked_by_name = $3, green_marked_at = NOW(), updated_at = NOW()
       WHERE id = ANY($4::bigint[])
       RETURNING booth_id`,
      [nextGreen, req.user.id, req.user.name, ids.map(Number)]
    );
    const touchedBooths = [...new Set(r.rows.map(x => x.booth_id))];
    for (const bid of touchedBooths) {
      await pool.query(`UPDATE booths SET green_count = (SELECT COUNT(*)::int FROM voters WHERE booth_id = $1 AND green = TRUE) WHERE id = $1`, [bid]);
    }
    await logAudit({ user: req.user, action: nextGreen ? 'BULK_GREEN_MARK' : 'BULK_GREEN_UNMARK', module: 'voters', summary: `Bulk ${nextGreen ? 'marked' : 'unmarked'} ${r.rowCount} voters`, req });
    res.json({ ok: true, updated: r.rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= US-9.1: VOTER EXCEL UPLOAD / RE-UPLOAD (EPIC MATCHING) ============================= */
router.post('/voters/upload', requireAuth, requirePermission('voters_upload'), upload.single('file'), async (req, res) => {
  try {
    const constituencyId = Number(req.body.constituency_id);
    if (!constituencyId) return res.status(400).json({ error: 'Constituency is required' });
    if (!req.file) return res.status(400).json({ error: 'Voter Excel file is required' });

    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const raw = XLSX.utils.sheet_to_json(ws, { defval: '' });
    if (!raw.length) return res.status(400).json({ error: 'No rows found in file' });

    const norm = k => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
    const keyMap = {};
    Object.keys(raw[0]).forEach(k => { keyMap[norm(k)] = k; });
    const find = (...c) => c.map(x => keyMap[x]).find(x => x !== undefined) || null;

    const kSno = find('sno', 'serialno', 'srno');
    const kBooth = find('boothno', 'boothnumber', 'bno', 'booth');
    const kName = find('votername', 'name', 'voternameen', 'votername1');
    const kFather = find('fathername', 'fatherhusbandname', 'husbandname');
    const kAge = find('age');
    const kGen = find('gender', 'gen', 'sex');
    const kHouse = find('houseno', 'hno', 'house');
    const kEpic = find('epicno', 'voterid', 'epic', 'epicvoteridno');
    const kMob = find('mobileno', 'mobile', 'mobilenumber');

    const boothsRes = await pool.query(`SELECT id, booth_no, village_id FROM booths WHERE constituency_id = $1`, [constituencyId]);
    const boothMap = new Map(boothsRes.rows.map(b => [b.booth_no, b]));

    const batchId = uid('imp');
    await pool.query(
      `INSERT INTO import_batches (id, import_type, file_name, uploaded_by_id, uploaded_by_name, total_rows, saved_rows, failed_rows, status, progress_pct)
       VALUES ($1,'voters',$2,$3,$4,$5,0,0,'processing',10)`,
      [batchId, req.file.originalname, req.user.id, req.user.name, raw.length]
    );

    // Run processing in background for huge files so UI shows progress bar (US-9.1 AC4)
    res.json({ ok: true, batchId, totalRows: raw.length, status: 'processing' });

    setImmediate(async () => {
      const client = await pool.connect();
      try {
        let saved = 0, updated = 0, failed = 0;
        const uploadedEpics = new Set();

        // Check existing EPICs for this constituency so re-uploads preserve green marks (US-9.1 AC3)
        const exEpicsRes = await client.query(`SELECT id, UPPER(epic_no) AS epic FROM voters WHERE constituency_id = $1 AND epic_no <> ''`, [constituencyId]);
        const epicToId = new Map(exEpicsRes.rows.map(r => [r.epic, r.id]));

        for (let i = 0; i < raw.length; i++) {
          const r = raw[i];
          const bNo = kBooth ? parseInt(r[kBooth]) : null;
          const bObj = bNo ? boothMap.get(bNo) : null;
          const name = kName ? String(r[kName] || '').trim() : '';
          if (!bObj || !name) { failed++; continue; }

          const sno = kSno ? parseInt(r[kSno]) || null : null;
          const father = kFather ? String(r[kFather] || '').trim() : '';
          const age = kAge ? parseInt(r[kAge]) || null : null;
          const genRaw = kGen ? String(r[kGen] || '').trim() : '';
          const gender = /^(m|male|पुरुष)$/i.test(genRaw) ? 'Male' : /^(f|female|महिला)$/i.test(genRaw) ? 'Female' : (genRaw || 'Other');
          const house = kHouse ? String(r[kHouse] || '').trim() : '';
          const epic = kEpic ? String(r[kEpic] || '').trim().toUpperCase() : '';
          const mob = kMob ? String(r[kMob] || '').replace(/\D/g, '').slice(-10) : '';

          if (epic && epicToId.has(epic)) {
            uploadedEpics.add(epic);
            await client.query(
              `UPDATE voters SET booth_id=$1, booth_no=$2, sno=$3, name_en=$4, father_en=$5, age=$6, gender=$7, house_no=$8, mobile=COALESCE(NULLIF($9,''), mobile), missing_in_latest_list=FALSE, updated_at=NOW() WHERE id=$10`,
              [bObj.id, bNo, sno, name, father, age, gender, house, mob, epicToId.get(epic)]
            );
            updated++;
          } else {
            if (epic) uploadedEpics.add(epic);
            await client.query(
              `INSERT INTO voters (constituency_id, booth_id, booth_no, sno, name_en, father_en, age, gender, house_no, epic_no, mobile, import_batch_id)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
              [constituencyId, bObj.id, bNo, sno, name, father, age, gender, house, epic, mob, batchId]
            );
            saved++;
          }

          if (i % 500 === 0) {
            const pct = Math.min(95, Math.round((i / raw.length) * 100));
            await client.query(`UPDATE import_batches SET progress_pct=$1, saved_rows=$2, failed_rows=$3 WHERE id=$4`, [pct, saved + updated, failed, batchId]);
          }
        }

        // Flag missing voters on re-upload (not deleted, per US-9.1 AC3)
        if (exEpicsRes.rows.length > 0 && uploadedEpics.size > 0) {
          await client.query(
            `UPDATE voters SET missing_in_latest_list = TRUE
             WHERE constituency_id = $1 AND epic_no <> '' AND NOT (UPPER(epic_no) = ANY($2::text[]))`,
            [constituencyId, Array.from(uploadedEpics)]
          );
        }

        // Recalculate booth totals & green counts
        await client.query(
          `UPDATE booths b
           SET total_voters = COALESCE((SELECT COUNT(*)::int FROM voters v WHERE v.booth_id = b.id), b.total_voters),
               green_count = COALESCE((SELECT COUNT(*)::int FROM voters v WHERE v.booth_id = b.id AND v.green = TRUE), b.green_count)
           WHERE b.constituency_id = $1`,
          [constituencyId]
        );

        await client.query(
          `UPDATE import_batches SET status='completed', progress_pct=100, saved_rows=$1, failed_rows=$2, summary=$3::jsonb WHERE id=$4`,
          [saved + updated, failed, JSON.stringify({ inserted: saved, updated, failed }), batchId]
        );
        await logAudit({ user: req.user, action: 'UPLOAD_VOTER_LIST', module: 'voters', recordId: batchId, summary: `Uploaded voter list: ${saved} new, ${updated} updated, ${failed} failed`, req });
      } catch (bgErr) {
        console.error('Voter upload background error:', bgErr);
        await client.query(`UPDATE import_batches SET status='failed', summary=$1::jsonb WHERE id=$2`, [JSON.stringify({ error: bgErr.message }), batchId]);
      } finally {
        client.release();
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= EPIC 10: TARGET SHEET / COMPARISON SHEET & GREEN MARK SHEET ============================= */
router.get('/target-sheet', requireAuth, requirePermission('target_sheet_view'), async (req, res) => {
  try {
    const { district_id, constituency_id, zone_id, village_id, booth_id, status, sort = 'shortfall' } = req.query;
    const settings = await getTargetSettings();

    const conds = [];
    const params = [];
    if (req.user.role_key !== 'admin') {
      if (req.user.booth_id) { params.push(req.user.booth_id); conds.push(`b.id = $${params.length}`); }
      else if (req.user.zone_id) { params.push(req.user.zone_id); conds.push(`b.zone_id = $${params.length}`); }
      else if (req.user.constituency_id) { params.push(req.user.constituency_id); conds.push(`b.constituency_id = $${params.length}`); }
      else if (req.user.district_id) { params.push(req.user.district_id); conds.push(`c.district_id = $${params.length}`); }
    }
    if (district_id) { params.push(Number(district_id)); conds.push(`c.district_id = $${params.length}`); }
    if (constituency_id) { params.push(Number(constituency_id)); conds.push(`b.constituency_id = $${params.length}`); }
    if (zone_id) { params.push(Number(zone_id)); conds.push(`b.zone_id = $${params.length}`); }
    if (village_id) { params.push(Number(village_id)); conds.push(`b.village_id = $${params.length}`); }
    if (booth_id) { params.push(Number(booth_id)); conds.push(`b.id = $${params.length}`); }

    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const r = await pool.query(
      `SELECT b.id, b.booth_no, b.booth_name, b.total_voters, b.green_count, b.booth_incharge, b.mobile,
              b.constituency_id, b.zone_id, b.village_id,
              v.name AS village_name, z.name AS zone_name, z.prabhari_name AS zone_prabhari,
              c.name AS constituency_name, d.name AS district_name
       FROM booths b
       LEFT JOIN villages v ON v.id = b.village_id
       LEFT JOIN zones z ON z.id = b.zone_id
       JOIN constituencies c ON c.id = b.constituency_id
       JOIN districts d ON d.id = c.district_id
       ${where}`,
      params
    );

    let rows = r.rows.map(b => {
      const { poll70, target38 } = calcTargets(b.total_voters, settings);
      const green = Number(b.green_count) || 0;
      const shortfall = Math.max(0, target38 - green);
      const greenPct = b.total_voters > 0 ? Math.round((green / b.total_voters) * 1000) / 10 : 0;
      const rowStatus = green === 0 ? 'No marking' : (shortfall === 0 ? 'On Target' : 'In progress');
      return { ...b, poll70, target38, green, shortfall, greenPct, status: rowStatus };
    });

    if (status) rows = rows.filter(x => x.status === status);
    if (sort === 'booth') rows.sort((a, b) => a.booth_no - b.booth_no);
    else if (sort === 'green_desc') rows.sort((a, b) => b.green - a.green);
    else rows.sort((a, b) => b.shortfall - a.shortfall || a.booth_no - b.booth_no); // US-10.2 AC1 default: highest shortfall first

    const totals = rows.reduce((a, x) => ({
      total_voters: a.total_voters + (x.total_voters || 0),
      poll70: a.poll70 + x.poll70,
      target38: a.target38 + x.target38,
      green: a.green + x.green,
      shortfall: a.shortfall + x.shortfall
    }), { total_voters: 0, poll70: 0, target38: 0, green: 0, shortfall: 0 });

    res.json({ settings, rows, totals });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= EPIC 11: CAMPAIGN TASKS ============================= */
router.get('/campaign', requireAuth, requirePermission('campaign_view'), async (req, res) => {
  try {
    const { status, zone_id, constituency_id, booth_id } = req.query;
    const conds = [];
    const params = [];

    if (req.user.role_key !== 'admin') {
      if (req.user.booth_id) { params.push(req.user.booth_id); conds.push(`t.booth_id = $${params.length}`); }
      else if (req.user.zone_id) { params.push(req.user.zone_id); conds.push(`t.zone_id = $${params.length}`); }
      else if (req.user.constituency_id) { params.push(req.user.constituency_id); conds.push(`t.constituency_id = $${params.length}`); }
      else if (req.user.district_id) { params.push(req.user.district_id); conds.push(`c.district_id = $${params.length}`); }
    }
    if (constituency_id) { params.push(Number(constituency_id)); conds.push(`t.constituency_id = $${params.length}`); }
    if (zone_id) { params.push(Number(zone_id)); conds.push(`t.zone_id = $${params.length}`); }
    if (booth_id) { params.push(Number(booth_id)); conds.push(`t.booth_id = $${params.length}`); }

    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const r = await pool.query(
      `SELECT t.*, c.name AS constituency_name, z.name AS zone_name, v.name AS village_name,
              b.total_voters, b.green_count
       FROM campaign_tasks t
       LEFT JOIN constituencies c ON c.id = t.constituency_id
       LEFT JOIN zones z ON z.id = t.zone_id
       LEFT JOIN booths b ON b.id = t.booth_id
       LEFT JOIN villages v ON v.id = b.village_id
       ${where}
       ORDER BY CASE WHEN t.status = 'Done' THEN 2 ELSE 1 END, t.due_date ASC NULLS LAST`,
      params
    );

    const today = new Date().toISOString().slice(0, 10);
    let tasks = r.rows.map(t => {
      const dueStr = t.due_date ? new Date(t.due_date).toISOString().slice(0, 10) : '';
      const isOverdue = t.status !== 'Done' && dueStr && dueStr < today;
      return { ...t, due_str: dueStr, isOverdue, displayStatus: isOverdue ? 'Overdue' : t.status };
    });

    if (status === 'Overdue') tasks = tasks.filter(t => t.isOverdue);
    else if (status) tasks = tasks.filter(t => t.status === status);

    res.json({ tasks });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// US-11.1: Create campaign task for 1 booth, multiple booths, or whole zone
router.post('/campaign', requireAuth, requirePermission('campaign_create'), async (req, res) => {
  try {
    const { title, details, constituency_id, zone_id, booth_ids, assign_whole_zone, assignee_name, start_date, due_date } = req.body || {};
    if (!title || !title.trim()) return res.status(400).json({ error: 'Task title is required' });

    const targetConstId = req.user.constituency_id || (constituency_id ? Number(constituency_id) : null);
    let targetBooths = [];

    if (assign_whole_zone && zone_id) {
      const bRes = await pool.query(`SELECT id, booth_no, constituency_id, zone_id, booth_incharge FROM booths WHERE zone_id = $1`, [Number(zone_id)]);
      targetBooths = bRes.rows;
    } else if (Array.isArray(booth_ids) && booth_ids.length) {
      const bRes = await pool.query(`SELECT id, booth_no, constituency_id, zone_id, booth_incharge FROM booths WHERE id = ANY($1::int[])`, [booth_ids.map(Number)]);
      targetBooths = bRes.rows;
    }

    const createdIds = [];
    if (targetBooths.length > 0) {
      for (const b of targetBooths) {
        const id = uid('tsk');
        await pool.query(
          `INSERT INTO campaign_tasks (id, title, details, constituency_id, zone_id, booth_id, booth_no, assignee_name, start_date, due_date, status, created_by_id, created_by_name)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Pending',$11,$12)`,
          [id, title.trim(), (details || '').trim(), b.constituency_id, b.zone_id, b.id, b.booth_no, assignee_name || b.booth_incharge || '', start_date || null, due_date || null, req.user.id, req.user.name]
        );
        createdIds.push(id);
      }
    } else {
      const id = uid('tsk');
      await pool.query(
        `INSERT INTO campaign_tasks (id, title, details, constituency_id, zone_id, assignee_name, start_date, due_date, status, created_by_id, created_by_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Pending',$9,$10)`,
        [id, title.trim(), (details || '').trim(), targetConstId, zone_id ? Number(zone_id) : null, (assignee_name || '').trim(), start_date || null, due_date || null, req.user.id, req.user.name]
      );
      createdIds.push(id);
    }

    await logAudit({ user: req.user, action: 'CREATE_CAMPAIGN_TASK', module: 'campaign', summary: `Created task '${title.trim()}' for ${createdIds.length} target(s)`, req });
    res.json({ ok: true, createdCount: createdIds.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// US-11.2: Booth Admin marks task Done with a note
router.patch('/campaign/:id/complete', requireAuth, requirePermission('campaign_done'), async (req, res) => {
  try {
    const { status = 'Done', completion_note = '' } = req.body || {};
    const ex = await pool.query(`SELECT t.*, c.district_id FROM campaign_tasks t LEFT JOIN constituencies c ON c.id = t.constituency_id WHERE t.id = $1`, [req.params.id]);
    if (!ex.rows.length) return res.status(404).json({ error: 'Task not found' });
    if (!isRecordInUserScope(req.user, ex.rows[0])) return res.status(403).json({ error: 'Not allowed' });

    await pool.query(
      `UPDATE campaign_tasks SET status=$1, completion_note=$2, completed_by_name=$3, completed_at=NOW() WHERE id=$4`,
      [status, completion_note.trim(), req.user.name, req.params.id]
    );
    await logAudit({ user: req.user, action: 'COMPLETE_CAMPAIGN_TASK', module: 'campaign', recordId: req.params.id, summary: `Marked task '${ex.rows[0].title}' as ${status}`, newValue: { status, completion_note }, req });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/campaign/:id', requireAuth, requirePermission('campaign_create'), async (req, res) => {
  try {
    await pool.query(`DELETE FROM campaign_tasks WHERE id = $1`, [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= EPIC 12: ROLE-SCOPED ANALYTICAL DASHBOARD (US-12.1 & US-12.2) ============================= */
router.get('/dashboard', requireAuth, async (req, res) => {
  try {
    const settings = await getTargetSettings();
    const { district_id, constituency_id, zone_id, cell_id } = req.query;

    // Effective area scope (3-level hierarchy: state, district, constituency)
    const isState = req.user.role_key === 'admin' || req.user.role_scope === 'state';
    const effDistId = !isState && req.user.district_id ? req.user.district_id : (district_id ? Number(district_id) : null);
    const effConstId = !isState && req.user.constituency_id ? req.user.constituency_id : (constituency_id ? Number(constituency_id) : null);
    const effZoneId = !isState && req.user.zone_id ? req.user.zone_id : (zone_id ? Number(zone_id) : null);
    const effBoothId = !isState && req.user.booth_id ? req.user.booth_id : null;
    const effCellId = cell_id ? Number(cell_id) : null;

    // Booth filter clause
    const bConds = [];
    const bParams = [];
    if (effBoothId) { bParams.push(effBoothId); bConds.push(`b.id = $${bParams.length}`); }
    else if (effZoneId) { bParams.push(effZoneId); bConds.push(`b.zone_id = $${bParams.length}`); }
    else if (effConstId) { bParams.push(effConstId); bConds.push(`b.constituency_id = $${bParams.length}`); }
    else if (effDistId) { bParams.push(effDistId); bConds.push(`c.district_id = $${bParams.length}`); }
    const bWhere = bConds.length ? `WHERE ${bConds.join(' AND ')}` : '';

    // People filter clause
    const pConds = [`p.is_deleted = FALSE`];
    const pParams = [];
    if (effBoothId) { pParams.push(effBoothId); pConds.push(`p.booth_id = $${pParams.length}`); }
    else if (effZoneId) { pParams.push(effZoneId); pConds.push(`p.zone_id = $${pParams.length}`); }
    else if (effConstId) { pParams.push(effConstId); pConds.push(`p.constituency_id = $${pParams.length}`); }
    else if (effDistId) { pParams.push(effDistId); pConds.push(`p.district_id = $${pParams.length}`); }
    if (effCellId) { pParams.push(effCellId); pConds.push(`p.cell_id = $${pParams.length}`); }
    const pWhere = `WHERE ${pConds.join(' AND ')}`;

    const [boothsRes, peopleStatsRes, byGenderRes, byCategoryRes, byDistrictRes, openTasksRes, noWorkerBoothsRes, noAdminBoothsRes, recentlyAddedRes] = await Promise.all([
      pool.query(
        `SELECT b.id, b.booth_no, b.total_voters, b.green_count, b.zone_id, b.village_id, b.constituency_id,
                v.name AS village_name, z.name AS zone_name, z.prabhari_name, c.name AS constituency_name, d.name AS district_name
         FROM booths b
         LEFT JOIN villages v ON v.id = b.village_id
         LEFT JOIN zones z ON z.id = b.zone_id
         JOIN constituencies c ON c.id = b.constituency_id
         JOIN districts d ON d.id = c.district_id
         ${bWhere}`,
        bParams
      ),
      pool.query(
        `SELECT COUNT(*)::int AS total_people,
                SUM(CASE WHEN person_type='office_bearer' THEN 1 ELSE 0 END)::int AS office_bearers,
                SUM(CASE WHEN person_type='worker' THEN 1 ELSE 0 END)::int AS workers
         FROM people p ${pWhere}`,
        pParams
      ),
      pool.query(`SELECT COALESCE(NULLIF(gender,''),'Unspecified') AS label, COUNT(*)::int AS count FROM people p ${pWhere} GROUP BY 1 ORDER BY count DESC`, pParams),
      pool.query(`SELECT COALESCE(NULLIF(category_name,''),'Unspecified') AS label, COUNT(*)::int AS count FROM people p ${pWhere} GROUP BY 1 ORDER BY count DESC`, pParams),
      pool.query(`SELECT d.name AS label, COUNT(*)::int AS count FROM people p JOIN districts d ON d.id = p.district_id ${pWhere} GROUP BY d.name ORDER BY count DESC LIMIT 12`, pParams),
      pool.query(
        `SELECT t.*, v.name AS village_name, z.name AS zone_name
         FROM campaign_tasks t
         LEFT JOIN booths b ON b.id = t.booth_id
         LEFT JOIN villages v ON v.id = b.village_id
         LEFT JOIN zones z ON z.id = t.zone_id
         LEFT JOIN constituencies c ON c.id = t.constituency_id
         ${bWhere ? bWhere.replace(/b\./g, 't.') : ''}
         ORDER BY CASE WHEN t.status = 'Done' THEN 2 ELSE 1 END, t.due_date ASC NULLS LAST
         LIMIT 20`,
        bParams
      ).catch(() => ({ rows: [] })),
      pool.query(
        `SELECT COUNT(*)::int AS c FROM booths b JOIN constituencies c ON c.id = b.constituency_id ${bWhere} ${bWhere ? 'AND' : 'WHERE'} NOT EXISTS (SELECT 1 FROM people p WHERE p.booth_id = b.id AND p.is_deleted = FALSE)`,
        bParams
      ),
      pool.query(
        `SELECT COUNT(*)::int AS c FROM booths b JOIN constituencies c ON c.id = b.constituency_id ${bWhere} ${bWhere ? 'AND' : 'WHERE'} NOT EXISTS (SELECT 1 FROM users u WHERE u.booth_id = b.id AND u.role_key = 'booth_admin' AND u.status = 'active')`,
        bParams
      ),
      pool.query(
        `SELECT p.id, p.name, p.person_type, p.post_name, p.mobile, p.created_by_name, p.created_at, c.name AS constituency_name
         FROM people p LEFT JOIN constituencies c ON c.id = p.constituency_id
         ${pWhere} ORDER BY p.created_at DESC LIMIT 8`,
        pParams
      )
    ]);

    const booths = boothsRes.rows.map(b => {
      const { poll70, target38 } = calcTargets(b.total_voters, settings);
      const green = Number(b.green_count) || 0;
      const shortfall = Math.max(0, target38 - green);
      return { ...b, poll70, target38, green, shortfall };
    });

    const totalVoters = booths.reduce((s, b) => s + (b.total_voters || 0), 0);
    const totalGreen = booths.reduce((s, b) => s + b.green, 0);
    const totalTarget = booths.reduce((s, b) => s + b.target38, 0);
    const totalShortfall = booths.reduce((s, b) => s + b.shortfall, 0);

    // Zone-wise progress
    const zoneAgg = new Map();
    for (const b of booths) {
      if (!b.zone_name) continue;
      if (!zoneAgg.has(b.zone_name)) {
        zoneAgg.set(b.zone_name, { zone_id: b.zone_id, name: b.zone_name, prabhari: b.prabhari_name || '', booths: 0, total_voters: 0, target: 0, green: 0 });
      }
      const z = zoneAgg.get(b.zone_name);
      z.booths++;
      z.total_voters += b.total_voters || 0;
      z.target += b.target38;
      z.green += b.green;
    }
    const zoneProgress = Array.from(zoneAgg.values())
      .map(z => ({ ...z, greenPct: z.total_voters ? Math.round((z.green / z.total_voters) * 1000) / 10 : 0 }))
      .sort((a, b) => b.total_voters - a.total_voters);

    // Area counts
    const [dCnt, cCnt, zCnt, vCnt] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c FROM districts`),
      pool.query(`SELECT COUNT(*)::int AS c FROM constituencies`),
      pool.query(`SELECT COUNT(*)::int AS c FROM zones`),
      pool.query(`SELECT COUNT(*)::int AS c FROM villages`)
    ]);

    res.json({
      settings,
      counts: {
        districts: dCnt.rows[0].c,
        constituencies: cCnt.rows[0].c,
        zones: zCnt.rows[0].c,
        villages: vCnt.rows[0].c,
        booths: booths.length,
        boothsWithoutWorker: noWorkerBoothsRes.rows[0].c,
        boothsWithoutAdmin: noAdminBoothsRes.rows[0].c,
        totalPeople: peopleStatsRes.rows[0]?.total_people || 0,
        officeBearers: peopleStatsRes.rows[0]?.office_bearers || 0,
        workers: peopleStatsRes.rows[0]?.workers || 0,
        totalVoters,
        totalTarget,
        totalGreen,
        totalShortfall
      },
      zoneProgress,
      shortfallBooths: booths.filter(b => b.shortfall > 0).sort((a, b) => b.shortfall - a.shortfall).slice(0, 20),
      topBooths: booths.slice().sort((a, b) => b.green - a.green).slice(0, 10),
      charts: {
        byGender: byGenderRes.rows,
        byCategory: byCategoryRes.rows,
        byDistrict: byDistrictRes.rows,
        greenByZone: zoneProgress.slice(0, 12).map(z => ({ label: z.name, pct: z.greenPct, green: z.green, target: z.target }))
      },
      tasks: openTasksRes.rows,
      recentlyAdded: recentlyAddedRes.rows
    });
  } catch (err) {
    console.error('Dashboard error:', err);
    res.status(500).json({ error: err.message });
  }
});

/* ============================= EPIC 13: IMMUTABLE AUDIT LOG & EXPORT TRACKING ============================= */
router.get('/audit-logs', requireAuth, requirePermission('audit_view'), async (req, res) => {
  try {
    const { user_q, action, module: mod, date_from, date_to, page = 1, pageSize = 50 } = req.query;
    const conds = [];
    const params = [];

    if (user_q && user_q.trim()) { params.push(`%${user_q.trim()}%`); conds.push(`user_name ILIKE $${params.length}`); }
    if (action) { params.push(action); conds.push(`action = $${params.length}`); }
    if (mod) { params.push(mod); conds.push(`module = $${params.length}`); }
    if (date_from) { params.push(date_from); conds.push(`created_at::date >= $${params.length}::date`); }
    if (date_to) { params.push(date_to); conds.push(`created_at::date <= $${params.length}::date`); }

    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const cnt = await pool.query(`SELECT COUNT(*)::int AS total FROM audit_logs ${where}`, params);
    const pNum = Math.max(1, Number(page) || 1);
    const pSize = Math.min(200, Math.max(10, Number(pageSize) || 50));
    params.push(pSize, (pNum - 1) * pSize);

    const r = await pool.query(
      `SELECT * FROM audit_logs ${where} ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ logs: r.rows, total: cnt.rows[0].total, page: pNum, pages: Math.max(1, Math.ceil(cnt.rows[0].total / pSize)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Log every Excel / PDF export (US-7.3 AC4, US-9.4 AC2, US-13.3 AC3)
router.post('/audit-logs/export', requireAuth, requirePermission('export_data'), async (req, res) => {
  const { format, module: mod, filters, rowCount } = req.body || {};
  await logAudit({
    user: req.user,
    action: `EXPORT_${String(format || 'FILE').toUpperCase()}`,
    module: mod || 'export',
    summary: `Exported ${rowCount || 0} rows from ${mod || 'portal'} as ${format}`,
    newValue: { filters, rowCount },
    req
  });
  res.json({ ok: true });
});

/* ============================= MAPS ============================= */
router.get('/maps', requireAuth, async (req, res) => {
  const r = await pool.query(`SELECT key, title, image_data FROM maps ORDER BY created_at DESC`);
  const maps = { constituency: null, villages: {} };
  r.rows.forEach(m => {
    if (m.key === 'constituency') maps.constituency = m.image_data;
    else if (m.key.startsWith('village:')) maps.villages[m.title] = m.image_data;
  });
  res.json({ maps });
});

router.post('/maps', requireAuth, requirePermission('maps_manage'), async (req, res) => {
  const { type, village, imageData } = req.body || {};
  if (!imageData) return res.status(400).json({ error: 'Image data required' });
  const key = type === 'constituency' ? 'constituency' : `village:${village}`;
  const title = type === 'constituency' ? 'Constituency' : village;
  await pool.query(
    `INSERT INTO maps (key, title, image_data) VALUES ($1,$2,$3) ON CONFLICT (key) DO UPDATE SET image_data = EXCLUDED.image_data`,
    [key, title, imageData]
  );
  res.json({ ok: true });
});

router.delete('/maps', requireAuth, requirePermission('maps_manage'), async (req, res) => {
  await pool.query(`DELETE FROM maps WHERE key = $1`, [req.query.key]);
  res.json({ ok: true });
});

module.exports = router;
