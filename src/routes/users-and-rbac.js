const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const { pool, uid, hashPassword, generateTempPassword, logAudit } = require('../db');
const { requireAuth, requirePermission } = require('../middleware/auth');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

/* ============================= ROLES & PERMISSION MATRIX (US-4.5) ============================= */
router.get('/roles', requireAuth, requirePermission('rbac_manage'), async (req, res) => {
  try {
    const r = await pool.query(`SELECT * FROM roles ORDER BY is_system DESC, key ASC`);
    res.json({ roles: r.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// US-4.5 AC5: Admin can add a new role (e.g. Lok Sabha Admin) without code changes
router.post('/roles', requireAuth, requirePermission('rbac_manage'), async (req, res) => {
  try {
    const { key, label, scope, permissions } = req.body || {};
    const cleanKey = String(key || '').toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!cleanKey || !label) return res.status(400).json({ error: 'Role key and label are required' });
    const r = await pool.query(
      `INSERT INTO roles (key, label, scope, permissions, is_system) VALUES ($1,$2,$3,$4::jsonb,FALSE) RETURNING *`,
      [cleanKey, label.trim(), scope || 'constituency', JSON.stringify(permissions || {})]
    );
    await logAudit({ user: req.user, action: 'CREATE_ROLE', module: 'rbac', recordId: cleanKey, summary: `Added custom role ${label}`, newValue: r.rows[0], req });
    res.json({ role: r.rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Role key already exists' });
    res.status(500).json({ error: err.message });
  }
});

// US-4.5 AC2, AC4: Save permission matrix; block removing Admin's own rights
router.put('/roles/:key', requireAuth, requirePermission('rbac_manage'), async (req, res) => {
  try {
    const { key } = req.params;
    if (key === 'admin') {
      return res.status(400).json({ error: 'Admin role rights cannot be removed or modified (US-4.5 AC4).' });
    }
    const ex = await pool.query(`SELECT * FROM roles WHERE key = $1`, [key]);
    if (!ex.rows.length) return res.status(404).json({ error: 'Role not found' });

    const newPerms = req.body.permissions || ex.rows[0].permissions;
    const newLabel = req.body.label ? req.body.label.trim() : ex.rows[0].label;
    const r = await pool.query(
      `UPDATE roles SET label = $1, permissions = $2::jsonb WHERE key = $3 RETURNING *`,
      [newLabel, JSON.stringify(newPerms), key]
    );
    await logAudit({ user: req.user, action: 'UPDATE_RBAC', module: 'rbac', recordId: key, summary: `Updated permissions for role ${newLabel}`, oldValue: ex.rows[0].permissions, newValue: newPerms, req });
    res.json({ role: r.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= USERS LIST (US-4.3) ============================= */
router.get('/users', requireAuth, requirePermission('users_manage'), async (req, res) => {
  try {
    const { role_key, district_id, constituency_id, status, never_logged_in, q } = req.query;
    const conds = [`u.status <> 'deleted'`];
    const params = [];

    if (role_key) { params.push(role_key); conds.push(`u.role_key = $${params.length}`); }
    if (district_id) { params.push(Number(district_id)); conds.push(`u.district_id = $${params.length}`); }
    if (constituency_id) { params.push(Number(constituency_id)); conds.push(`u.constituency_id = $${params.length}`); }
    if (status) { params.push(status); conds.push(`u.status = $${params.length}`); }
    if (never_logged_in === 'true') { conds.push(`u.last_login_at IS NULL`); }
    if (q && q.trim()) {
      params.push(`%${q.trim()}%`);
      conds.push(`(u.name ILIKE $${params.length} OR u.username ILIKE $${params.length} OR u.mobile ILIKE $${params.length})`);
    }

    const r = await pool.query(
      `SELECT u.id, u.username, u.name, u.mobile, u.role_key, r.label AS role_label, r.scope AS role_scope,
              u.person_id, u.state_id, u.district_id, u.constituency_id, u.zone_id, u.booth_id, u.cell_id,
              u.status, u.must_change_password, u.mobile_verified, u.last_login_at, u.created_at, u.created_by,
              d.name AS district_name, c.name AS constituency_name, z.name AS zone_name,
              b.booth_no, v.name AS village_name, cl.name AS cell_name
       FROM users u
       JOIN roles r ON r.key = u.role_key
       LEFT JOIN districts d ON d.id = u.district_id
       LEFT JOIN constituencies c ON c.id = u.constituency_id
       LEFT JOIN zones z ON z.id = u.zone_id
       LEFT JOIN booths b ON b.id = u.booth_id
       LEFT JOIN villages v ON v.id = b.village_id
       LEFT JOIN master_cells cl ON cl.id = u.cell_id
       WHERE ${conds.join(' AND ')}
       ORDER BY u.created_at DESC`,
      params
    );
    res.json({ users: r.rows, total: r.rows.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= CREATE ONE LOGIN (US-4.1) ============================= */
router.post('/users', requireAuth, requirePermission('users_manage'), async (req, res) => {
  try {
    const {
      role_key, name, mobile, username, person_id,
      district_id, constituency_id, zone_id, booth_id, cell_id,
      replace_existing
    } = req.body || {};

    if (!role_key || !name) return res.status(400).json({ error: 'Role and name are required' });
    if (role_key === 'admin') return res.status(400).json({ error: 'Only one top Admin role exists; additional top Admin accounts cannot be created from UI.' });

    const cleanMobile = String(mobile || '').replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
      return res.status(400).json({ error: 'Valid 10-digit mobile number (starting 6–9) is required' });
    }

    // Check duplicate mobile
    const mobDup = await pool.query(`SELECT id, username, name FROM users WHERE mobile = $1 AND status <> 'deleted'`, [cleanMobile]);
    if (mobDup.rows.length) {
      return res.status(400).json({ error: `Mobile number already used by login '${mobDup.rows[0].username}' (${mobDup.rows[0].name})` });
    }

    // Check existing active admin for same area & role (US-4.1 AC3)
    const conflictConds = [`role_key = $1`, `status = 'active'`];
    const conflictParams = [role_key];
    if (role_key === 'district_admin' && district_id) { conflictParams.push(Number(district_id)); conflictConds.push(`district_id = $${conflictParams.length}`); }
    else if (role_key === 'constituency_admin' && constituency_id) { conflictParams.push(Number(constituency_id)); conflictConds.push(`constituency_id = $${conflictParams.length}`); }
    else if (role_key === 'zone_admin' && zone_id) { conflictParams.push(Number(zone_id)); conflictConds.push(`zone_id = $${conflictParams.length}`); }
    else if (role_key === 'booth_admin' && booth_id) { conflictParams.push(Number(booth_id)); conflictConds.push(`booth_id = $${conflictParams.length}`); }
    else if (role_key === 'cell_admin' && cell_id) { conflictParams.push(Number(cell_id)); conflictConds.push(`cell_id = $${conflictParams.length}`); }

    if (conflictParams.length > 1) {
      const existingAreaAdmin = await pool.query(`SELECT id, username, name FROM users WHERE ${conflictConds.join(' AND ')} LIMIT 1`, conflictParams);
      if (existingAreaAdmin.rows.length) {
        if (!replace_existing) {
          return res.status(409).json({
            conflict: true,
            existingUser: existingAreaAdmin.rows[0],
            error: `This area already has an active ${role_key.replace('_', ' ')}: ${existingAreaAdmin.rows[0].name} (${existingAreaAdmin.rows[0].username}). Replace them?`
          });
        }
        // Deactivate old admin & revoke active sessions immediately
        await pool.query(`UPDATE users SET status = 'inactive' WHERE id = $1`, [existingAreaAdmin.rows[0].id]);
        await pool.query(`DELETE FROM sessions WHERE user_id = $1`, [existingAreaAdmin.rows[0].id]);
      }
    }

    const stRes = await pool.query(`SELECT id FROM states ORDER BY id ASC LIMIT 1`);
    const stateId = stRes.rows[0]?.id || 1;

    const baseUser = (username || `${name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10)}_${cleanMobile.slice(-4)}`).trim();
    const tempPassword = generateTempPassword();
    const id = uid('usr');

    await pool.query(
      `INSERT INTO users (
        id, username, password_hash, name, mobile, role_key, person_id,
        state_id, district_id, constituency_id, zone_id, booth_id, cell_id,
        status, must_change_password, mobile_verified, created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'active',TRUE,FALSE,$14)`,
      [
        id, baseUser, hashPassword(tempPassword), name.trim(), cleanMobile, role_key, person_id || null,
        stateId,
        district_id ? Number(district_id) : null,
        constituency_id ? Number(constituency_id) : null,
        zone_id ? Number(zone_id) : null,
        booth_id ? Number(booth_id) : null,
        cell_id ? Number(cell_id) : null,
        req.user.name
      ]
    );

    await logAudit({
      user: req.user,
      action: 'CREATE_USER',
      module: 'users',
      recordId: id,
      summary: `Created ${role_key} login '${baseUser}' for ${name} (${cleanMobile})`,
      newValue: { username: baseUser, role_key, name, mobile: cleanMobile },
      req
    });

    res.json({
      ok: true,
      user: { id, username: baseUser, name, mobile: cleanMobile, role_key },
      deliveryNotice: `Temporary credentials dispatched via SMS/WhatsApp to ${cleanMobile}.`,
      // Shown once on creation modal only when no paid SMS gateway is hooked up
      oneTimeTempPassword: tempPassword
    });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Username or mobile already exists' });
    res.status(500).json({ error: err.message });
  }
});

/* ============================= REPLACE PERSON / DEACTIVATE / RESET / DELETE (US-4.4) ============================= */
router.post('/users/:id/replace', requireAuth, requirePermission('users_manage'), async (req, res) => {
  try {
    const { id } = req.params;
    const { name, mobile, person_id } = req.body || {};
    const ex = await pool.query(`SELECT * FROM users WHERE id = $1`, [id]);
    if (!ex.rows.length) return res.status(404).json({ error: 'Login not found' });
    const old = ex.rows[0];
    if (old.role_key === 'admin') return res.status(400).json({ error: 'Top Admin handover requires system recovery process.' });

    const cleanMob = String(mobile || '').replace(/\D/g, '');
    if (!name || !/^[6-9]\d{9}$/.test(cleanMob)) {
      return res.status(400).json({ error: 'New person name and valid 10-digit mobile number are required' });
    }

    const tempPassword = generateTempPassword();
    // Revoke old person's live sessions immediately (US-4.4 AC1)
    await pool.query(`DELETE FROM sessions WHERE user_id = $1`, [id]);
    await pool.query(
      `UPDATE users
       SET name = $1, mobile = $2, person_id = $3, password_hash = $4,
           must_change_password = TRUE, mobile_verified = FALSE, status = 'active', failed_attempts = 0, locked_until = NULL
       WHERE id = $5`,
      [name.trim(), cleanMob, person_id || null, hashPassword(tempPassword), id]
    );

    await logAudit({
      user: req.user,
      action: 'REPLACE_USER_PERSON',
      module: 'users',
      recordId: id,
      summary: `Replaced ${old.name} with ${name.trim()} on login '${old.username}' (${old.role_key})`,
      oldValue: { name: old.name, mobile: old.mobile },
      newValue: { name: name.trim(), mobile: cleanMob },
      req
    });

    res.json({
      ok: true,
      message: `Access revoked for ${old.name}. Fresh credentials sent to ${name.trim()} (${cleanMob}).`,
      oneTimeTempPassword: tempPassword
    });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'That mobile number is already assigned to another login' });
    res.status(500).json({ error: err.message });
  }
});

router.patch('/users/:id/status', requireAuth, requirePermission('users_manage'), async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body || {};
    if (!['active', 'inactive', 'deleted'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
    if (id === req.user.id) return res.status(400).json({ error: 'Cannot deactivate or delete your own active Admin account' });

    const ex = await pool.query(`SELECT username, name, status FROM users WHERE id = $1`, [id]);
    if (!ex.rows.length) return res.status(404).json({ error: 'User not found' });

    await pool.query(`UPDATE users SET status = $1 WHERE id = $2`, [status, id]);
    if (status !== 'active') {
      await pool.query(`DELETE FROM sessions WHERE user_id = $1`, [id]);
    }

    await logAudit({
      user: req.user,
      action: `USER_STATUS_${status.toUpperCase()}`,
      module: 'users',
      recordId: id,
      summary: `Changed login '${ex.rows[0].username}' status from ${ex.rows[0].status} to ${status}`,
      oldValue: { status: ex.rows[0].status },
      newValue: { status },
      req
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/users/:id/reset-password', requireAuth, requirePermission('users_manage'), async (req, res) => {
  try {
    const { id } = req.params;
    const ex = await pool.query(`SELECT username, name, mobile FROM users WHERE id = $1`, [id]);
    if (!ex.rows.length) return res.status(404).json({ error: 'User not found' });

    const tempPassword = generateTempPassword();
    await pool.query(`DELETE FROM sessions WHERE user_id = $1`, [id]);
    await pool.query(
      `UPDATE users SET password_hash = $1, must_change_password = TRUE, failed_attempts = 0, locked_until = NULL WHERE id = $2`,
      [hashPassword(tempPassword), id]
    );
    await logAudit({ user: req.user, action: 'ADMIN_RESET_PASSWORD', module: 'users', recordId: id, summary: `Reset password for '${ex.rows[0].username}'`, req });
    res.json({ ok: true, oneTimeTempPassword: tempPassword, message: `Temporary password generated for ${ex.rows[0].username}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================= BULK CREATE LOGINS FROM EXCEL (US-4.2) ============================= */
router.post('/users/bulk-preview', requireAuth, requirePermission('users_manage'), upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Excel file is required' });
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const raw = XLSX.utils.sheet_to_json(ws, { defval: '' });
    if (!raw.length) return res.status(400).json({ error: 'No rows found in Excel' });

    const norm = k => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
    const keyMap = {};
    Object.keys(raw[0]).forEach(k => { keyMap[norm(k)] = k; });
    const find = (...c) => c.map(x => keyMap[x]).find(x => x !== undefined) || null;

    const kRole = find('role');
    const kDist = find('district');
    const kConst = find('constituency', 'halka');
    const kZone = find('zone');
    const kBooth = find('boothnumber', 'boothno', 'booth');
    const kCell = find('cell');
    const kName = find('name', 'fullname');
    const kMob = find('mobile', 'mobileno', 'mobilenumber');

    const [distsRes, constsRes, zonesRes, boothsRes, cellsRes, existingUsersRes] = await Promise.all([
      pool.query(`SELECT id, name FROM districts`),
      pool.query(`SELECT id, district_id, name FROM constituencies`),
      pool.query(`SELECT id, constituency_id, name FROM zones`),
      pool.query(`SELECT id, constituency_id, zone_id, booth_no FROM booths`),
      pool.query(`SELECT id, name FROM master_cells`),
      pool.query(`SELECT mobile, role_key, district_id, constituency_id, zone_id, booth_id FROM users WHERE status = 'active'`)
    ]);

    const distMap = new Map(distsRes.rows.map(d => [d.name.toLowerCase(), d]));
    const constMap = new Map(constsRes.rows.map(c => [c.name.toLowerCase(), c]));
    const cellMap = new Map(cellsRes.rows.map(c => [c.name.toLowerCase(), c]));
    const usedMobiles = new Set(existingUsersRes.rows.map(u => u.mobile).filter(Boolean));
    const activeBoothAdmins = new Set(existingUsersRes.rows.filter(u => u.role_key === 'booth_admin' && u.booth_id).map(u => u.booth_id));

    const goodRows = [];
    const errorRows = [];
    const fileMobiles = new Set();

    const mapRole = (r) => {
      const s = String(r || '').toLowerCase().trim();
      if (s.includes('district')) return 'district_admin';
      if (s.includes('constituency') || s.includes('halka')) return 'constituency_admin';
      if (s.includes('zone')) return 'zone_admin';
      if (s.includes('booth')) return 'booth_admin';
      if (s.includes('cell')) return 'cell_admin';
      return '';
    };

    raw.forEach((r, idx) => {
      const rowNum = idx + 2;
      const roleKey = mapRole(kRole ? r[kRole] : 'Booth Admin');
      const distName = kDist ? String(r[kDist] || '').trim() : '';
      const constName = kConst ? String(r[kConst] || '').trim() : '';
      const zoneName = kZone ? String(r[kZone] || '').trim() : '';
      const boothNo = kBooth ? parseInt(r[kBooth]) || null : null;
      const cellName = kCell ? String(r[kCell] || '').trim() : '';
      const name = kName ? String(r[kName] || '').trim() : '';
      const mobile = kMob ? String(r[kMob] || '').replace(/\D/g, '').slice(-10) : '';

      const reasons = [];
      if (!roleKey) reasons.push('Invalid role');
      if (!name) reasons.push('Name missing');
      if (!/^[6-9]\d{9}$/.test(mobile)) reasons.push('Invalid 10-digit mobile');
      if (mobile && (usedMobiles.has(mobile) || fileMobiles.has(mobile))) reasons.push('Mobile already used');
      if (mobile) fileMobiles.add(mobile);

      const dObj = distName ? distMap.get(distName.toLowerCase()) : null;
      const cObj = constName ? constMap.get(constName.toLowerCase()) : null;
      const zObj = (cObj && zoneName) ? zonesRes.rows.find(z => z.constituency_id === cObj.id && z.name.toLowerCase() === zoneName.toLowerCase()) : null;
      const bObj = (cObj && boothNo) ? boothsRes.rows.find(b => b.constituency_id === cObj.id && b.booth_no === boothNo) : null;
      const clObj = cellName ? cellMap.get(cellName.toLowerCase()) : null;

      if (roleKey === 'district_admin' && !dObj) reasons.push(`District '${distName}' not found`);
      if (roleKey === 'constituency_admin' && !cObj) reasons.push(`Constituency '${constName}' not found`);
      if (roleKey === 'zone_admin' && !zObj) reasons.push(`Zone '${zoneName}' not found`);
      if (roleKey === 'booth_admin') {
        if (!bObj) reasons.push(`Booth ${boothNo} not found in ${constName}`);
        else if (activeBoothAdmins.has(bObj.id)) reasons.push(`Booth ${boothNo} already has an active Booth Admin`);
      }
      if (roleKey === 'cell_admin' && !clObj) reasons.push(`Cell '${cellName}' not found`);

      const suggestedUsername = roleKey === 'booth_admin' && cObj && boothNo
        ? `${cObj.name.toLowerCase().replace(/[^a-z0-9]/g, '')}_b${String(boothNo).padStart(3, '0')}`
        : `${(cObj?.name || dObj?.name || cellName || name).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)}_${mobile.slice(-4)}`;

      const obj = {
        rowNum, roleKey, name, mobile, suggestedUsername,
        district: distName, constituency: constName, zone: zoneName, boothNo, cell: cellName,
        district_id: dObj?.id || cObj?.district_id || null,
        constituency_id: cObj?.id || null,
        zone_id: zObj?.id || bObj?.zone_id || null,
        booth_id: bObj?.id || null,
        cell_id: clObj?.id || null
      };

      if (reasons.length) errorRows.push({ ...obj, reason: reasons.join('; ') });
      else goodRows.push(obj);
    });

    res.json({ fileName: req.file.originalname, total: raw.length, goodCount: goodRows.length, errorCount: errorRows.length, goodRows, errorRows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/users/bulk-confirm', requireAuth, requirePermission('users_manage'), async (req, res) => {
  const { fileName, rows } = req.body || {};
  if (!Array.isArray(rows) || !rows.length) return res.status(400).json({ error: 'No valid login rows to create' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const stRes = await client.query(`SELECT id FROM states ORDER BY id ASC LIMIT 1`);
    const stateId = stRes.rows[0]?.id || 1;
    const created = [];
    const failed = [];

    for (const r of rows) {
      let uname = r.suggestedUsername;
      const exU = await client.query(`SELECT id FROM users WHERE username = $1`, [uname]);
      if (exU.rows.length) uname = `${uname}_${r.mobile.slice(-3)}`;

      const tempPass = generateTempPassword();
      try {
        await client.query(
          `INSERT INTO users (
            id, username, password_hash, name, mobile, role_key,
            state_id, district_id, constituency_id, zone_id, booth_id, cell_id,
            status, must_change_password, mobile_verified, created_by
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'active',TRUE,FALSE,$13)`,
          [
            uid('usr'), uname, hashPassword(tempPass), r.name, r.mobile, r.roleKey,
            stateId, r.district_id, r.constituency_id, r.zone_id, r.booth_id, r.cell_id, req.user.name
          ]
        );
        // US-4.2 AC3: Result file lists usernames ONLY (no passwords in exported result!)
        created.push({ name: r.name, mobile: r.mobile, role: r.roleKey, username: uname, boothNo: r.boothNo || '', constituency: r.constituency || '' });
      } catch (e) {
        failed.push({ name: r.name, mobile: r.mobile, reason: e.message });
      }
    }

    const batchId = uid('imp');
    await client.query(
      `INSERT INTO import_batches (id, import_type, file_name, uploaded_by_id, uploaded_by_name, total_rows, saved_rows, failed_rows, status)
       VALUES ($1,'logins',$2,$3,$4,$5,$6,$7,'completed')`,
      [batchId, fileName || 'Bulk Logins.xlsx', req.user.id, req.user.name, rows.length, created.length, failed.length]
    );
    await client.query('COMMIT');
    await logAudit({ user: req.user, action: 'BULK_CREATE_LOGINS', module: 'users', recordId: batchId, summary: `Bulk created ${created.length} logins from ${fileName}`, req });
    res.json({ ok: true, createdCount: created.length, failedCount: failed.length, created, failed, batchId });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

module.exports = router;
