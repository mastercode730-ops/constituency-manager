const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const pdfParse = require('pdf-parse');
const QRCode = require('qrcode');
const { pool, uid, logAudit } = require('../db');
const { requireAuth, requirePermission, applyAreaScope, isRecordInUserScope } = require('../middleware/auth');
const { parsePeopleExcelBuffer } = require('../excel-people-parser');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024 } });

// Strict Admin-only guard for Workers & Office Bearers Excel upload
function requireAdminOnly(req, res, next) {
  if (!req.user || req.user.role_key !== 'admin') {
    return res.status(403).json({ error: 'Only Admin (State HQ) can upload Workers & Office Bearers Excel files.' });
  }
  next();
}

// Temporary in-memory cache for parsed Excel previews (15-min TTL)
const PENDING_EXCEL_IMPORTS = new Map();
function storePendingExcel(previewId, payload) {
  const now = Date.now();
  for (const [k, v] of PENDING_EXCEL_IMPORTS.entries()) {
    if (now - v.createdAt > 15 * 60 * 1000) PENDING_EXCEL_IMPORTS.delete(k);
  }
  PENDING_EXCEL_IMPORTS.set(previewId, { ...payload, createdAt: now });
}

/* ============================= US-5.2: DUPLICATE MOBILE CHECK ============================= */
router.get('/people/check-mobile', requireAuth, async (req, res) => {
  try {
    const mobile = String(req.query.mobile || '').replace(/\D/g, '');
    const excludeId = req.query.exclude_id || '';
    if (mobile.length !== 10) return res.json({ exists: false });

    const r = await pool.query(
      `SELECT p.id, p.name, p.person_type, p.district_id, p.constituency_id, p.zone_id, p.booth_id, p.cell_id,
              b.booth_no, v.name AS village_name, c.name AS constituency_name
       FROM people p
       LEFT JOIN booths b ON b.id = p.booth_id
       LEFT JOIN villages v ON v.id = p.village_id
       LEFT JOIN constituencies c ON c.id = p.constituency_id
       WHERE p.mobile = $1 AND p.is_deleted = FALSE AND p.id <> $2
       LIMIT 1`,
      [mobile, excludeId]
    );
    if (!r.rows.length) return res.json({ exists: false });

    const rec = r.rows[0];
    // US-5.2 AC2: Show name, booth & view link ONLY if inside user's area; else generic message
    if (isRecordInUserScope(req.user, rec)) {
      return res.json({
        exists: true,
        inScope: true,
        person: { id: rec.id, name: rec.name, booth_no: rec.booth_no, village_name: rec.village_name, constituency_name: rec.constituency_name },
        message: `Already entered — ${rec.name}${rec.booth_no ? ', Booth ' + rec.booth_no : ''}${rec.village_name ? ' (' + rec.village_name + ')' : ''}`
      });
    }
    return res.json({
      exists: true,
      inScope: false,
      message: 'This number is already registered'
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= US-5.4, US-5.5, US-7.2: PEOPLE LIST WITH ALL 17 FILTERS ============================= */
router.get('/people', requireAuth, requirePermission('people_view'), async (req, res) => {
  try {
    const {
      district_id, constituency_id, zone_id, village_id, booth_id,
      person_type, post_level, post_ids, cell_ids, gender,
      category_names, caste_names, min_age, max_age, dob_from, dob_to,
      name, father_name, mobile, has_photo, has_login,
      added_by, added_from, added_to, status = 'active',
      sort = 'rank', page = 1, pageSize = 50, all = 'false'
    } = req.query;

    const conds = [];
    const params = [];

    // Strict server-side area scoping (US-4.6)
    applyAreaScope(req.user, { alias: 'p', hasCell: true }, conds, params);

    if (status === 'deleted') conds.push(`p.is_deleted = TRUE`);
    else if (status !== 'all') conds.push(`p.is_deleted = FALSE`);

    if (district_id) { params.push(Number(district_id)); conds.push(`p.district_id = $${params.length}`); }
    if (constituency_id) { params.push(Number(constituency_id)); conds.push(`p.constituency_id = $${params.length}`); }
    if (zone_id) { params.push(Number(zone_id)); conds.push(`p.zone_id = $${params.length}`); }
    if (village_id) { params.push(Number(village_id)); conds.push(`p.village_id = $${params.length}`); }
    if (booth_id) { params.push(Number(booth_id)); conds.push(`p.booth_id = $${params.length}`); }

    if (person_type && person_type !== 'both') {
      params.push(person_type);
      conds.push(`p.person_type = $${params.length}`);
    }
    if (post_level) { params.push(post_level); conds.push(`p.post_level = $${params.length}`); }
    if (post_ids) {
      const arr = String(post_ids).split(',').map(Number).filter(Boolean);
      if (arr.length) { params.push(arr); conds.push(`p.post_id = ANY($${params.length}::int[])`); }
    }
    if (cell_ids) {
      const arr = String(cell_ids).split(',').map(Number).filter(Boolean);
      if (arr.length) { params.push(arr); conds.push(`p.cell_id = ANY($${params.length}::int[])`); }
    }
    if (gender) { params.push(gender); conds.push(`LOWER(p.gender) = LOWER($${params.length})`); }
    if (category_names) {
      const arr = String(category_names).split(',').map(s => s.trim()).filter(Boolean);
      if (arr.length) { params.push(arr); conds.push(`p.category_name = ANY($${params.length}::text[])`); }
    }
    if (caste_names) {
      const arr = String(caste_names).split(',').map(s => s.trim()).filter(Boolean);
      if (arr.length) { params.push(arr); conds.push(`p.caste_name = ANY($${params.length}::text[])`); }
    }
    if (min_age) {
      params.push(Number(min_age));
      conds.push(`p.dob IS NOT NULL AND DATE_PART('year', AGE(CURRENT_DATE, p.dob)) >= $${params.length}`);
    }
    if (max_age) {
      params.push(Number(max_age));
      conds.push(`p.dob IS NOT NULL AND DATE_PART('year', AGE(CURRENT_DATE, p.dob)) <= $${params.length}`);
    }
    if (dob_from) { params.push(dob_from); conds.push(`p.dob >= $${params.length}::date`); }
    if (dob_to) { params.push(dob_to); conds.push(`p.dob <= $${params.length}::date`); }
    if (name && name.trim()) { params.push(`%${name.trim()}%`); conds.push(`(p.name ILIKE $${params.length} OR p.member_code ILIKE $${params.length})`); }
    if (father_name && father_name.trim()) { params.push(`%${father_name.trim()}%`); conds.push(`p.father_name ILIKE $${params.length}`); }
    if (mobile && mobile.trim()) { params.push(`%${mobile.trim()}%`); conds.push(`(p.mobile ILIKE $${params.length} OR p.whatsapp ILIKE $${params.length})`); }
    if (has_photo === 'yes') conds.push(`p.photo IS NOT NULL AND p.photo <> ''`);
    if (has_photo === 'no') conds.push(`(p.photo IS NULL OR p.photo = '')`);
    if (has_login === 'yes') conds.push(`EXISTS (SELECT 1 FROM users u WHERE u.person_id = p.id AND u.status = 'active')`);
    if (has_login === 'no') conds.push(`NOT EXISTS (SELECT 1 FROM users u WHERE u.person_id = p.id AND u.status = 'active')`);
    if (added_by && added_by.trim()) { params.push(`%${added_by.trim()}%`); conds.push(`p.created_by_name ILIKE $${params.length}`); }
    if (added_from) { params.push(added_from); conds.push(`p.created_at::date >= $${params.length}::date`); }
    if (added_to) { params.push(added_to); conds.push(`p.created_at::date <= $${params.length}::date`); }

    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const orderBy = sort === 'recent'
      ? `ORDER BY p.created_at DESC`
      : `ORDER BY COALESCE(p.post_rank, 999) ASC, p.name ASC`;

    const countRes = await pool.query(`SELECT COUNT(*)::int AS total FROM people p ${where}`, params);
    const total = countRes.rows[0].total;

    const baseSelect = `
      SELECT p.*,
             DATE_PART('year', AGE(CURRENT_DATE, p.dob))::int AS age,
             d.name AS district_name, c.name AS constituency_name,
             z.name AS zone_name, v.name AS village_name, b.booth_no, b.booth_name,
             EXISTS (SELECT 1 FROM users u WHERE u.person_id = p.id AND u.status = 'active') AS has_login
      FROM people p
      LEFT JOIN districts d ON d.id = p.district_id
      LEFT JOIN constituencies c ON c.id = p.constituency_id
      LEFT JOIN zones z ON z.id = p.zone_id
      LEFT JOIN villages v ON v.id = p.village_id
      LEFT JOIN booths b ON b.id = p.booth_id
      ${where}
      ${orderBy}
    `;

    if (all === 'true') {
      const r = await pool.query(`${baseSelect} LIMIT 50000`, params);
      return res.json({ people: r.rows, total });
    }

    const pNum = Math.max(1, Number(page) || 1);
    const pSize = Math.min(200, Math.max(10, Number(pageSize) || 50));
    params.push(pSize, (pNum - 1) * pSize);
    const r = await pool.query(`${baseSelect} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);

    res.json({
      people: r.rows,
      total,
      page: pNum,
      pageSize: pSize,
      pages: Math.max(1, Math.ceil(total / pSize))
    });
  } catch (err) {
    console.error('People list error:', err);
    res.status(500).json({ error: err.message });
  }
});

/* ============================= CELL-WISE 3-LEVEL DESIGNATION VIEW =============================
 * Displays ONLY 3 levels of office bearers across all cells:
 *   1. State Level (State President & his office bearers)
 *   2. District Level (District President & his office bearers)
 *   3. Halka / Constituency Level (Halka/Constituency President & his office bearers)
 * Strictly scoped by login hierarchy (State -> all 3, District -> District + Halka, Constituency -> Halka).
 */
router.get('/people/cell-view', requireAuth, requirePermission('people_view'), async (req, res) => {
  try {
    const { cell_id, district_id, constituency_id, q } = req.query;
    const scope = req.user.role_scope || 'constituency';

    // Determine permitted levels based on 3-level login hierarchy
    let allowedLevels = ['State', 'District', 'Halka'];
    if (scope === 'district') allowedLevels = ['District', 'Halka'];
    else if (scope === 'constituency') allowedLevels = ['Halka'];

    const conds = [
      `p.is_deleted = FALSE`,
      `p.person_type = 'office_bearer'`,
      `COALESCE(NULLIF(TRIM(p.post_name), ''), NULLIF(TRIM(p.post_name_hi), '')) IS NOT NULL`,
      `LOWER(TRIM(p.post_level)) IN ('state', 'district', 'halka', 'assembly', 'vidhan sabha')`
    ];
    const params = [];

    // Strict server-side role scoping
    if (scope === 'district' && req.user.district_id) {
      params.push(req.user.district_id);
      conds.push(`p.district_id = $${params.length}`);
      conds.push(`LOWER(TRIM(p.post_level)) IN ('district', 'halka', 'assembly', 'vidhan sabha')`);
    } else if (scope === 'constituency' && req.user.constituency_id) {
      params.push(req.user.constituency_id);
      conds.push(`p.constituency_id = $${params.length}`);
      conds.push(`LOWER(TRIM(p.post_level)) IN ('halka', 'assembly', 'vidhan sabha')`);
    }

    // Optional top-bar area filters (within permitted scope)
    if (district_id && scope === 'state') {
      params.push(Number(district_id));
      conds.push(`(LOWER(TRIM(p.post_level)) = 'state' OR p.district_id = $${params.length})`);
    }
    if (constituency_id && scope !== 'constituency') {
      params.push(Number(constituency_id));
      conds.push(`(LOWER(TRIM(p.post_level)) IN ('state', 'district') OR p.constituency_id = $${params.length})`);
    }
    if (cell_id) {
      params.push(Number(cell_id));
      conds.push(`p.cell_id = $${params.length}`);
    }
    if (q && q.trim()) {
      params.push(`%${q.trim()}%`);
      conds.push(`(p.name ILIKE $${params.length} OR p.mobile ILIKE $${params.length} OR p.post_name ILIKE $${params.length} OR p.post_name_hi ILIKE $${params.length})`);
    }

    const r = await pool.query(
      `SELECT p.id, p.member_code, p.name, p.father_name, p.mobile, p.whatsapp, p.gender, p.photo,
              p.post_level, p.post_name, p.post_name_hi, p.post_rank,
              p.cell_id, p.cell_name, p.caste_name, p.category_name, p.address,
              p.district_id, p.constituency_id, p.party_zone, p.urban_rural,
              d.name AS district_name, c.name AS constituency_name, c.ac_no
       FROM people p
       LEFT JOIN districts d ON d.id = p.district_id
       LEFT JOIN constituencies c ON c.id = p.constituency_id
       WHERE ${conds.join(' AND ')}
       ORDER BY COALESCE(p.post_rank, 999) ASC, p.name ASC
       LIMIT 10000`,
      params
    );

    const isPresident = (rec) => {
      const en = String(rec.post_name || '').trim();
      const hi = String(rec.post_name_hi || '').trim();
      if (/\bpresident\b/i.test(en) && !/\bvice\b/i.test(en) && !/\bdeputy\b/i.test(en)) return true;
      if (/^(प्रदेश\s+|जिला\s+|हल्का\s+)?(अध्यक्ष|प्रधान)$/.test(hi)) return true;
      return false;
    };

    const bucket = () => ({ presidents: [], officeBearers: [], total: 0 });
    const levels = {
      State: bucket(),
      District: bucket(),
      Halka: bucket()
    };

    for (const row of r.rows) {
      const lvlRaw = String(row.post_level || '').trim().toLowerCase();
      let key = null;
      if (lvlRaw === 'state') key = 'State';
      else if (lvlRaw === 'district') key = 'District';
      else if (lvlRaw === 'halka' || lvlRaw === 'assembly' || lvlRaw === 'vidhan sabha') key = 'Halka';
      if (!key || !allowedLevels.includes(key)) continue;

      const item = { ...row, canonical_level: key, is_president: isPresident(row) };
      if (item.is_president) levels[key].presidents.push(item);
      else levels[key].officeBearers.push(item);
      levels[key].total++;
    }

    res.json({
      cell_id: cell_id ? Number(cell_id) : null,
      scope,
      allowedLevels,
      total: levels.State.total + levels.District.total + levels.Halka.total,
      levels
    });
  } catch (err) {
    console.error('Cell view error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Single person record (with strict area check US-4.6 AC2)
router.get('/people/:id', requireAuth, requirePermission('people_view'), async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT p.*, DATE_PART('year', AGE(CURRENT_DATE, p.dob))::int AS age,
              d.name AS district_name, c.name AS constituency_name,
              z.name AS zone_name, v.name AS village_name, b.booth_no, b.booth_name
       FROM people p
       LEFT JOIN districts d ON d.id = p.district_id
       LEFT JOIN constituencies c ON c.id = p.constituency_id
       LEFT JOIN zones z ON z.id = p.zone_id
       LEFT JOIN villages v ON v.id = p.village_id
       LEFT JOIN booths b ON b.id = p.booth_id
       WHERE p.id = $1`,
      [req.params.id]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Record not found' });
    if (!isRecordInUserScope(req.user, r.rows[0])) {
      return res.status(403).json({ error: 'Not allowed — this record belongs to another area.' });
    }
    res.json({ person: r.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= US-5.1: ADD A PERSON (COMMON FORM) ============================= */
router.post('/people', requireAuth, requirePermission('people_add'), async (req, res) => {
  try {
    const b = req.body || {};
    const districtId = req.user.role_scope === 'district' || req.user.role_scope === 'constituency'
      ? req.user.district_id : Number(b.district_id || 0);
    const constituencyId = req.user.role_scope === 'constituency'
      ? req.user.constituency_id : Number(b.constituency_id || 0);

    if (!districtId || !constituencyId) return res.status(400).json({ error: 'District and Constituency are required' });
    if (!b.name || !b.name.trim()) return res.status(400).json({ error: 'Name is required' });
    if (!b.father_name || !b.father_name.trim()) return res.status(400).json({ error: "Father's name is required" });
    if (!b.consent_given) return res.status(400).json({ error: 'DPDP privacy consent checkbox must be ticked' });

    const mobile = String(b.mobile || '').replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(mobile)) return res.status(400).json({ error: 'Mobile must be 10 digits starting with 6–9' });
    const whatsapp = b.whatsapp ? String(b.whatsapp).replace(/\D/g, '') : '';
    if (whatsapp && !/^[6-9]\d{9}$/.test(whatsapp)) return res.status(400).json({ error: 'WhatsApp number must be 10 digits starting with 6–9' });

    if (b.dob && new Date(b.dob) > new Date()) {
      return res.status(400).json({ error: 'Date of birth cannot be in the future' });
    }
    if (b.photo && b.photo.length > 3 * 1024 * 1024) {
      return res.status(400).json({ error: 'Photo must be under 2 MB' });
    }

    // Duplicate mobile check (US-5.2)
    const dup = await pool.query(`SELECT id, name, district_id, constituency_id, zone_id, booth_id, cell_id FROM people WHERE mobile = $1 AND is_deleted = FALSE`, [mobile]);
    if (dup.rows.length) {
      const msg = isRecordInUserScope(req.user, dup.rows[0])
        ? `Already entered — ${dup.rows[0].name}`
        : 'This number is already registered';
      return res.status(409).json({ error: msg, duplicate: true, existingId: isRecordInUserScope(req.user, dup.rows[0]) ? dup.rows[0].id : null });
    }

    // Resolve Post -> determines Office Bearer vs Worker (US-5.1 AC2)
    let postId = b.post_id ? Number(b.post_id) : null;
    let postLevel = b.post_level || '';
    let postName = '';
    let postRank = 999;
    if (postId) {
      const pRes = await pool.query(`SELECT id, level, name, rank FROM master_posts WHERE id = $1`, [postId]);
      if (pRes.rows.length) {
        postLevel = pRes.rows[0].level;
        postName = pRes.rows[0].name;
        postRank = pRes.rows[0].rank;
      }
    }
    const personType = postId ? 'office_bearer' : 'worker';

    // Resolve Cell, Category, Caste
    let cellId = b.cell_id ? Number(b.cell_id) : (req.user.role_scope === 'cell' ? req.user.cell_id : null);
    let cellName = '';
    if (cellId) {
      const cl = await pool.query(`SELECT name FROM master_cells WHERE id = $1`, [cellId]);
      cellName = cl.rows[0]?.name || '';
    }
    let categoryId = b.category_id ? Number(b.category_id) : null;
    let categoryName = b.category_name || '';
    if (categoryId) {
      const ct = await pool.query(`SELECT name FROM master_categories WHERE id = $1`, [categoryId]);
      categoryName = ct.rows[0]?.name || categoryName;
    }
    let casteId = b.caste_id ? Number(b.caste_id) : null;
    let casteName = b.caste_name || '';
    if (casteId) {
      const cs = await pool.query(`SELECT name FROM master_castes WHERE id = $1`, [casteId]);
      casteName = cs.rows[0]?.name || casteName;
    }

    const stRes = await pool.query(`SELECT id FROM states ORDER BY id ASC LIMIT 1`);
    const stateId = stRes.rows[0]?.id || 1;
    const id = uid('per');
    const memberCode = `INLD-${Date.now().toString(36).toUpperCase().slice(-6)}-${Math.floor(100 + Math.random() * 899)}`;

    const ins = await pool.query(
      `INSERT INTO people (
        id, member_code, person_type, state_id, district_id, constituency_id, zone_id, village_id, booth_id,
        name, father_name, dob, mobile, whatsapp, gender,
        post_level, post_id, post_name, post_rank,
        cell_id, cell_name, category_id, category_name, caste_id, caste_name,
        email, address, city, pincode, photo, remarks,
        consent_given, consent_date, consent_status, created_by_id, created_by_name
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,
        $10,$11,$12,$13,$14,$15,
        $16,$17,$18,$19,
        $20,$21,$22,$23,$24,$25,
        $26,$27,$28,$29,$30,$31,
        TRUE,NOW(),'collected',$32,$33
      ) RETURNING *`,
      [
        id, memberCode, personType, stateId, districtId, constituencyId,
        b.zone_id ? Number(b.zone_id) : null,
        b.village_id ? Number(b.village_id) : null,
        b.booth_id ? Number(b.booth_id) : null,
        b.name.trim(), b.father_name.trim(), b.dob || null, mobile, whatsapp, b.gender || 'Male',
        postLevel, postId, postName, postRank,
        cellId, cellName, categoryId, categoryName, casteId, casteName,
        (b.email || '').trim(), (b.address || '').trim(), (b.city || '').trim(), (b.pincode || '').trim(),
        b.photo || null, (b.remarks || '').trim(),
        req.user.id, req.user.name
      ]
    );

    await logAudit({
      user: req.user,
      action: 'CREATE_PERSON',
      module: personType,
      recordId: id,
      summary: `Added ${personType.replace('_', ' ')} ${b.name.trim()} (${mobile})`,
      newValue: { name: b.name.trim(), mobile, person_type: personType, post_name: postName },
      req
    });

    res.json({ person: ins.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'This mobile number is already registered' });
    res.status(500).json({ error: err.message });
  }
});

/* ============================= US-5.6: EDIT, MOVE BOOTH & SOFT DELETE ============================= */
router.put('/people/:id', requireAuth, requirePermission('people_edit'), async (req, res) => {
  try {
    const { id } = req.params;
    const exRes = await pool.query(`SELECT * FROM people WHERE id = $1`, [id]);
    if (!exRes.rows.length) return res.status(404).json({ error: 'Record not found' });
    const old = exRes.rows[0];
    if (!isRecordInUserScope(req.user, old)) return res.status(403).json({ error: 'Not allowed' });

    const b = req.body || {};
    const mobile = b.mobile !== undefined ? String(b.mobile).replace(/\D/g, '') : old.mobile;
    if (mobile && !/^[6-9]\d{9}$/.test(mobile)) return res.status(400).json({ error: 'Mobile must be 10 digits starting with 6–9' });

    let postId = b.post_id !== undefined ? (b.post_id ? Number(b.post_id) : null) : old.post_id;
    let postLevel = old.post_level;
    let postName = old.post_name;
    let postRank = old.post_rank;
    if (b.post_id !== undefined) {
      if (postId) {
        const pr = await pool.query(`SELECT level, name, rank FROM master_posts WHERE id = $1`, [postId]);
        if (pr.rows.length) { postLevel = pr.rows[0].level; postName = pr.rows[0].name; postRank = pr.rows[0].rank; }
      } else {
        postLevel = ''; postName = ''; postRank = 999;
      }
    }
    const personType = postId ? 'office_bearer' : 'worker';

    let cellId = b.cell_id !== undefined ? (b.cell_id ? Number(b.cell_id) : null) : old.cell_id;
    let cellName = old.cell_name;
    if (b.cell_id !== undefined) {
      cellName = cellId ? ((await pool.query(`SELECT name FROM master_cells WHERE id = $1`, [cellId])).rows[0]?.name || '') : '';
    }
    let categoryId = b.category_id !== undefined ? (b.category_id ? Number(b.category_id) : null) : old.category_id;
    let categoryName = b.category_name !== undefined ? b.category_name : old.category_name;
    if (b.category_id !== undefined && categoryId) {
      categoryName = (await pool.query(`SELECT name FROM master_categories WHERE id = $1`, [categoryId])).rows[0]?.name || '';
    }
    let casteId = b.caste_id !== undefined ? (b.caste_id ? Number(b.caste_id) : null) : old.caste_id;
    let casteName = b.caste_name !== undefined ? b.caste_name : old.caste_name;
    if (b.caste_id !== undefined && casteId) {
      casteName = (await pool.query(`SELECT name FROM master_castes WHERE id = $1`, [casteId])).rows[0]?.name || '';
    }

    const r = await pool.query(
      `UPDATE people SET
        person_type=$1, district_id=$2, constituency_id=$3, zone_id=$4, village_id=$5, booth_id=$6,
        name=$7, father_name=$8, dob=$9, mobile=$10, whatsapp=$11, gender=$12,
        post_level=$13, post_id=$14, post_name=$15, post_rank=$16,
        cell_id=$17, cell_name=$18, category_id=$19, category_name=$20, caste_id=$21, caste_name=$22,
        email=$23, address=$24, city=$25, pincode=$26, photo=$27, remarks=$28,
        edited_since_import=TRUE, updated_at=NOW()
       WHERE id=$29 RETURNING *`,
      [
        personType,
        b.district_id ? Number(b.district_id) : old.district_id,
        b.constituency_id ? Number(b.constituency_id) : old.constituency_id,
        b.zone_id !== undefined ? (b.zone_id ? Number(b.zone_id) : null) : old.zone_id,
        b.village_id !== undefined ? (b.village_id ? Number(b.village_id) : null) : old.village_id,
        b.booth_id !== undefined ? (b.booth_id ? Number(b.booth_id) : null) : old.booth_id,
        b.name !== undefined ? b.name.trim() : old.name,
        b.father_name !== undefined ? b.father_name.trim() : old.father_name,
        b.dob !== undefined ? (b.dob || null) : old.dob,
        mobile || null,
        b.whatsapp !== undefined ? String(b.whatsapp).replace(/\D/g, '') : old.whatsapp,
        b.gender !== undefined ? b.gender : old.gender,
        postLevel, postId, postName, postRank,
        cellId, cellName, categoryId, categoryName, casteId, casteName,
        b.email !== undefined ? b.email.trim() : old.email,
        b.address !== undefined ? b.address.trim() : old.address,
        b.city !== undefined ? b.city.trim() : old.city,
        b.pincode !== undefined ? b.pincode.trim() : old.pincode,
        b.photo !== undefined ? b.photo : old.photo,
        b.remarks !== undefined ? b.remarks.trim() : old.remarks,
        id
      ]
    );

    await logAudit({
      user: req.user,
      action: 'UPDATE_PERSON',
      module: personType,
      recordId: id,
      summary: `Edited ${r.rows[0].name}`,
      oldValue: { name: old.name, father_name: old.father_name, mobile: old.mobile, post_name: old.post_name, booth_id: old.booth_id },
      newValue: { name: r.rows[0].name, father_name: r.rows[0].father_name, mobile: r.rows[0].mobile, post_name: r.rows[0].post_name, booth_id: r.rows[0].booth_id },
      req
    });

    res.json({ person: r.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'This mobile number is already registered' });
    res.status(500).json({ error: err.message });
  }
});

// One-click Move to Booth (US-5.6 AC3)
router.post('/people/:id/move-booth', requireAuth, requirePermission('people_move'), async (req, res) => {
  try {
    const { id } = req.params;
    const { new_booth_id, note } = req.body || {};
    if (!new_booth_id) return res.status(400).json({ error: 'Target booth is required' });

    const exRes = await pool.query(`SELECT p.*, b.booth_no AS old_booth_no FROM people p LEFT JOIN booths b ON b.id = p.booth_id WHERE p.id = $1`, [id]);
    if (!exRes.rows.length) return res.status(404).json({ error: 'Person not found' });
    const old = exRes.rows[0];
    if (!isRecordInUserScope(req.user, old)) return res.status(403).json({ error: 'Not allowed' });

    const bRes = await pool.query(`SELECT * FROM booths WHERE id = $1`, [Number(new_booth_id)]);
    if (!bRes.rows.length) return res.status(404).json({ error: 'Target booth not found' });
    const nb = bRes.rows[0];

    const history = Array.isArray(old.booth_history) ? old.booth_history.slice() : [];
    history.push({
      from_booth_id: old.booth_id,
      from_booth_no: old.old_booth_no,
      to_booth_id: nb.id,
      to_booth_no: nb.booth_no,
      moved_by: req.user.name,
      moved_at: new Date().toISOString(),
      note: note || ''
    });

    await pool.query(
      `UPDATE people SET booth_id=$1, village_id=$2, zone_id=$3, constituency_id=$4, booth_history=$5::jsonb, edited_since_import=TRUE, updated_at=NOW() WHERE id=$6`,
      [nb.id, nb.village_id, nb.zone_id, nb.constituency_id, JSON.stringify(history), id]
    );
    await logAudit({
      user: req.user,
      action: 'MOVE_PERSON_BOOTH',
      module: old.person_type,
      recordId: id,
      summary: `Moved ${old.name} from Booth ${old.old_booth_no || 'None'} to Booth ${nb.booth_no}`,
      oldValue: { booth_no: old.old_booth_no },
      newValue: { booth_no: nb.booth_no },
      req
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Soft delete with mandatory reason (US-5.6 AC2)
router.delete('/people/:id', requireAuth, requirePermission('people_delete'), async (req, res) => {
  try {
    const { id } = req.params;
    const reason = String(req.body?.reason || req.query.reason || '').trim();
    if (!reason) return res.status(400).json({ error: 'A reason is required to delete a record (soft delete rule US-5.6).' });

    const exRes = await pool.query(`SELECT * FROM people WHERE id = $1`, [id]);
    if (!exRes.rows.length) return res.status(404).json({ error: 'Record not found' });
    if (!isRecordInUserScope(req.user, exRes.rows[0])) return res.status(403).json({ error: 'Not allowed' });

    await pool.query(
      `UPDATE people SET is_deleted = TRUE, delete_reason = $1, deleted_by = $2, deleted_at = NOW(), updated_at = NOW() WHERE id = $3`,
      [reason, req.user.name, id]
    );
    await logAudit({
      user: req.user,
      action: 'SOFT_DELETE_PERSON',
      module: exRes.rows[0].person_type,
      recordId: id,
      summary: `Soft-deleted ${exRes.rows[0].name} — Reason: ${reason}`,
      oldValue: { is_deleted: false },
      newValue: { is_deleted: true, reason },
      req
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= EPIC 6: PDF & EXCEL IMPORTS + HISTORY + UNDO ============================= */
// US-6.1: Parse Office Bearer PDF directly for interactive review
router.post('/people/import-pdf-parse', requireAuth, requirePermission('import_manage'), upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'PDF file is required' });
    const parsed = await pdfParse(req.file.buffer);
    const lines = (parsed.text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);

    const [distsRes, constsRes, postsRes, existingMobRes] = await Promise.all([
      pool.query(`SELECT id, name FROM districts`),
      pool.query(`SELECT id, district_id, name FROM constituencies`),
      pool.query(`SELECT id, level, name, rank FROM master_posts`),
      pool.query(`SELECT mobile FROM people WHERE mobile IS NOT NULL AND mobile <> '' AND is_deleted = FALSE`)
    ]);
    const existingMobiles = new Set(existingMobRes.rows.map(r => r.mobile));

    const extracted = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // Extract lines containing 10-digit mobile numbers or structured delimiters
      const mobMatch = line.match(/(?:\+?91[\s-]?)?([6-9]\d{9})/);
      const parts = line.split(/\t|\s{2,}|\|/).map(s => s.trim()).filter(Boolean);
      if (!mobMatch && parts.length < 3) continue;
      if (/^(sr\.?\s*no|s\.?\s*no|name|mobile|district|designation)/i.test(line)) continue;

      const mobile = mobMatch ? mobMatch[1] : '';
      const cleanParts = parts.filter(p => !/^\d{1,4}\.?$/.test(p) && (!mobile || !p.includes(mobile)));

      let matchedDist = distsRes.rows.find(d => line.toLowerCase().includes(d.name.toLowerCase()));
      let matchedConst = constsRes.rows.find(c => line.toLowerCase().includes(c.name.toLowerCase()));
      let matchedPost = postsRes.rows.find(p => line.toLowerCase().includes(p.name.toLowerCase()));

      const name = cleanParts[0] || '';
      const fatherName = cleanParts[1] || '';
      if (!name) continue;

      const flags = [];
      if (!matchedDist && !matchedConst) flags.push('Area not matched — pick District/Constituency');
      if (mobile && existingMobiles.has(mobile)) flags.push('Duplicate mobile already in portal');
      if (!mobile) flags.push('Mobile missing');

      extracted.push({
        rowNum: extracted.length + 1,
        rawLine: line,
        name,
        father_name: fatherName,
        mobile,
        post_id: matchedPost?.id || null,
        post_name: matchedPost?.name || '',
        district_id: matchedDist?.id || matchedConst?.district_id || null,
        district_name: matchedDist?.name || '',
        constituency_id: matchedConst?.id || null,
        constituency_name: matchedConst?.name || '',
        doubtful: flags.length > 0,
        flags
      });
    }

    res.json({
      fileName: req.file.originalname,
      pages: parsed.numpages || 1,
      totalRead: extracted.length,
      flaggedCount: extracted.filter(x => x.doubtful).length,
      rows: extracted
    });
  } catch (err) {
    res.status(500).json({ error: 'Could not read PDF: ' + err.message });
  }
});

// US-6.2: Admin-only Excel Preview for Workers & Office Bearers (supports INLD Haryana MAIN DATA & English templates)
router.post('/people/import-excel-preview', requireAuth, requireAdminOnly, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Excel file is required' });
    const requestedSheet = String(req.body?.sheetName || req.query?.sheetName || '').trim();

    const [dists, consts, zones, vils, booths, posts, cells, cats, castes, existingMobs] = await Promise.all([
      pool.query(`SELECT id, name FROM districts`),
      pool.query(`SELECT id, district_id, ac_no, name FROM constituencies`),
      pool.query(`SELECT id, constituency_id, name FROM zones`),
      pool.query(`SELECT id, constituency_id, zone_id, name FROM villages`),
      pool.query(`SELECT id, constituency_id, village_id, zone_id, booth_no FROM booths`),
      pool.query(`SELECT id, level, name, rank FROM master_posts`),
      pool.query(`SELECT id, name FROM master_cells`),
      pool.query(`SELECT id, name FROM master_categories`),
      pool.query(`SELECT id, category_id, name FROM master_castes`),
      pool.query(`SELECT id, mobile FROM people WHERE mobile IS NOT NULL AND mobile <> '' AND is_deleted = FALSE`)
    ]);

    const existingMobileMap = new Map();
    for (const row of existingMobs.rows) {
      existingMobileMap.set(row.mobile, row.id);
    }

    const parsed = parsePeopleExcelBuffer(req.file.buffer, {
      districts: dists.rows,
      constituencies: consts.rows,
      zones: zones.rows,
      villages: vils.rows,
      booths: booths.rows,
      posts: posts.rows,
      cells: cells.rows,
      categories: cats.rows,
      castes: castes.rows,
      existingMobileMap
    }, { sheetName: requestedSheet });

    const previewId = uid('xls');
    storePendingExcel(previewId, {
      userId: req.user.id,
      fileName: req.file.originalname,
      buffer: req.file.buffer,
      selectedSheet: parsed.selectedSheet,
      readyRows: parsed.readyRows,
      duplicateDbRows: parsed.duplicateDbRows,
      duplicateFileRows: parsed.duplicateFileRows,
      errorRows: parsed.errorRows,
      newCellsToCreate: parsed.newCellsToCreate
    });

    res.json({
      previewId,
      fileName: req.file.originalname,
      sheets: parsed.sheets,
      selectedSheet: parsed.selectedSheet,
      total: parsed.totalRows,
      goodCount: parsed.readyCount,
      officeBearersCount: parsed.officeBearersCount,
      workersCount: parsed.workersCount,
      duplicateDbCount: parsed.duplicateDbCount,
      duplicateFileCount: parsed.duplicateFileCount,
      missingMobileCount: parsed.missingMobileCount,
      invalidMobileCount: parsed.invalidMobileCount,
      errorCount: parsed.errorCount,
      newCellsToCreate: parsed.newCellsToCreate,
      districtBreakdown: parsed.districtBreakdown,
      cellBreakdown: parsed.cellBreakdown,
      sampleRows: parsed.readyRows.slice(0, 30),
      duplicateSamples: [...parsed.duplicateDbRows.slice(0, 25), ...parsed.duplicateFileRows.slice(0, 25)],
      errorRows: parsed.errorRows.slice(0, 50)
    });
  } catch (err) {
    console.error('Excel preview error:', err);
    res.status(400).json({ error: err.message });
  }
});

// Re-parse an already-uploaded workbook with a different sheet tab
router.post('/people/import-excel-sheet', requireAuth, requireAdminOnly, async (req, res) => {
  try {
    const { previewId, sheetName } = req.body || {};
    const pending = PENDING_EXCEL_IMPORTS.get(previewId);
    if (!pending || pending.userId !== req.user.id) {
      return res.status(404).json({ error: 'Preview session expired. Please upload the Excel file again.' });
    }

    const [dists, consts, zones, vils, booths, posts, cells, cats, castes, existingMobs] = await Promise.all([
      pool.query(`SELECT id, name FROM districts`),
      pool.query(`SELECT id, district_id, ac_no, name FROM constituencies`),
      pool.query(`SELECT id, constituency_id, name FROM zones`),
      pool.query(`SELECT id, constituency_id, zone_id, name FROM villages`),
      pool.query(`SELECT id, constituency_id, village_id, zone_id, booth_no FROM booths`),
      pool.query(`SELECT id, level, name, rank FROM master_posts`),
      pool.query(`SELECT id, name FROM master_cells`),
      pool.query(`SELECT id, name FROM master_categories`),
      pool.query(`SELECT id, category_id, name FROM master_castes`),
      pool.query(`SELECT id, mobile FROM people WHERE mobile IS NOT NULL AND mobile <> '' AND is_deleted = FALSE`)
    ]);
    const existingMobileMap = new Map(existingMobs.rows.map(r => [r.mobile, r.id]));

    const parsed = parsePeopleExcelBuffer(pending.buffer, {
      districts: dists.rows,
      constituencies: consts.rows,
      zones: zones.rows,
      villages: vils.rows,
      booths: booths.rows,
      posts: posts.rows,
      cells: cells.rows,
      categories: cats.rows,
      castes: castes.rows,
      existingMobileMap
    }, { sheetName });

    storePendingExcel(previewId, {
      ...pending,
      selectedSheet: parsed.selectedSheet,
      readyRows: parsed.readyRows,
      duplicateDbRows: parsed.duplicateDbRows,
      duplicateFileRows: parsed.duplicateFileRows,
      errorRows: parsed.errorRows,
      newCellsToCreate: parsed.newCellsToCreate
    });

    res.json({
      previewId,
      fileName: pending.fileName,
      sheets: parsed.sheets,
      selectedSheet: parsed.selectedSheet,
      total: parsed.totalRows,
      goodCount: parsed.readyCount,
      officeBearersCount: parsed.officeBearersCount,
      workersCount: parsed.workersCount,
      duplicateDbCount: parsed.duplicateDbCount,
      duplicateFileCount: parsed.duplicateFileCount,
      missingMobileCount: parsed.missingMobileCount,
      invalidMobileCount: parsed.invalidMobileCount,
      errorCount: parsed.errorCount,
      newCellsToCreate: parsed.newCellsToCreate,
      districtBreakdown: parsed.districtBreakdown,
      cellBreakdown: parsed.cellBreakdown,
      sampleRows: parsed.readyRows.slice(0, 30),
      duplicateSamples: [...parsed.duplicateDbRows.slice(0, 25), ...parsed.duplicateFileRows.slice(0, 25)],
      errorRows: parsed.errorRows.slice(0, 50)
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Commit cached Admin Excel preview into PostgreSQL in fast batches
router.post('/people/import-excel-commit', requireAuth, requireAdminOnly, async (req, res) => {
  const { previewId, duplicateMode = 'skip' } = req.body || {};
  const pending = PENDING_EXCEL_IMPORTS.get(previewId);
  if (!pending || pending.userId !== req.user.id) {
    return res.status(404).json({ error: 'Preview session expired. Please upload the Excel file again.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const stRes = await client.query(`SELECT id FROM states ORDER BY id ASC LIMIT 1`);
    const stateId = stRes.rows[0]?.id || 1;
    const batchId = uid('imp');

    // Auto-create any new Party Cells found in the Excel (e.g. General Cell, Social Media Cell, Purvanchal Cell)
    const createdCells = [];
    for (const cName of (pending.newCellsToCreate || [])) {
      const ins = await client.query(
        `INSERT INTO master_cells (name) VALUES ($1) ON CONFLICT (name) DO NOTHING RETURNING id, name`,
        [cName]
      );
      if (ins.rows.length) createdCells.push(ins.rows[0].name);
    }
    const allCellsRes = await client.query(`SELECT id, name FROM master_cells`);
    const cellIdByName = new Map(allCellsRes.rows.map(c => [c.name.toLowerCase(), c.id]));

    const totalInput = pending.readyRows.length + pending.duplicateDbRows.length + pending.duplicateFileRows.length + pending.errorRows.length;
    await client.query(
      `INSERT INTO import_batches (id, import_type, file_name, uploaded_by_id, uploaded_by_name, total_rows, saved_rows, failed_rows, status, summary)
       VALUES ($1,'people_excel',$2,$3,$4,$5,0,0,'processing',$6)`,
      [
        batchId,
        `${pending.fileName} (${pending.selectedSheet})`,
        req.user.id,
        req.user.name,
        totalInput,
        JSON.stringify({ sheet: pending.selectedSheet, duplicateMode })
      ]
    );

    const codePrefix = `INLD-XLS-${Date.now().toString(36).toUpperCase().slice(-4)}`;
    let inserted = 0;
    let updated = 0;
    let failed = pending.errorRows.length + pending.duplicateFileRows.length;

    // Fast multi-row batched INSERT (200 rows per query)
    const BATCH_SIZE = 200;
    const rows = pending.readyRows;
    for (let start = 0; start < rows.length; start += BATCH_SIZE) {
      const chunk = rows.slice(start, start + BATCH_SIZE);
      const values = [];
      const placeholders = [];

      chunk.forEach((r, idx) => {
        const seq = start + idx + 1;
        const resolvedCellId = r.cell_id || (r.cell_name ? (cellIdByName.get(r.cell_name.toLowerCase()) || null) : null);
        const base = values.length;
        const cols = [
          uid('per'),
          `${codePrefix}-${seq}`,
          r.person_type,
          stateId,
          r.district_id || null,
          r.constituency_id || null,
          r.zone_id || null,
          r.village_id || null,
          r.booth_id || null,
          r.name,
          r.father_name || '',
          r.dob || null,
          r.mobile || null,
          r.whatsapp || '',
          r.gender || 'Male',
          r.post_level || '',
          r.post_id || null,
          r.post_name || '',
          r.post_name_hi || '',
          r.post_rank || 999,
          resolvedCellId,
          r.cell_name || '',
          r.category_id || null,
          r.category_name || '',
          r.caste_id || null,
          r.caste_name || '',
          r.email || '',
          r.address || '',
          r.city || '',
          r.pincode || '',
          r.party_zone || '',
          r.urban_rural || '',
          r.occupation || '',
          r.remarks || '',
          batchId,
          req.user.id,
          req.user.name
        ];
        values.push(...cols);
        const ph = cols.map((_, j) => `$${base + j + 1}`).join(',');
        placeholders.push(`(${ph})`);
      });

      const insRes = await client.query(
        `INSERT INTO people (
          id, member_code, person_type, state_id, district_id, constituency_id, zone_id, village_id, booth_id,
          name, father_name, dob, mobile, whatsapp, gender,
          post_level, post_id, post_name, post_name_hi, post_rank,
          cell_id, cell_name, category_id, category_name, caste_id, caste_name,
          email, address, city, pincode, party_zone, urban_rural, occupation, remarks,
          import_batch_id, created_by_id, created_by_name
        ) VALUES ${placeholders.join(',')}
        ON CONFLICT DO NOTHING`,
        values
      );
      inserted += insRes.rowCount;
      failed += (chunk.length - insRes.rowCount);
    }

    // Optional: update existing DB records when Admin selects duplicateMode = 'update'
    if (duplicateMode === 'update' && pending.duplicateDbRows.length) {
      for (const r of pending.duplicateDbRows) {
        const resolvedCellId = r.cell_id || (r.cell_name ? (cellIdByName.get(r.cell_name.toLowerCase()) || null) : null);
        const upRes = await client.query(
          `UPDATE people SET
             person_type = $1,
             district_id = COALESCE($2, district_id),
             constituency_id = COALESCE($3, constituency_id),
             name = COALESCE(NULLIF($4,''), name),
             father_name = COALESCE(NULLIF($5,''), father_name),
             post_level = COALESCE(NULLIF($6,''), post_level),
             post_id = COALESCE($7, post_id),
             post_name = COALESCE(NULLIF($8,''), post_name),
             post_name_hi = COALESCE(NULLIF($9,''), post_name_hi),
             post_rank = CASE WHEN $8 <> '' THEN $10 ELSE post_rank END,
             cell_id = COALESCE($11, cell_id),
             cell_name = COALESCE(NULLIF($12,''), cell_name),
             caste_name = COALESCE(NULLIF($13,''), caste_name),
             address = COALESCE(NULLIF($14,''), address),
             party_zone = COALESCE(NULLIF($15,''), party_zone),
             urban_rural = COALESCE(NULLIF($16,''), urban_rural),
             occupation = COALESCE(NULLIF($17,''), occupation),
             updated_at = NOW()
           WHERE id = $18 AND is_deleted = FALSE`,
          [
            r.person_type,
            r.district_id || null,
            r.constituency_id || null,
            r.name,
            r.father_name || '',
            r.post_level || '',
            r.post_id || null,
            r.post_name || '',
            r.post_name_hi || '',
            r.post_rank || 999,
            resolvedCellId,
            r.cell_name || '',
            r.caste_name || '',
            r.address || '',
            r.party_zone || '',
            r.urban_rural || '',
            r.occupation || '',
            r.existingId
          ]
        );
        if (upRes.rowCount) updated++;
      }
    } else {
      failed += pending.duplicateDbRows.length;
    }

    await client.query(
      `UPDATE import_batches SET saved_rows = $1, failed_rows = $2, status = 'completed', progress_pct = 100,
       summary = $3 WHERE id = $4`,
      [
        inserted + updated,
        failed,
        JSON.stringify({
          sheet: pending.selectedSheet,
          duplicateMode,
          inserted,
          updated,
          skippedDuplicates: duplicateMode === 'skip' ? pending.duplicateDbRows.length + pending.duplicateFileRows.length : pending.duplicateFileRows.length,
          newCellsCreated: createdCells
        }),
        batchId
      ]
    );

    await client.query('COMMIT');
    PENDING_EXCEL_IMPORTS.delete(previewId);

    await logAudit({
      user: req.user,
      action: 'IMPORT_PEOPLE',
      module: 'import',
      recordId: batchId,
      summary: `Admin Excel import "${pending.fileName}" (${pending.selectedSheet}): ${inserted} inserted, ${updated} updated, ${failed} skipped/errors`,
      req
    });

    res.json({
      ok: true,
      batchId,
      fileName: pending.fileName,
      sheet: pending.selectedSheet,
      inserted,
      updated,
      skippedDuplicates: duplicateMode === 'skip' ? (pending.duplicateDbRows.length + pending.duplicateFileRows.length) : pending.duplicateFileRows.length,
      errorCount: pending.errorRows.length,
      newCellsCreated: createdCells
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Excel commit error:', err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// Save confirmed PDF or Excel People Import (US-6.1 & US-6.2)
router.post('/people/import-save', requireAuth, requirePermission('import_manage'), async (req, res) => {
  const { importType = 'people_excel', fileName, rows } = req.body || {};
  if (!Array.isArray(rows) || !rows.length) return res.status(400).json({ error: 'No rows to save' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const stRes = await client.query(`SELECT id FROM states ORDER BY id ASC LIMIT 1`);
    const stateId = stRes.rows[0]?.id || 1;
    const batchId = uid('imp');

    await client.query(
      `INSERT INTO import_batches (id, import_type, file_name, uploaded_by_id, uploaded_by_name, total_rows, saved_rows, failed_rows, status)
       VALUES ($1,$2,$3,$4,$5,$6,0,0,'processing')`,
      [batchId, importType, fileName || 'Import', req.user.id, req.user.name, rows.length]
    );

    let saved = 0;
    const skipped = [];

    for (const r of rows) {
      if (!r.name || !r.district_id || !r.constituency_id) {
        skipped.push({ ...r, reason: 'Missing name or District/Constituency' });
        continue;
      }
      const mob = String(r.mobile || '').replace(/\D/g, '');
      const personType = r.post_id ? 'office_bearer' : 'worker';
      try {
        await client.query(
          `INSERT INTO people (
            id, member_code, person_type, state_id, district_id, constituency_id, zone_id, village_id, booth_id,
            name, father_name, dob, mobile, whatsapp, gender,
            post_level, post_id, post_name, post_rank,
            cell_id, cell_name, category_id, category_name, caste_id, caste_name,
            email, address, city, pincode,
            consent_given, consent_status, import_batch_id, created_by_id, created_by_name
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,
            $10,$11,$12,$13,$14,$15,
            $16,$17,$18,$19,
            $20,$21,$22,$23,$24,$25,
            $26,$27,$28,$29,
            FALSE,'pending',$30,$31,$32
          )`,
          [
            uid('per'), `INLD-IMP-${Date.now().toString(36).toUpperCase().slice(-5)}${saved}`, personType,
            stateId, Number(r.district_id), Number(r.constituency_id),
            r.zone_id ? Number(r.zone_id) : null,
            r.village_id ? Number(r.village_id) : null,
            r.booth_id ? Number(r.booth_id) : null,
            String(r.name).trim(), String(r.father_name || '').trim(), r.dob || null,
            mob || null, r.whatsapp || mob || '', r.gender || 'Male',
            r.post_level || '', r.post_id ? Number(r.post_id) : null, r.post_name || '', r.post_rank || 999,
            r.cell_id ? Number(r.cell_id) : null, r.cell_name || '',
            r.category_id ? Number(r.category_id) : null, r.category_name || '',
            r.caste_id ? Number(r.caste_id) : null, r.caste_name || '',
            r.email || '', r.address || '', r.city || '', r.pincode || '',
            batchId, req.user.id, req.user.name
          ]
        );
        saved++;
      } catch (e) {
        skipped.push({ ...r, reason: e.code === '23505' ? 'Duplicate mobile number' : e.message });
      }
    }

    await client.query(
      `UPDATE import_batches SET saved_rows = $1, failed_rows = $2, status = 'completed', progress_pct = 100 WHERE id = $3`,
      [saved, skipped.length, batchId]
    );
    await client.query('COMMIT');
    await logAudit({ user: req.user, action: 'IMPORT_PEOPLE', module: 'import', recordId: batchId, summary: `Imported ${saved} people (${skipped.length} skipped) from ${fileName}`, req });
    res.json({ ok: true, batchId, read: rows.length, saved, skippedCount: skipped.length, skipped });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// US-6.3: Import History & Safe Undo
router.get('/imports', requireAuth, requirePermission('import_manage'), async (req, res) => {
  try {
    const r = await pool.query(`SELECT * FROM import_batches ORDER BY created_at DESC LIMIT 100`);
    res.json({ batches: r.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/imports/:id', requireAuth, async (req, res) => {
  const r = await pool.query(`SELECT * FROM import_batches WHERE id = $1`, [req.params.id]);
  if (!r.rows.length) return res.status(404).json({ error: 'Import batch not found' });
  res.json({ batch: r.rows[0] });
});

router.post('/imports/:id/undo', requireAuth, requirePermission('import_manage'), async (req, res) => {
  try {
    const { id } = req.params;
    const bRes = await pool.query(`SELECT * FROM import_batches WHERE id = $1`, [id]);
    if (!bRes.rows.length) return res.status(404).json({ error: 'Import batch not found' });
    const batch = bRes.rows[0];
    if (batch.status === 'undone') return res.status(400).json({ error: 'This import has already been undone' });

    let removed = 0;
    let keptEdited = 0;
    if (batch.import_type === 'people_excel' || batch.import_type === 'people_pdf') {
      const keptRes = await pool.query(`SELECT COUNT(*)::int AS c FROM people WHERE import_batch_id = $1 AND edited_since_import = TRUE`, [id]);
      keptEdited = keptRes.rows[0].c;
      const delRes = await pool.query(`DELETE FROM people WHERE import_batch_id = $1 AND edited_since_import = FALSE`, [id]);
      removed = delRes.rowCount;
    } else if (batch.import_type === 'voters') {
      const delRes = await pool.query(`DELETE FROM voters WHERE import_batch_id = $1 AND green = FALSE`, [id]);
      removed = delRes.rowCount;
    } else {
      return res.status(400).json({ error: `Undo is supported for People and Voter imports (not ${batch.import_type}).` });
    }

    await pool.query(`UPDATE import_batches SET status = 'undone', undone_at = NOW() WHERE id = $1`, [id]);
    await logAudit({ user: req.user, action: 'UNDO_IMPORT', module: 'import', recordId: id, summary: `Undid import '${batch.file_name}': removed ${removed}, kept ${keptEdited} edited records`, req });
    res.json({ ok: true, removed, keptEdited });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= EPIC 8: ID CARDS WITH QR CODE (US-8.1) ============================= */
router.post('/people/idcards-data', requireAuth, requirePermission('idcards_generate'), async (req, res) => {
  try {
    const { ids, booth_id, zone_id, constituency_id, district_id, person_type } = req.body || {};
    const conds = [`p.is_deleted = FALSE`]; // US-8.1 AC5: exclude soft-deleted
    const params = [];
    applyAreaScope(req.user, { alias: 'p', hasCell: true }, conds, params);

    if (Array.isArray(ids) && ids.length) {
      params.push(ids);
      conds.push(`p.id = ANY($${params.length}::text[])`);
    } else {
      if (district_id) { params.push(Number(district_id)); conds.push(`p.district_id = $${params.length}`); }
      if (constituency_id) { params.push(Number(constituency_id)); conds.push(`p.constituency_id = $${params.length}`); }
      if (zone_id) { params.push(Number(zone_id)); conds.push(`p.zone_id = $${params.length}`); }
      if (booth_id) { params.push(Number(booth_id)); conds.push(`p.booth_id = $${params.length}`); }
      if (person_type && person_type !== 'both') { params.push(person_type); conds.push(`p.person_type = $${params.length}`); }
    }

    const r = await pool.query(
      `SELECT p.id, p.member_code, p.name, p.father_name, p.person_type, p.post_name, p.post_level,
              p.cell_name, p.mobile, p.photo,
              d.name AS district_name, c.name AS constituency_name, z.name AS zone_name, v.name AS village_name, b.booth_no
       FROM people p
       LEFT JOIN districts d ON d.id = p.district_id
       LEFT JOIN constituencies c ON c.id = p.constituency_id
       LEFT JOIN zones z ON z.id = p.zone_id
       LEFT JOIN villages v ON v.id = p.village_id
       LEFT JOIN booths b ON b.id = p.booth_id
       WHERE ${conds.join(' AND ')}
       ORDER BY COALESCE(p.post_rank, 999) ASC, p.name ASC
       LIMIT 250`,
      params
    );

    const cards = [];
    const missingPhotos = [];
    for (const p of r.rows) {
      if (!p.photo) missingPhotos.push({ id: p.id, name: p.name, booth_no: p.booth_no });
      const qrText = `INLD|${p.member_code || p.id}|${p.name}|${p.post_name || 'Karyakarta'}|${p.constituency_name || ''}|B:${p.booth_no || ''}`;
      const qrDataUrl = await QRCode.toDataURL(qrText, { width: 110, margin: 1 });
      cards.push({ ...p, qrDataUrl });
    }

    await logAudit({ user: req.user, action: 'GENERATE_ID_CARDS', module: 'idcards', summary: `Prepared ${cards.length} ID cards`, req });
    res.json({ cards, missingPhotos, total: cards.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
