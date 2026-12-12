const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const { pool, uid, logAudit } = require('../db');
const { requireAuth, requireAdmin, requirePermission } = require('../middleware/auth');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024 } });

/* ============================= BOOTSTRAP ============================= */
router.get('/bootstrap', requireAuth, async (req, res) => {
  try {
    const [settingsRes, rolesRes, postsRes, cellsRes, catsRes, castesRes, statesRes] = await Promise.all([
      pool.query(`SELECT key, value FROM app_settings`),
      pool.query(`SELECT key, label, scope, permissions, is_system FROM roles WHERE scope IN ('state', 'district', 'constituency') ORDER BY CASE scope WHEN 'state' THEN 1 WHEN 'district' THEN 2 WHEN 'constituency' THEN 3 ELSE 4 END, is_system DESC, key ASC`),
      pool.query(`SELECT * FROM master_posts ORDER BY level ASC, rank ASC, name ASC`),
      pool.query(`SELECT * FROM master_cells ORDER BY name ASC`),
      pool.query(`SELECT * FROM master_categories ORDER BY name ASC`),
      pool.query(`SELECT cs.*, c.name AS category_name FROM master_castes cs JOIN master_categories c ON c.id = cs.category_id ORDER BY c.name, cs.name`),
      pool.query(`SELECT * FROM states ORDER BY name ASC`)
    ]);

    const settings = {};
    settingsRes.rows.forEach(r => { settings[r.key] = r.value; });

    // Area-scoped districts & constituencies
    let distSql = `SELECT * FROM districts`;
    const distParams = [];
    if (req.user.role_scope !== 'state' && req.user.district_id) {
      distParams.push(req.user.district_id);
      distSql += ` WHERE id = $1`;
    }
    distSql += ` ORDER BY name ASC`;
    const districtsRes = await pool.query(distSql, distParams);

    let constSql = `SELECT c.*, d.name AS district_name FROM constituencies c JOIN districts d ON d.id = c.district_id`;
    const constParams = [];
    if (req.user.role_scope !== 'state') {
      if (req.user.constituency_id) {
        constParams.push(req.user.constituency_id);
        constSql += ` WHERE c.id = $1`;
      } else if (req.user.district_id) {
        constParams.push(req.user.district_id);
        constSql += ` WHERE c.district_id = $1`;
      }
    }
    constSql += ` ORDER BY c.ac_no ASC, c.name ASC`;
    const constituenciesRes = await pool.query(constSql, constParams);

    res.json({
      user: req.user,
      org: settings.org || { partyName: 'Indian National Lok Dal', portalName: 'INLD One Portal', shortName: 'INLD', state: 'Haryana' },
      targets: settings.targets || { turnoutPct: 70, targetPct: 38, formula: 'total', locked: true },
      roles: rolesRes.rows,
      master: {
        posts: postsRes.rows,
        cells: cellsRes.rows,
        categories: catsRes.rows,
        castes: castesRes.rows
      },
      areas: {
        states: statesRes.rows,
        districts: districtsRes.rows,
        constituencies: constituenciesRes.rows
      }
    });
  } catch (err) {
    console.error('Bootstrap error:', err);
    res.status(500).json({ error: err.message });
  }
});

/* ============================= MASTER SETTINGS (EPIC 2) ============================= */
// Posts
router.post('/master/posts', requireAuth, requirePermission('master_settings'), async (req, res) => {
  try {
    const { level, name, rank } = req.body || {};
    if (!level || !name || !rank) return res.status(400).json({ error: 'Level, post name, and rank are required' });
    const r = await pool.query(
      `INSERT INTO master_posts (level, name, rank) VALUES ($1,$2,$3) RETURNING *`,
      [level.trim(), name.trim(), Number(rank)]
    );
    await logAudit({ user: req.user, action: 'CREATE_POST', module: 'master_settings', recordId: r.rows[0].id, summary: `Added post ${name} (${level}, rank ${rank})`, newValue: r.rows[0], req });
    res.json({ post: r.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Post already exists at this level' });
    res.status(500).json({ error: err.message });
  }
});

router.put('/master/posts/:id', requireAuth, requirePermission('master_settings'), async (req, res) => {
  try {
    const { id } = req.params;
    const ex = await pool.query(`SELECT * FROM master_posts WHERE id = $1`, [id]);
    if (!ex.rows.length) return res.status(404).json({ error: 'Post not found' });
    const old = ex.rows[0];
    const name = req.body.name !== undefined ? req.body.name.trim() : old.name;
    const level = req.body.level !== undefined ? req.body.level.trim() : old.level;
    const rank = req.body.rank !== undefined ? Number(req.body.rank) : old.rank;
    const isHidden = req.body.is_hidden !== undefined ? Boolean(req.body.is_hidden) : old.is_hidden;
    const r = await pool.query(
      `UPDATE master_posts SET level=$1, name=$2, rank=$3, is_hidden=$4 WHERE id=$5 RETURNING *`,
      [level, name, rank, isHidden, id]
    );
    await pool.query(`UPDATE people SET post_name=$1, post_level=$2, post_rank=$3 WHERE post_id=$4`, [name, level, rank, id]);
    await logAudit({ user: req.user, action: 'UPDATE_POST', module: 'master_settings', recordId: id, summary: `Updated post ${name}`, oldValue: old, newValue: r.rows[0], req });
    res.json({ post: r.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/master/posts/:id', requireAuth, requirePermission('master_settings'), async (req, res) => {
  try {
    const { id } = req.params;
    const linked = await pool.query(`SELECT COUNT(*)::int AS c FROM people WHERE post_id = $1`, [id]);
    if (linked.rows[0].c > 0) {
      return res.status(400).json({
        error: `Cannot delete: ${linked.rows[0].c} people currently hold this post. Use "Hide" instead.`,
        canHideOnly: true
      });
    }
    await pool.query(`DELETE FROM master_posts WHERE id = $1`, [id]);
    await logAudit({ user: req.user, action: 'DELETE_POST', module: 'master_settings', recordId: id, summary: `Deleted post #${id}`, req });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Cells
router.post('/master/cells', requireAuth, requirePermission('master_settings'), async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Cell name is required' });
    const r = await pool.query(`INSERT INTO master_cells (name) VALUES ($1) RETURNING *`, [name]);
    await logAudit({ user: req.user, action: 'CREATE_CELL', module: 'master_settings', recordId: r.rows[0].id, summary: `Added cell ${name}`, req });
    res.json({ cell: r.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Cell already exists' });
    res.status(500).json({ error: err.message });
  }
});

router.put('/master/cells/:id', requireAuth, requirePermission('master_settings'), async (req, res) => {
  try {
    const { id } = req.params;
    const ex = await pool.query(`SELECT * FROM master_cells WHERE id = $1`, [id]);
    if (!ex.rows.length) return res.status(404).json({ error: 'Cell not found' });
    const name = req.body.name !== undefined ? req.body.name.trim() : ex.rows[0].name;
    const isHidden = req.body.is_hidden !== undefined ? Boolean(req.body.is_hidden) : ex.rows[0].is_hidden;
    const r = await pool.query(`UPDATE master_cells SET name=$1, is_hidden=$2 WHERE id=$3 RETURNING *`, [name, isHidden, id]);
    await pool.query(`UPDATE people SET cell_name=$1 WHERE cell_id=$2`, [name, id]);
    res.json({ cell: r.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/master/cells/:id', requireAuth, requirePermission('master_settings'), async (req, res) => {
  try {
    const { id } = req.params;
    const linkedP = await pool.query(`SELECT COUNT(*)::int AS c FROM people WHERE cell_id = $1`, [id]);
    const linkedU = await pool.query(`SELECT COUNT(*)::int AS c FROM users WHERE cell_id = $1`, [id]);
    if (linkedP.rows[0].c > 0 || linkedU.rows[0].c > 0) {
      return res.status(400).json({ error: `Cannot delete: linked to ${linkedP.rows[0].c} people and ${linkedU.rows[0].c} logins. Use "Hide" instead.`, canHideOnly: true });
    }
    await pool.query(`DELETE FROM master_cells WHERE id = $1`, [id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Categories & Castes
router.post('/master/categories', requireAuth, requirePermission('master_settings'), async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Category name is required' });
    const r = await pool.query(`INSERT INTO master_categories (name) VALUES ($1) RETURNING *`, [name]);
    res.json({ category: r.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Category already exists' });
    res.status(500).json({ error: err.message });
  }
});

router.post('/master/castes', requireAuth, requirePermission('master_settings'), async (req, res) => {
  try {
    const { category_id, name } = req.body || {};
    if (!category_id || !name) return res.status(400).json({ error: 'Category and caste name are required' });
    const r = await pool.query(`INSERT INTO master_castes (category_id, name) VALUES ($1,$2) RETURNING *`, [Number(category_id), name.trim()]);
    res.json({ caste: r.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Caste already exists under this category' });
    res.status(500).json({ error: err.message });
  }
});

router.put('/master/castes/:id', requireAuth, requirePermission('master_settings'), async (req, res) => {
  try {
    const { id } = req.params;
    const ex = await pool.query(`SELECT * FROM master_castes WHERE id = $1`, [id]);
    if (!ex.rows.length) return res.status(404).json({ error: 'Caste not found' });
    const name = req.body.name !== undefined ? req.body.name.trim() : ex.rows[0].name;
    const isHidden = req.body.is_hidden !== undefined ? Boolean(req.body.is_hidden) : ex.rows[0].is_hidden;
    const r = await pool.query(`UPDATE master_castes SET name=$1, is_hidden=$2 WHERE id=$3 RETURNING *`, [name, isHidden, id]);
    res.json({ caste: r.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/master/castes/:id', requireAuth, requirePermission('master_settings'), async (req, res) => {
  try {
    const { id } = req.params;
    const linked = await pool.query(`SELECT COUNT(*)::int AS c FROM people WHERE caste_id = $1`, [id]);
    if (linked.rows[0].c > 0) {
      return res.status(400).json({ error: `Cannot delete: ${linked.rows[0].c} people have this caste. Use "Hide" instead.` });
    }
    await pool.query(`DELETE FROM master_castes WHERE id = $1`, [id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= AREA STRUCTURE (EPIC 3) ============================= */
// Cascading Area Queries (scoped!)
router.get('/areas/zones', requireAuth, async (req, res) => {
  try {
    const { constituency_id, district_id } = req.query;
    const conds = [];
    const params = [];
    if (req.user.role_key !== 'admin') {
      if (req.user.zone_id) { params.push(req.user.zone_id); conds.push(`z.id = $${params.length}`); }
      else if (req.user.constituency_id) { params.push(req.user.constituency_id); conds.push(`z.constituency_id = $${params.length}`); }
      else if (req.user.district_id) { params.push(req.user.district_id); conds.push(`c.district_id = $${params.length}`); }
    }
    if (constituency_id) { params.push(Number(constituency_id)); conds.push(`z.constituency_id = $${params.length}`); }
    if (district_id) { params.push(Number(district_id)); conds.push(`c.district_id = $${params.length}`); }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const r = await pool.query(
      `SELECT z.*, c.name AS constituency_name, d.name AS district_name,
              (SELECT COUNT(*)::int FROM villages v WHERE v.zone_id = z.id) AS village_count,
              (SELECT COUNT(*)::int FROM booths b WHERE b.zone_id = z.id) AS booth_count,
              (SELECT COALESCE(SUM(b.total_voters),0)::int FROM booths b WHERE b.zone_id = z.id) AS total_voters,
              (SELECT COALESCE(SUM(b.green_count),0)::int FROM booths b WHERE b.zone_id = z.id) AS green_count
       FROM zones z
       JOIN constituencies c ON c.id = z.constituency_id
       JOIN districts d ON d.id = c.district_id
       ${where}
       ORDER BY d.name, c.name, z.name`,
      params
    );
    res.json({ zones: r.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/areas/villages', requireAuth, async (req, res) => {
  try {
    const { constituency_id, zone_id, district_id, q } = req.query;
    const conds = [];
    const params = [];
    if (req.user.role_key !== 'admin') {
      if (req.user.booth_id) {
        params.push(req.user.booth_id);
        conds.push(`v.id = (SELECT village_id FROM booths WHERE id = $${params.length})`);
      } else if (req.user.zone_id) {
        params.push(req.user.zone_id); conds.push(`v.zone_id = $${params.length}`);
      } else if (req.user.constituency_id) {
        params.push(req.user.constituency_id); conds.push(`v.constituency_id = $${params.length}`);
      } else if (req.user.district_id) {
        params.push(req.user.district_id); conds.push(`c.district_id = $${params.length}`);
      }
    }
    if (constituency_id) { params.push(Number(constituency_id)); conds.push(`v.constituency_id = $${params.length}`); }
    if (zone_id) { params.push(Number(zone_id)); conds.push(`v.zone_id = $${params.length}`); }
    if (district_id) { params.push(Number(district_id)); conds.push(`c.district_id = $${params.length}`); }
    if (q) { params.push(`%${q.trim()}%`); conds.push(`v.name ILIKE $${params.length}`); }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const r = await pool.query(
      `SELECT v.*, z.name AS zone_name, c.name AS constituency_name, d.name AS district_name,
              (SELECT COUNT(*)::int FROM booths b WHERE b.village_id = v.id) AS booth_count,
              (SELECT COALESCE(SUM(b.total_voters),0)::int FROM booths b WHERE b.village_id = v.id) AS total_voters,
              (SELECT COALESCE(SUM(b.green_count),0)::int FROM booths b WHERE b.village_id = v.id) AS green_count
       FROM villages v
       LEFT JOIN zones z ON z.id = v.zone_id
       JOIN constituencies c ON c.id = v.constituency_id
       JOIN districts d ON d.id = c.district_id
       ${where}
       ORDER BY v.name ASC`,
      params
    );
    res.json({ villages: r.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/areas/booths', requireAuth, async (req, res) => {
  try {
    const { district_id, constituency_id, zone_id, village_id, q } = req.query;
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
    if (q && q.trim()) {
      params.push(`%${q.trim()}%`);
      conds.push(`(CAST(b.booth_no AS TEXT) ILIKE $${params.length} OR b.booth_name ILIKE $${params.length} OR v.name ILIKE $${params.length} OR b.booth_incharge ILIKE $${params.length})`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const r = await pool.query(
      `SELECT b.*, v.name AS village_name, z.name AS zone_name, c.name AS constituency_name, c.ac_no, d.id AS district_id, d.name AS district_name
       FROM booths b
       LEFT JOIN villages v ON v.id = b.village_id
       LEFT JOIN zones z ON z.id = b.zone_id
       JOIN constituencies c ON c.id = b.constituency_id
       JOIN districts d ON d.id = c.district_id
       ${where}
       ORDER BY c.ac_no ASC, b.booth_no ASC`,
      params
    );
    res.json({ booths: r.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Single District / Constituency CRUD (US-3.2)
router.post('/areas/districts', requireAuth, requirePermission('area_manage'), async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'District name required' });
    const st = await pool.query(`SELECT id FROM states ORDER BY id ASC LIMIT 1`);
    const r = await pool.query(`INSERT INTO districts (state_id, name) VALUES ($1,$2) RETURNING *`, [st.rows[0].id, name]);
    await logAudit({ user: req.user, action: 'CREATE_DISTRICT', module: 'area', recordId: r.rows[0].id, summary: `Added district ${name}`, req });
    res.json({ district: r.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'District already exists' });
    res.status(500).json({ error: err.message });
  }
});

router.post('/areas/constituencies', requireAuth, requirePermission('area_manage'), async (req, res) => {
  try {
    const { district_id, name, ac_no } = req.body || {};
    if (!district_id || !name) return res.status(400).json({ error: 'District and Constituency name are required' });
    const r = await pool.query(
      `INSERT INTO constituencies (district_id, ac_no, name) VALUES ($1,$2,$3) RETURNING *`,
      [Number(district_id), ac_no ? Number(ac_no) : null, name.trim()]
    );
    await logAudit({ user: req.user, action: 'CREATE_CONSTITUENCY', module: 'area', recordId: r.rows[0].id, summary: `Added constituency ${name}`, req });
    res.json({ constituency: r.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Constituency already exists in this district' });
    res.status(500).json({ error: err.message });
  }
});

// Zones CRUD (US-3.3: Max 20 zones per constituency!)
router.post('/areas/zones', requireAuth, requirePermission('zones_manage'), async (req, res) => {
  try {
    const { constituency_id, name, prabhari_name, prabhari_mobile } = req.body || {};
    if (!constituency_id || !name) return res.status(400).json({ error: 'Constituency and Zone name are required' });
    const cnt = await pool.query(`SELECT COUNT(*)::int AS c FROM zones WHERE constituency_id = $1`, [Number(constituency_id)]);
    if (cnt.rows[0].c >= 20) {
      return res.status(400).json({ error: 'Maximum 20 zones are allowed per constituency (BRD rule US-3.3).' });
    }
    const r = await pool.query(
      `INSERT INTO zones (constituency_id, name, prabhari_name, prabhari_mobile) VALUES ($1,$2,$3,$4) RETURNING *`,
      [Number(constituency_id), name.trim(), (prabhari_name || '').trim(), (prabhari_mobile || '').trim()]
    );
    await logAudit({ user: req.user, action: 'CREATE_ZONE', module: 'area', recordId: r.rows[0].id, summary: `Created zone ${name}`, newValue: r.rows[0], req });
    res.json({ zone: r.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Zone name already exists in this constituency' });
    res.status(500).json({ error: err.message });
  }
});

router.put('/areas/zones/:id', requireAuth, requirePermission('zones_manage'), async (req, res) => {
  try {
    const { id } = req.params;
    const ex = await pool.query(`SELECT * FROM zones WHERE id = $1`, [id]);
    if (!ex.rows.length) return res.status(404).json({ error: 'Zone not found' });
    const old = ex.rows[0];
    const r = await pool.query(
      `UPDATE zones SET name=$1, prabhari_name=$2, prabhari_mobile=$3 WHERE id=$4 RETURNING *`,
      [
        req.body.name !== undefined ? req.body.name.trim() : old.name,
        req.body.prabhari_name !== undefined ? req.body.prabhari_name.trim() : old.prabhari_name,
        req.body.prabhari_mobile !== undefined ? req.body.prabhari_mobile.trim() : old.prabhari_mobile,
        id
      ]
    );
    await logAudit({ user: req.user, action: 'UPDATE_ZONE', module: 'area', recordId: id, summary: `Updated zone ${r.rows[0].name}`, oldValue: old, newValue: r.rows[0], req });
    res.json({ zone: r.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/areas/zones/:id', requireAuth, requirePermission('zones_manage'), async (req, res) => {
  try {
    const { id } = req.params;
    const [pCnt, uCnt, bCnt] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c FROM people WHERE zone_id = $1 AND is_deleted = FALSE`, [id]),
      pool.query(`SELECT COUNT(*)::int AS c FROM users WHERE zone_id = $1 AND status = 'active'`, [id]),
      pool.query(`SELECT COUNT(*)::int AS c FROM booths WHERE zone_id = $1`, [id])
    ]);
    if (pCnt.rows[0].c > 0 || uCnt.rows[0].c > 0) {
      return res.status(400).json({
        error: `Cannot delete zone: linked to ${pCnt.rows[0].c} people, ${uCnt.rows[0].c} logins, and ${bCnt.rows[0].c} booths.`
      });
    }
    await pool.query(`UPDATE villages SET zone_id = NULL WHERE zone_id = $1`, [id]);
    await pool.query(`UPDATE booths SET zone_id = NULL WHERE zone_id = $1`, [id]);
    await pool.query(`DELETE FROM zones WHERE id = $1`, [id]);
    await logAudit({ user: req.user, action: 'DELETE_ZONE', module: 'area', recordId: id, summary: `Deleted zone #${id}`, req });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Villages CRUD (US-3.3 AC3: Moving village cascades zone_id to booths & people!)
router.post('/areas/villages', requireAuth, requirePermission('area_manage'), async (req, res) => {
  try {
    const { constituency_id, zone_id, name } = req.body || {};
    if (!constituency_id || !name) return res.status(400).json({ error: 'Constituency and village name are required' });
    const r = await pool.query(
      `INSERT INTO villages (constituency_id, zone_id, name) VALUES ($1,$2,$3) RETURNING *`,
      [Number(constituency_id), zone_id ? Number(zone_id) : null, name.trim()]
    );
    await logAudit({ user: req.user, action: 'CREATE_VILLAGE', module: 'area', recordId: r.rows[0].id, summary: `Added village ${name}`, req });
    res.json({ village: r.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Village already exists in this constituency' });
    res.status(500).json({ error: err.message });
  }
});

router.put('/areas/villages/:id', requireAuth, requirePermission('zones_manage'), async (req, res) => {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    const ex = await client.query(`SELECT * FROM villages WHERE id = $1`, [id]);
    if (!ex.rows.length) return res.status(404).json({ error: 'Village not found' });
    const old = ex.rows[0];
    const newName = req.body.name !== undefined ? req.body.name.trim() : old.name;
    const newZoneId = req.body.zone_id !== undefined ? (req.body.zone_id ? Number(req.body.zone_id) : null) : old.zone_id;

    await client.query('BEGIN');
    const r = await client.query(`UPDATE villages SET name=$1, zone_id=$2 WHERE id=$3 RETURNING *`, [newName, newZoneId, id]);
    // US-3.3 AC3: Move booths and people of this village with it
    await client.query(`UPDATE booths SET zone_id = $1 WHERE village_id = $2`, [newZoneId, id]);
    await client.query(`UPDATE people SET zone_id = $1 WHERE village_id = $2`, [newZoneId, id]);
    await client.query('COMMIT');

    await logAudit({ user: req.user, action: 'UPDATE_VILLAGE', module: 'area', recordId: id, summary: `Updated village ${newName} (zone cascaded to booths & people)`, oldValue: old, newValue: r.rows[0], req });
    res.json({ village: r.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

router.delete('/areas/villages/:id', requireAuth, requirePermission('area_manage'), async (req, res) => {
  try {
    const { id } = req.params;
    const [bCnt, pCnt] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c FROM booths WHERE village_id = $1`, [id]),
      pool.query(`SELECT COUNT(*)::int AS c FROM people WHERE village_id = $1 AND is_deleted = FALSE`, [id])
    ]);
    if (bCnt.rows[0].c > 0 || pCnt.rows[0].c > 0) {
      return res.status(400).json({ error: `Cannot delete village: linked to ${bCnt.rows[0].c} booths and ${pCnt.rows[0].c} people.` });
    }
    await pool.query(`DELETE FROM villages WHERE id = $1`, [id]);
    await logAudit({ user: req.user, action: 'DELETE_VILLAGE', module: 'area', recordId: id, summary: `Deleted village #${id}`, req });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Booths CRUD (US-3.2)
router.post('/areas/booths', requireAuth, requirePermission('area_manage'), async (req, res) => {
  try {
    const { constituency_id, village_id, booth_no, booth_name, total_voters, hh_target, booth_incharge, mobile } = req.body || {};
    if (!constituency_id || !booth_no) return res.status(400).json({ error: 'Constituency and Booth number are required' });
    let zoneId = null;
    if (village_id) {
      const vRes = await pool.query(`SELECT zone_id FROM villages WHERE id = $1`, [Number(village_id)]);
      zoneId = vRes.rows[0]?.zone_id || null;
    }
    const r = await pool.query(
      `INSERT INTO booths (constituency_id, village_id, zone_id, booth_no, booth_name, total_voters, hh_target, booth_incharge, mobile)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [Number(constituency_id), village_id ? Number(village_id) : null, zoneId, Number(booth_no), (booth_name || '').trim(), Number(total_voters) || 0, Number(hh_target) || 72, (booth_incharge || '').trim(), (mobile || '').trim()]
    );
    await logAudit({ user: req.user, action: 'CREATE_BOOTH', module: 'area', recordId: r.rows[0].id, summary: `Added Booth ${booth_no}`, newValue: r.rows[0], req });
    res.json({ booth: r.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: `Booth ${req.body.booth_no} already exists in this constituency` });
    res.status(500).json({ error: err.message });
  }
});

router.put('/areas/booths/:id', requireAuth, requirePermission('area_manage'), async (req, res) => {
  try {
    const { id } = req.params;
    const ex = await pool.query(`SELECT * FROM booths WHERE id = $1`, [id]);
    if (!ex.rows.length) return res.status(404).json({ error: 'Booth not found' });
    const old = ex.rows[0];
    const villageId = req.body.village_id !== undefined ? (req.body.village_id ? Number(req.body.village_id) : null) : old.village_id;
    let zoneId = old.zone_id;
    if (villageId) {
      const vRes = await pool.query(`SELECT zone_id FROM villages WHERE id = $1`, [villageId]);
      zoneId = vRes.rows[0]?.zone_id || null;
    }
    const r = await pool.query(
      `UPDATE booths SET village_id=$1, zone_id=$2, booth_no=$3, booth_name=$4, total_voters=$5, hh_target=$6, booth_incharge=$7, mobile=$8
       WHERE id=$9 RETURNING *`,
      [
        villageId,
        zoneId,
        req.body.booth_no !== undefined ? Number(req.body.booth_no) : old.booth_no,
        req.body.booth_name !== undefined ? req.body.booth_name.trim() : old.booth_name,
        req.body.total_voters !== undefined ? Number(req.body.total_voters) : old.total_voters,
        req.body.hh_target !== undefined ? Number(req.body.hh_target) : old.hh_target,
        req.body.booth_incharge !== undefined ? req.body.booth_incharge.trim() : old.booth_incharge,
        req.body.mobile !== undefined ? req.body.mobile.trim() : old.mobile,
        id
      ]
    );
    await logAudit({ user: req.user, action: 'UPDATE_BOOTH', module: 'area', recordId: id, summary: `Updated Booth ${r.rows[0].booth_no}`, oldValue: old, newValue: r.rows[0], req });
    res.json({ booth: r.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/areas/booths/:id', requireAuth, requirePermission('area_manage'), async (req, res) => {
  try {
    const { id } = req.params;
    const [pCnt, vCnt, uCnt] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c FROM people WHERE booth_id = $1 AND is_deleted = FALSE`, [id]),
      pool.query(`SELECT COUNT(*)::int AS c FROM voters WHERE booth_id = $1`, [id]),
      pool.query(`SELECT COUNT(*)::int AS c FROM users WHERE booth_id = $1 AND status = 'active'`, [id])
    ]);
    if (pCnt.rows[0].c > 0 || vCnt.rows[0].c > 0 || uCnt.rows[0].c > 0) {
      return res.status(400).json({
        error: `Cannot delete booth: linked to ${pCnt.rows[0].c} people, ${vCnt.rows[0].c} voters, and ${uCnt.rows[0].c} logins.`
      });
    }
    await pool.query(`DELETE FROM booths WHERE id = $1`, [id]);
    await logAudit({ user: req.user, action: 'DELETE_BOOTH', module: 'area', recordId: id, summary: `Deleted booth #${id}`, req });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// US-3.1: Upload Area Master from Excel (Preview + Confirm, idempotent)
router.post('/areas/upload-preview', requireAuth, requirePermission('area_manage'), upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Excel file is required' });
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const raw = XLSX.utils.sheet_to_json(ws, { defval: '' });
    if (!raw.length) return res.status(400).json({ error: 'Excel sheet has no rows' });

    const norm = k => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
    const keyMap = {};
    Object.keys(raw[0]).forEach(k => { keyMap[norm(k)] = k; });
    const find = (...c) => c.map(x => keyMap[x]).find(x => x !== undefined) || null;

    const kDist = find('district', 'zila');
    const kConst = find('constituency', 'constituencyvidhansabha', 'vidhansabha', 'halka');
    const kAcNo = find('constituencynumber', 'acno', 'constituencyno');
    const kVil = find('village', 'villagename');
    const kBoothNo = find('boothnumber', 'boothno', 'booth', 'bno');
    const kBoothName = find('boothname', 'pollingstation');
    const kZone = find('zone', 'zonename');
    const kVoters = find('totalvoters', 'voters');

    const goodRows = [];
    const errorRows = [];
    const seenBoothKey = new Set();

    raw.forEach((r, idx) => {
      const rowNum = idx + 2;
      const district = kDist ? String(r[kDist] || '').trim() : '';
      const constituency = kConst ? String(r[kConst] || '').trim() : '';
      const acNo = kAcNo ? parseInt(r[kAcNo]) || null : null;
      const village = kVil ? String(r[kVil] || '').trim() : '';
      const boothNo = kBoothNo ? parseInt(r[kBoothNo]) || null : null;
      const boothName = kBoothName ? String(r[kBoothName] || '').trim() : '';
      const zone = kZone ? String(r[kZone] || '').trim() : '';
      const totalVoters = kVoters ? parseInt(r[kVoters]) || 0 : 0;

      const reasons = [];
      if (!district) reasons.push('District missing');
      if (!constituency) reasons.push('Constituency missing');
      if (!village) reasons.push('Village missing');
      if (!boothNo) reasons.push('Booth number missing/invalid');
      const bk = `${constituency.toLowerCase()}::${boothNo}`;
      if (boothNo && seenBoothKey.has(bk)) reasons.push(`Duplicate booth ${boothNo} in ${constituency}`);
      if (boothNo) seenBoothKey.add(bk);

      const obj = { rowNum, district, constituency, acNo, village, boothNo, boothName, zone, totalVoters };
      if (reasons.length) errorRows.push({ ...obj, reason: reasons.join('; ') });
      else goodRows.push(obj);
    });

    res.json({ fileName: req.file.originalname, total: raw.length, goodCount: goodRows.length, errorCount: errorRows.length, goodRows, errorRows });
  } catch (err) {
    res.status(500).json({ error: 'Failed to parse Excel: ' + err.message });
  }
});

router.post('/areas/upload-confirm', requireAuth, requirePermission('area_manage'), async (req, res) => {
  const { fileName, rows } = req.body || {};
  if (!Array.isArray(rows) || !rows.length) return res.status(400).json({ error: 'No valid rows to save' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const stRes = await client.query(`SELECT id FROM states ORDER BY id ASC LIMIT 1`);
    const stateId = stRes.rows[0].id;
    let saved = 0;

    for (const r of rows) {
      const dRes = await client.query(
        `INSERT INTO districts (state_id, name) VALUES ($1,$2)
         ON CONFLICT (state_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
        [stateId, r.district]
      );
      const distId = dRes.rows[0].id;

      const cRes = await client.query(
        `INSERT INTO constituencies (district_id, ac_no, name) VALUES ($1,$2,$3)
         ON CONFLICT (district_id, name) DO UPDATE SET ac_no = COALESCE(EXCLUDED.ac_no, constituencies.ac_no) RETURNING id`,
        [distId, r.acNo || null, r.constituency]
      );
      const constId = cRes.rows[0].id;

      let zoneId = null;
      if (r.zone) {
        const zRes = await client.query(
          `INSERT INTO zones (constituency_id, name) VALUES ($1,$2)
           ON CONFLICT (constituency_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
          [constId, r.zone]
        );
        zoneId = zRes.rows[0].id;
      }

      const vRes = await client.query(
        `INSERT INTO villages (constituency_id, zone_id, name) VALUES ($1,$2,$3)
         ON CONFLICT (constituency_id, name) DO UPDATE SET zone_id = COALESCE(EXCLUDED.zone_id, villages.zone_id) RETURNING id`,
        [constId, zoneId, r.village]
      );
      const vilId = vRes.rows[0].id;

      await client.query(
        `INSERT INTO booths (constituency_id, village_id, zone_id, booth_no, booth_name, total_voters)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (constituency_id, booth_no) DO UPDATE
         SET village_id = EXCLUDED.village_id,
             zone_id = COALESCE(EXCLUDED.zone_id, booths.zone_id),
             booth_name = COALESCE(NULLIF(EXCLUDED.booth_name,''), booths.booth_name),
             total_voters = CASE WHEN EXCLUDED.total_voters > 0 THEN EXCLUDED.total_voters ELSE booths.total_voters END`,
        [constId, vilId, zoneId, Number(r.boothNo), r.boothName || r.village, Number(r.totalVoters) || 0]
      );
      saved++;
    }

    const batchId = uid('imp');
    await client.query(
      `INSERT INTO import_batches (id, import_type, file_name, uploaded_by_id, uploaded_by_name, total_rows, saved_rows, failed_rows, status)
       VALUES ($1,'area',$2,$3,$4,$5,$6,0,'completed')`,
      [batchId, fileName || 'Area Master.xlsx', req.user.id, req.user.name, rows.length, saved]
    );
    await client.query('COMMIT');
    await logAudit({ user: req.user, action: 'IMPORT_AREA_MASTER', module: 'area', recordId: batchId, summary: `Imported ${saved} area/booth rows from ${fileName}`, req });
    res.json({ ok: true, saved, batchId });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// US-7.1: Area Drill-down (State -> District -> Constituency -> Zone -> Village -> Booth)
router.get('/areas/drilldown', requireAuth, async (req, res) => {
  try {
    const level = req.query.level || (
      req.user.role_scope === 'district' ? 'constituencies' :
      req.user.role_scope === 'constituency' ? 'zones' :
      req.user.role_scope === 'zone' ? 'villages' :
      req.user.role_scope === 'booth' ? 'booths' : 'districts'
    );
    const parentId = req.query.parent_id ? Number(req.query.parent_id) : null;

    const tRes = await pool.query(`SELECT value FROM app_settings WHERE key = 'targets'`);
    const targetPct = Number(tRes.rows[0]?.value?.targetPct || 38) / 100;

    if (level === 'districts') {
      const params = [];
      let where = '';
      if (req.user.role_key !== 'admin' && req.user.district_id) {
        params.push(req.user.district_id);
        where = `WHERE d.id = $1`;
      }
      const r = await pool.query(
        `SELECT d.id, d.name,
                (SELECT COUNT(*)::int FROM constituencies c WHERE c.district_id = d.id) AS child_count,
                (SELECT COUNT(*)::int FROM people p WHERE p.district_id = d.id AND p.person_type='office_bearer' AND p.is_deleted=FALSE) AS office_bearers,
                (SELECT COUNT(*)::int FROM people p WHERE p.district_id = d.id AND p.person_type='worker' AND p.is_deleted=FALSE) AS workers,
                (SELECT COALESCE(SUM(b.total_voters),0)::int FROM booths b JOIN constituencies c ON c.id=b.constituency_id WHERE c.district_id=d.id) AS total_voters,
                (SELECT COALESCE(SUM(b.green_count),0)::int FROM booths b JOIN constituencies c ON c.id=b.constituency_id WHERE c.district_id=d.id) AS green_count
         FROM districts d ${where} ORDER BY total_voters DESC, d.name ASC`,
        params
      );
      return res.json({ level, items: r.rows.map(x => ({ ...x, target: Math.ceil(x.total_voters * targetPct), shortfall: Math.max(0, Math.ceil(x.total_voters * targetPct) - x.green_count) })) });
    }

    if (level === 'constituencies') {
      const distId = req.user.role_key !== 'admin' && req.user.district_id ? req.user.district_id : parentId;
      const conds = [];
      const params = [];
      if (distId) { params.push(distId); conds.push(`c.district_id = $${params.length}`); }
      if (req.user.role_key !== 'admin' && req.user.constituency_id) { params.push(req.user.constituency_id); conds.push(`c.id = $${params.length}`); }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const r = await pool.query(
        `SELECT c.id, c.name, c.ac_no, d.name AS district_name,
                (SELECT COUNT(*)::int FROM zones z WHERE z.constituency_id = c.id) AS child_count,
                (SELECT COUNT(*)::int FROM booths b WHERE b.constituency_id = c.id) AS booth_count,
                (SELECT COUNT(*)::int FROM people p WHERE p.constituency_id = c.id AND p.person_type='office_bearer' AND p.is_deleted=FALSE) AS office_bearers,
                (SELECT COUNT(*)::int FROM people p WHERE p.constituency_id = c.id AND p.person_type='worker' AND p.is_deleted=FALSE) AS workers,
                (SELECT COALESCE(SUM(b.total_voters),0)::int FROM booths b WHERE b.constituency_id=c.id) AS total_voters,
                (SELECT COALESCE(SUM(b.green_count),0)::int FROM booths b WHERE b.constituency_id=c.id) AS green_count
         FROM constituencies c JOIN districts d ON d.id = c.district_id ${where} ORDER BY total_voters DESC, c.ac_no ASC`,
        params
      );
      return res.json({ level, items: r.rows.map(x => ({ ...x, target: Math.ceil(x.total_voters * targetPct), shortfall: Math.max(0, Math.ceil(x.total_voters * targetPct) - x.green_count) })) });
    }

    if (level === 'zones') {
      const constId = req.user.role_key !== 'admin' && req.user.constituency_id ? req.user.constituency_id : parentId;
      const conds = [];
      const params = [];
      if (constId) { params.push(constId); conds.push(`z.constituency_id = $${params.length}`); }
      if (req.user.role_key !== 'admin' && req.user.zone_id) { params.push(req.user.zone_id); conds.push(`z.id = $${params.length}`); }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const r = await pool.query(
        `SELECT z.id, z.name, z.prabhari_name,
                (SELECT COUNT(*)::int FROM villages v WHERE v.zone_id = z.id) AS child_count,
                (SELECT COUNT(*)::int FROM booths b WHERE b.zone_id = z.id) AS booth_count,
                (SELECT COUNT(*)::int FROM people p WHERE p.zone_id = z.id AND p.person_type='office_bearer' AND p.is_deleted=FALSE) AS office_bearers,
                (SELECT COUNT(*)::int FROM people p WHERE p.zone_id = z.id AND p.person_type='worker' AND p.is_deleted=FALSE) AS workers,
                (SELECT COALESCE(SUM(b.total_voters),0)::int FROM booths b WHERE b.zone_id=z.id) AS total_voters,
                (SELECT COALESCE(SUM(b.green_count),0)::int FROM booths b WHERE b.zone_id=z.id) AS green_count
         FROM zones z ${where} ORDER BY total_voters DESC, z.name ASC`,
        params
      );
      return res.json({ level, items: r.rows.map(x => ({ ...x, target: Math.ceil(x.total_voters * targetPct), shortfall: Math.max(0, Math.ceil(x.total_voters * targetPct) - x.green_count) })) });
    }

    if (level === 'villages') {
      const zoneId = req.user.role_key !== 'admin' && req.user.zone_id ? req.user.zone_id : parentId;
      const params = [];
      const conds = [];
      if (zoneId) { params.push(zoneId); conds.push(`v.zone_id = $${params.length}`); }
      if (req.query.constituency_id) { params.push(Number(req.query.constituency_id)); conds.push(`v.constituency_id = $${params.length}`); }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const r = await pool.query(
        `SELECT v.id, v.name,
                (SELECT COUNT(*)::int FROM booths b WHERE b.village_id = v.id) AS child_count,
                (SELECT COUNT(*)::int FROM people p WHERE p.village_id = v.id AND p.person_type='office_bearer' AND p.is_deleted=FALSE) AS office_bearers,
                (SELECT COUNT(*)::int FROM people p WHERE p.village_id = v.id AND p.person_type='worker' AND p.is_deleted=FALSE) AS workers,
                (SELECT COALESCE(SUM(b.total_voters),0)::int FROM booths b WHERE b.village_id=v.id) AS total_voters,
                (SELECT COALESCE(SUM(b.green_count),0)::int FROM booths b WHERE b.village_id=v.id) AS green_count
         FROM villages v ${where} ORDER BY v.name ASC`,
        params
      );
      return res.json({ level, items: r.rows.map(x => ({ ...x, target: Math.ceil(x.total_voters * targetPct), shortfall: Math.max(0, Math.ceil(x.total_voters * targetPct) - x.green_count) })) });
    }

    // booths
    const params = [];
    const conds = [];
    if (req.user.role_key !== 'admin' && req.user.booth_id) {
      params.push(req.user.booth_id); conds.push(`b.id = $${params.length}`);
    } else if (parentId) {
      params.push(parentId); conds.push(`b.village_id = $${params.length}`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const r = await pool.query(
      `SELECT b.id, ('Booth ' || b.booth_no || ' — ' || COALESCE(v.name, b.booth_name)) AS name, b.booth_no, b.booth_incharge,
              (SELECT COUNT(*)::int FROM people p WHERE p.booth_id = b.id AND p.person_type='office_bearer' AND p.is_deleted=FALSE) AS office_bearers,
              (SELECT COUNT(*)::int FROM people p WHERE p.booth_id = b.id AND p.person_type='worker' AND p.is_deleted=FALSE) AS workers,
              b.total_voters, b.green_count
       FROM booths b LEFT JOIN villages v ON v.id = b.village_id ${where} ORDER BY b.booth_no ASC`,
      params
    );
    res.json({ level: 'booths', items: r.rows.map(x => ({ ...x, target: Math.ceil(x.total_voters * targetPct), shortfall: Math.max(0, Math.ceil(x.total_voters * targetPct) - x.green_count) })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
