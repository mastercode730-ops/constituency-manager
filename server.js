const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const { db, uid, hashPassword, initDatabase } = require('./src/db');

initDatabase();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Serve static frontend files
app.use(express.static(path.join(__dirname, 'public')));

// Helper to get current authenticated user from Bearer token
function getAuthUser(req) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : (req.query.token || '');
  if (!token) return null;
  const session = db.prepare('SELECT userId FROM sessions WHERE token = ?').get(token);
  if (!session) return null;
  return db.prepare('SELECT id, username, name, role, assignedZone, assignedBooth, mobile, createdAt FROM users WHERE id = ?').get(session.userId);
}

function requireAuth(req, res, next) {
  const user = getAuthUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

// Helper: recalculate dynamic green counts per booth from voters table vs static booth.green
function getBoothsWithLiveCounts() {
  const booths = db.prepare('SELECT * FROM booths ORDER BY boothNo ASC').all();
  const voterCounts = db.prepare(`
    SELECT boothNo,
           COUNT(*) as importedVoters,
           SUM(CASE WHEN green = 1 THEN 1 ELSE 0 END) as liveGreen
    FROM voters
    GROUP BY boothNo
  `).all();

  const countMap = new Map();
  voterCounts.forEach(vc => countMap.set(vc.boothNo, vc));

  return booths.map(b => {
    const vc = countMap.get(b.boothNo);
    const hasImported = vc && vc.importedVoters > 0;
    const effectiveGreen = hasImported ? Math.max(vc.liveGreen, b.green || 0) : (b.green || 0);
    return {
      ...b,
      importedVoters: vc ? vc.importedVoters : 0,
      liveGreen: vc ? vc.liveGreen : 0,
      green: effectiveGreen
    };
  });
}

/* ============================= AUTH ENDPOINTS ============================= */
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }
  const user = db.prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?)').get(username.trim());
  if (!user || user.passwordHash !== hashPassword(password)) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, userId, createdAt) VALUES (?, ?, ?)').run(token, user.id, Date.now());

  const { passwordHash, ...safeUser } = user;
  res.json({ token, user: safeUser });
});

app.post('/api/auth/logout', (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in' });
  res.json({ user });
});

/* ============================= USERS MANAGEMENT ============================= */
app.get('/api/users', requireAuth, requireAdmin, (req, res) => {
  const users = db.prepare('SELECT id, username, name, role, assignedZone, assignedBooth, mobile, createdAt FROM users ORDER BY createdAt ASC').all();
  res.json({ users });
});

app.post('/api/users', requireAuth, requireAdmin, (req, res) => {
  const { username, password, name, role, assignedZone, assignedBooth, mobile } = req.body || {};
  if (!username || !password || !name) {
    return res.status(400).json({ error: 'Username, password, and name are required' });
  }
  const exists = db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)').get(username.trim());
  if (exists) {
    return res.status(400).json({ error: 'Username already exists' });
  }
  const id = uid('usr');
  db.prepare(`
    INSERT INTO users (id, username, passwordHash, name, role, assignedZone, assignedBooth, mobile)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    username.trim(),
    hashPassword(password),
    name.trim(),
    role || 'booth_worker',
    assignedZone || '',
    assignedBooth ? Number(assignedBooth) : null,
    (mobile || '').trim()
  );
  const created = db.prepare('SELECT id, username, name, role, assignedZone, assignedBooth, mobile, createdAt FROM users WHERE id = ?').get(id);
  res.json({ user: created });
});

app.put('/api/users/:id', requireAuth, requireAdmin, (req, res) => {
  const { id } = req.params;
  const { username, password, name, role, assignedZone, assignedBooth, mobile } = req.body || {};
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'User not found' });

  const newPassHash = password && password.trim() ? hashPassword(password.trim()) : existing.passwordHash;
  db.prepare(`
    UPDATE users
    SET username = ?, passwordHash = ?, name = ?, role = ?, assignedZone = ?, assignedBooth = ?, mobile = ?
    WHERE id = ?
  `).run(
    (username || existing.username).trim(),
    newPassHash,
    (name || existing.name).trim(),
    role || existing.role,
    assignedZone !== undefined ? assignedZone : existing.assignedZone,
    assignedBooth ? Number(assignedBooth) : null,
    mobile !== undefined ? mobile.trim() : existing.mobile,
    id
  );
  const updated = db.prepare('SELECT id, username, name, role, assignedZone, assignedBooth, mobile, createdAt FROM users WHERE id = ?').get(id);
  res.json({ user: updated });
});

app.delete('/api/users/:id', requireAuth, requireAdmin, (req, res) => {
  const { id } = req.params;
  if (id === req.user.id) {
    return res.status(400).json({ error: 'Cannot delete your own active account' });
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ ok: true });
});

/* ============================= BOOTSTRAP / FULL STATE ============================= */
app.get('/api/bootstrap', requireAuth, (req, res) => {
  const metaRows = db.prepare('SELECT key, value FROM meta').all();
  const meta = { state: 'Haryana', district: 'Fatehabad', constituency: 'Fatehabad', constNo: '40' };
  metaRows.forEach(r => { meta[r.key] = r.value; });

  const zones = db.prepare('SELECT * FROM zones ORDER BY name ASC').all();
  const villages = db.prepare('SELECT * FROM villages ORDER BY name ASC').all();
  const booths = getBoothsWithLiveCounts();
  const workers = db.prepare('SELECT * FROM workers ORDER BY COALESCE(boothNo, 9999) ASC, name ASC').all();
  const campaign = db.prepare('SELECT * FROM campaign_tasks ORDER BY due ASC, title ASC').all();
  const mapRows = db.prepare('SELECT key, title, imageData FROM maps').all();

  const maps = { constituency: null, villages: {} };
  mapRows.forEach(m => {
    if (m.key === 'constituency') {
      maps.constituency = m.imageData;
    } else if (m.key.startsWith('village:')) {
      maps.villages[m.title] = m.imageData;
    }
  });

  const voterSummary = db.prepare(`
    SELECT COUNT(*) as totalImported,
           SUM(CASE WHEN green = 1 THEN 1 ELSE 0 END) as totalGreenVoters
    FROM voters
  `).get();

  res.json({
    meta,
    zones,
    villages,
    booths,
    workers,
    campaign,
    maps,
    voterSummary: {
      totalImported: voterSummary.totalImported || 0,
      totalGreenVoters: voterSummary.totalGreenVoters || 0
    }
  });
});

/* ============================= META ENDPOINTS ============================= */
app.put('/api/meta', requireAuth, (req, res) => {
  const { state, district, constituency, constNo } = req.body || {};
  const upsert = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
  if (state !== undefined) upsert.run('state', String(state).trim());
  if (district !== undefined) upsert.run('district', String(district).trim());
  if (constituency !== undefined) upsert.run('constituency', String(constituency).trim());
  if (constNo !== undefined) upsert.run('constNo', String(constNo).trim());

  const metaRows = db.prepare('SELECT key, value FROM meta').all();
  const meta = {};
  metaRows.forEach(r => { meta[r.key] = r.value; });
  res.json({ meta });
});

/* ============================= ZONES ENDPOINTS ============================= */
app.post('/api/zones', requireAuth, (req, res) => {
  const { name, parbhari, mobile } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: 'Zone name is required' });
  const cleanName = name.trim();
  const existing = db.prepare('SELECT id FROM zones WHERE LOWER(name) = LOWER(?)').get(cleanName);
  if (existing) return res.status(400).json({ error: 'Zone with this name already exists' });

  const id = uid('zone');
  db.prepare('INSERT INTO zones (id, name, parbhari, mobile) VALUES (?, ?, ?, ?)').run(
    id, cleanName, (parbhari || '').trim(), (mobile || '').trim()
  );
  res.json({ zone: db.prepare('SELECT * FROM zones WHERE id = ?').get(id) });
});

app.put('/api/zones/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  const { name, parbhari, mobile } = req.body || {};
  const z = db.prepare('SELECT * FROM zones WHERE id = ?').get(id);
  if (!z) return res.status(404).json({ error: 'Zone not found' });

  const newName = (name || z.name).trim();
  db.exec('BEGIN TRANSACTION;');
  try {
    db.prepare('UPDATE zones SET name = ?, parbhari = ?, mobile = ? WHERE id = ?').run(
      newName,
      parbhari !== undefined ? parbhari.trim() : z.parbhari,
      mobile !== undefined ? mobile.trim() : z.mobile,
      id
    );
    if (newName !== z.name) {
      db.prepare('UPDATE villages SET zone = ? WHERE zone = ?').run(newName, z.name);
      db.prepare('UPDATE booths SET zone = ? WHERE zone = ?').run(newName, z.name);
      db.prepare('UPDATE workers SET zone = ? WHERE zone = ?').run(newName, z.name);
      db.prepare('UPDATE campaign_tasks SET zone = ? WHERE zone = ?').run(newName, z.name);
    }
    db.exec('COMMIT;');
  } catch (e) {
    db.exec('ROLLBACK;');
    return res.status(400).json({ error: e.message });
  }
  res.json({ zone: db.prepare('SELECT * FROM zones WHERE id = ?').get(id) });
});

app.delete('/api/zones/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  const z = db.prepare('SELECT * FROM zones WHERE id = ?').get(id);
  if (!z) return res.status(404).json({ error: 'Zone not found' });

  db.exec('BEGIN TRANSACTION;');
  try {
    db.prepare("UPDATE villages SET zone = '' WHERE zone = ?").run(z.name);
    db.prepare("UPDATE booths SET zone = '' WHERE zone = ?").run(z.name);
    db.prepare("UPDATE workers SET zone = '' WHERE zone = ?").run(z.name);
    db.prepare('DELETE FROM zones WHERE id = ?').run(id);
    db.exec('COMMIT;');
  } catch (e) {
    db.exec('ROLLBACK;');
    return res.status(500).json({ error: e.message });
  }
  res.json({ ok: true });
});

/* ============================= VILLAGES ENDPOINTS ============================= */
app.post('/api/villages', requireAuth, (req, res) => {
  const { name, zone } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: 'Village name is required' });
  const cleanName = name.trim();
  const existing = db.prepare('SELECT id FROM villages WHERE LOWER(name) = LOWER(?)').get(cleanName);
  if (existing) return res.status(400).json({ error: 'Village already exists' });

  const id = uid('vil');
  db.prepare('INSERT INTO villages (id, name, zone) VALUES (?, ?, ?)').run(id, cleanName, (zone || '').trim());
  if (zone) {
    db.prepare('UPDATE booths SET zone = ? WHERE village = ?').run(zone.trim(), cleanName);
  }
  res.json({ village: db.prepare('SELECT * FROM villages WHERE id = ?').get(id) });
});

app.put('/api/villages/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  const { name, zone } = req.body || {};
  const v = db.prepare('SELECT * FROM villages WHERE id = ?').get(id);
  if (!v) return res.status(404).json({ error: 'Village not found' });

  const newName = (name || v.name).trim();
  const newZone = zone !== undefined ? zone.trim() : v.zone;

  db.exec('BEGIN TRANSACTION;');
  try {
    db.prepare('UPDATE villages SET name = ?, zone = ? WHERE id = ?').run(newName, newZone, id);
    db.prepare('UPDATE booths SET village = ?, zone = ? WHERE village = ?').run(newName, newZone, v.name);
    db.prepare('UPDATE workers SET village = ?, zone = ? WHERE village = ?').run(newName, newZone, v.name);
    db.exec('COMMIT;');
  } catch (e) {
    db.exec('ROLLBACK;');
    return res.status(400).json({ error: e.message });
  }
  res.json({ village: db.prepare('SELECT * FROM villages WHERE id = ?').get(id) });
});

app.delete('/api/villages/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  db.prepare('DELETE FROM villages WHERE id = ?').run(id);
  res.json({ ok: true });
});

/* ============================= BOOTHS ENDPOINTS ============================= */
app.post('/api/booths', requireAuth, (req, res) => {
  const { boothNo, village, zone, totalVoters, hhTarget, green, boothIncharge, zoneIncharge, mobile } = req.body || {};
  const bNo = Number(boothNo);
  if (!bNo || !village) return res.status(400).json({ error: 'Booth number and village are required' });

  const exists = db.prepare('SELECT id FROM booths WHERE boothNo = ?').get(bNo);
  if (exists) return res.status(400).json({ error: `Booth ${bNo} already exists` });

  const vil = db.prepare('SELECT * FROM villages WHERE name = ?').get(village.trim());
  const resolvedZone = zone !== undefined && zone !== '' ? zone.trim() : (vil ? vil.zone : '');
  if (!vil) {
    db.prepare('INSERT OR IGNORE INTO villages (id, name, zone) VALUES (?, ?, ?)').run(uid('vil'), village.trim(), resolvedZone);
  }

  const tv = Number(totalVoters) || 0;
  const poll70 = Math.round(tv * 0.7 * 10) / 10;
  const target38 = Math.round(tv * 0.38 * 10) / 10;
  const id = uid('bth');

  db.prepare(`
    INSERT INTO booths (
      id, boothNo, village, zone, totalVoters, poll70, target38, hhTarget, green, zoneIncharge, boothIncharge, mobile
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, bNo, village.trim(), resolvedZone, tv, poll70, target38,
    Number(hhTarget) || 72, Number(green) || 0,
    (zoneIncharge || '').trim(), (boothIncharge || '').trim(), String(mobile || '').trim()
  );

  res.json({ booth: db.prepare('SELECT * FROM booths WHERE id = ?').get(id) });
});

app.put('/api/booths/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM booths WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Booth not found' });

  const bNo = req.body.boothNo ? Number(req.body.boothNo) : existing.boothNo;
  const village = req.body.village ? req.body.village.trim() : existing.village;
  const vil = db.prepare('SELECT * FROM villages WHERE name = ?').get(village);
  const zone = req.body.zone !== undefined ? req.body.zone.trim() : (vil ? vil.zone : existing.zone);
  const tv = req.body.totalVoters !== undefined ? Number(req.body.totalVoters) : existing.totalVoters;
  const poll70 = Math.round(tv * 0.7 * 10) / 10;
  const target38 = Math.round(tv * 0.38 * 10) / 10;
  const hhTarget = req.body.hhTarget !== undefined ? Number(req.body.hhTarget) : existing.hhTarget;
  const green = req.body.green !== undefined ? Number(req.body.green) : existing.green;
  const boothIncharge = req.body.boothIncharge !== undefined ? req.body.boothIncharge.trim() : existing.boothIncharge;
  const zoneIncharge = req.body.zoneIncharge !== undefined ? req.body.zoneIncharge.trim() : existing.zoneIncharge;
  const mobile = req.body.mobile !== undefined ? String(req.body.mobile).trim() : existing.mobile;

  db.prepare(`
    UPDATE booths
    SET boothNo = ?, village = ?, zone = ?, totalVoters = ?, poll70 = ?, target38 = ?,
        hhTarget = ?, green = ?, zoneIncharge = ?, boothIncharge = ?, mobile = ?
    WHERE id = ?
  `).run(bNo, village, zone, tv, poll70, target38, hhTarget, green, zoneIncharge, boothIncharge, mobile, id);

  res.json({ booth: db.prepare('SELECT * FROM booths WHERE id = ?').get(id) });
});

app.delete('/api/booths/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  const b = db.prepare('SELECT * FROM booths WHERE id = ?').get(id);
  if (!b) return res.status(404).json({ error: 'Booth not found' });

  db.exec('BEGIN TRANSACTION;');
  try {
    db.prepare('DELETE FROM voters WHERE boothNo = ?').run(b.boothNo);
    db.prepare('DELETE FROM booths WHERE id = ?').run(id);
    db.exec('COMMIT;');
  } catch (e) {
    db.exec('ROLLBACK;');
    return res.status(500).json({ error: e.message });
  }
  res.json({ ok: true });
});

app.post('/api/booths/bulk-import', requireAuth, (req, res) => {
  const { rows } = req.body || {};
  if (!Array.isArray(rows) || !rows.length) {
    return res.status(400).json({ error: 'No booth rows provided' });
  }

  let upserted = 0;
  db.exec('BEGIN TRANSACTION;');
  try {
    const findBooth = db.prepare('SELECT id FROM booths WHERE boothNo = ?');
    const insertBooth = db.prepare(`
      INSERT INTO booths (id, boothNo, village, zone, totalVoters, poll70, target38, hhTarget, green, zoneIncharge, boothIncharge, mobile)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const updateBooth = db.prepare(`
      UPDATE booths SET village = ?, zone = ?, totalVoters = ?, poll70 = ?, target38 = ?, hhTarget = ?, green = ?, zoneIncharge = ?, boothIncharge = ?, mobile = ?
      WHERE boothNo = ?
    `);
    const insertVillage = db.prepare('INSERT OR IGNORE INTO villages (id, name, zone) VALUES (?, ?, ?)');
    const insertZone = db.prepare('INSERT OR IGNORE INTO zones (id, name, parbhari, mobile) VALUES (?, ?, ?, ?)');

    rows.forEach(r => {
      const bNo = Number(r.boothNo);
      const village = String(r.village || '').trim();
      if (!bNo || !village) return;
      const zone = String(r.zone || '').trim();
      const tv = Number(r.totalVoters) || 0;
      const poll70 = Math.round(tv * 0.7 * 10) / 10;
      const target38 = Math.round(tv * 0.38 * 10) / 10;
      const hhTarget = Number(r.hhTarget) || 72;
      const green = Number(r.green) || 0;
      const zoneIncharge = String(r.zoneIncharge || '').trim();
      const boothIncharge = String(r.boothIncharge || '').trim();
      const mobile = String(r.mobile || '').trim();

      if (zone) insertZone.run(uid('zone'), zone, zoneIncharge, '');
      insertVillage.run(uid('vil'), village, zone);

      const ex = findBooth.get(bNo);
      if (ex) {
        updateBooth.run(village, zone, tv, poll70, target38, hhTarget, green, zoneIncharge, boothIncharge, mobile, bNo);
      } else {
        insertBooth.run(uid('bth'), bNo, village, zone, tv, poll70, target38, hhTarget, green, zoneIncharge, boothIncharge, mobile);
      }
      upserted++;
    });
    db.exec('COMMIT;');
  } catch (e) {
    db.exec('ROLLBACK;');
    return res.status(500).json({ error: e.message });
  }
  res.json({ upserted });
});

/* ============================= VOTERS ENDPOINTS ============================= */
app.get('/api/voters', requireAuth, (req, res) => {
  const {
    boothNo,
    village,
    gender,
    minAge,
    maxAge,
    greenOnly,
    q,
    page = 1,
    pageSize = 50,
    all = 'false'
  } = req.query;

  const conditions = [];
  const params = [];

  if (boothNo) {
    conditions.push('boothNo = ?');
    params.push(Number(boothNo));
  }
  if (village) {
    conditions.push('LOWER(village) LIKE LOWER(?)');
    params.push(`%${village.trim()}%`);
  }
  if (gender) {
    if (gender === 'Male') {
      conditions.push("(LOWER(gender) = 'male' OR gender = 'पुरुष' OR LOWER(gender) = 'm')");
    } else if (gender === 'Female') {
      conditions.push("(LOWER(gender) = 'female' OR gender = 'महिला' OR LOWER(gender) = 'f')");
    } else {
      conditions.push('LOWER(gender) = LOWER(?)');
      params.push(gender.trim());
    }
  }
  if (minAge) {
    conditions.push('age >= ?');
    params.push(Number(minAge));
  }
  if (maxAge) {
    conditions.push('age <= ?');
    params.push(Number(maxAge));
  }
  if (greenOnly === 'true' || greenOnly === '1') {
    conditions.push('green = 1');
  }
  if (q && q.trim()) {
    const term = `%${q.trim()}%`;
    conditions.push('(LOWER(nameEn) LIKE LOWER(?) OR nameHi LIKE ? OR LOWER(fatherEn) LIKE LOWER(?) OR fatherHi LIKE ? OR LOWER(voterId) LIKE LOWER(?) OR LOWER(houseNo) LIKE LOWER(?) OR mobile LIKE ?)');
    params.push(term, term, term, term, term, term, term);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  // KPIs for current booth/filter context (without greenOnly/q so KPIs show total vs green in selection)
  const kpiConds = [];
  const kpiParams = [];
  if (boothNo) { kpiConds.push('boothNo = ?'); kpiParams.push(Number(boothNo)); }
  if (village) { kpiConds.push('LOWER(village) LIKE LOWER(?)'); kpiParams.push(`%${village.trim()}%`); }
  const kpiWhere = kpiConds.length ? `WHERE ${kpiConds.join(' AND ')}` : '';
  const kpiStats = db.prepare(`
    SELECT COUNT(*) as contextTotal,
           SUM(CASE WHEN green = 1 THEN 1 ELSE 0 END) as contextGreen
    FROM voters ${kpiWhere}
  `).get(...kpiParams);

  const countRow = db.prepare(`SELECT COUNT(*) as total FROM voters ${whereClause}`).get(...params);
  const total = countRow ? countRow.total : 0;

  if (all === 'true') {
    const rows = db.prepare(`SELECT * FROM voters ${whereClause} ORDER BY boothNo ASC, COALESCE(sno, 999999) ASC`).all(...params);
    return res.json({
      voters: rows.map(v => ({ ...v, green: !!v.green })),
      total,
      contextTotal: kpiStats.contextTotal || 0,
      contextGreen: kpiStats.contextGreen || 0
    });
  }

  const p = Math.max(1, Number(page) || 1);
  const ps = Math.min(500, Math.max(10, Number(pageSize) || 50));
  const offset = (p - 1) * ps;

  const rows = db.prepare(`
    SELECT * FROM voters ${whereClause}
    ORDER BY boothNo ASC, COALESCE(sno, 999999) ASC
    LIMIT ? OFFSET ?
  `).all(...params, ps, offset);

  res.json({
    voters: rows.map(v => ({ ...v, green: !!v.green })),
    total,
    page: p,
    pageSize: ps,
    pages: Math.max(1, Math.ceil(total / ps)),
    contextTotal: kpiStats.contextTotal || 0,
    contextGreen: kpiStats.contextGreen || 0
  });
});

app.post('/api/voters', requireAuth, (req, res) => {
  const { boothNo, sno, nameEn, nameHi, fatherEn, fatherHi, age, gender, houseNo, village, voterId, mobile, green } = req.body || {};
  const bNo = Number(boothNo);
  if (!bNo) return res.status(400).json({ error: 'Booth number is required' });

  const booth = db.prepare('SELECT * FROM booths WHERE boothNo = ?').get(bNo);
  const resolvedVillage = (village || (booth ? booth.village : '')).trim();
  const nextSno = sno ? Number(sno) : ((db.prepare('SELECT MAX(sno) as m FROM voters WHERE boothNo = ?').get(bNo).m || 0) + 1);
  const id = uid('vtr');

  db.prepare(`
    INSERT INTO voters (
      id, sno, boothNo, nameEn, nameHi, fatherEn, fatherHi, age, gender, houseNo, village, voterId, pollingBooth, mobile, green
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, nextSno, bNo,
    (nameEn || '').trim(), (nameHi || '').trim(),
    (fatherEn || '').trim(), (fatherHi || '').trim(),
    age ? Number(age) : null, (gender || '').trim(),
    String(houseNo ?? '').trim(), resolvedVillage,
    (voterId || '').trim(), resolvedVillage,
    String(mobile || '').trim(), green ? 1 : 0
  );

  const created = db.prepare('SELECT * FROM voters WHERE id = ?').get(id);
  res.json({ voter: { ...created, green: !!created.green } });
});

app.put('/api/voters/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  const ex = db.prepare('SELECT * FROM voters WHERE id = ?').get(id);
  if (!ex) return res.status(404).json({ error: 'Voter not found' });

  const bNo = req.body.boothNo !== undefined ? Number(req.body.boothNo) : ex.boothNo;
  const sno = req.body.sno !== undefined ? Number(req.body.sno) : ex.sno;
  const nameEn = req.body.nameEn !== undefined ? req.body.nameEn.trim() : ex.nameEn;
  const nameHi = req.body.nameHi !== undefined ? req.body.nameHi.trim() : ex.nameHi;
  const fatherEn = req.body.fatherEn !== undefined ? req.body.fatherEn.trim() : ex.fatherEn;
  const fatherHi = req.body.fatherHi !== undefined ? req.body.fatherHi.trim() : ex.fatherHi;
  const age = req.body.age !== undefined ? (req.body.age ? Number(req.body.age) : null) : ex.age;
  const gender = req.body.gender !== undefined ? req.body.gender.trim() : ex.gender;
  const houseNo = req.body.houseNo !== undefined ? String(req.body.houseNo).trim() : ex.houseNo;
  const village = req.body.village !== undefined ? req.body.village.trim() : ex.village;
  const voterId = req.body.voterId !== undefined ? req.body.voterId.trim() : ex.voterId;
  const mobile = req.body.mobile !== undefined ? String(req.body.mobile).trim() : ex.mobile;
  const green = req.body.green !== undefined ? (req.body.green ? 1 : 0) : ex.green;

  db.prepare(`
    UPDATE voters
    SET sno = ?, boothNo = ?, nameEn = ?, nameHi = ?, fatherEn = ?, fatherHi = ?,
        age = ?, gender = ?, houseNo = ?, village = ?, voterId = ?, mobile = ?, green = ?
    WHERE id = ?
  `).run(sno, bNo, nameEn, nameHi, fatherEn, fatherHi, age, gender, houseNo, village, voterId, mobile, green, id);

  const updated = db.prepare('SELECT * FROM voters WHERE id = ?').get(id);
  res.json({ voter: { ...updated, green: !!updated.green } });
});

app.patch('/api/voters/:id/green', requireAuth, (req, res) => {
  const { id } = req.params;
  const ex = db.prepare('SELECT * FROM voters WHERE id = ?').get(id);
  if (!ex) return res.status(404).json({ error: 'Voter not found' });

  const newGreen = req.body.green !== undefined ? (req.body.green ? 1 : 0) : (ex.green ? 0 : 1);
  db.prepare('UPDATE voters SET green = ? WHERE id = ?').run(newGreen, id);
  res.json({ id, boothNo: ex.boothNo, green: !!newGreen });
});

app.post('/api/voters/bulk-green', requireAuth, (req, res) => {
  const { ids, green } = req.body || {};
  if (!Array.isArray(ids) || !ids.length) {
    return res.status(400).json({ error: 'No voter IDs selected' });
  }
  const val = green ? 1 : 0;
  const stmt = db.prepare('UPDATE voters SET green = ? WHERE id = ?');
  db.exec('BEGIN TRANSACTION;');
  try {
    ids.forEach(id => stmt.run(val, id));
    db.exec('COMMIT;');
  } catch (e) {
    db.exec('ROLLBACK;');
    return res.status(500).json({ error: e.message });
  }
  res.json({ updated: ids.length, green: !!val });
});

app.post('/api/voters/bulk-delete', requireAuth, (req, res) => {
  const { ids } = req.body || {};
  if (!Array.isArray(ids) || !ids.length) {
    return res.status(400).json({ error: 'No voter IDs selected' });
  }
  const stmt = db.prepare('DELETE FROM voters WHERE id = ?');
  db.exec('BEGIN TRANSACTION;');
  try {
    ids.forEach(id => stmt.run(id));
    db.exec('COMMIT;');
  } catch (e) {
    db.exec('ROLLBACK;');
    return res.status(500).json({ error: e.message });
  }
  res.json({ deleted: ids.length });
});

app.delete('/api/voters/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM voters WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/voters/bulk-import', requireAuth, (req, res) => {
  const { voters } = req.body || {};
  if (!Array.isArray(voters) || !voters.length) {
    return res.status(400).json({ error: 'No voters provided for import' });
  }

  let added = 0;
  db.exec('BEGIN TRANSACTION;');
  try {
    const insertVoter = db.prepare(`
      INSERT INTO voters (
        id, sno, boothNo, nameEn, nameHi, fatherEn, fatherHi, age, gender, houseNo, village, voterId, pollingBooth, mobile, green
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const maxSnoStmt = db.prepare('SELECT COALESCE(MAX(sno), 0) as m FROM voters WHERE boothNo = ?');
    const boothVillageStmt = db.prepare('SELECT village FROM booths WHERE boothNo = ?');
    const snoCounter = new Map();
    const villageCache = new Map();

    voters.forEach(v => {
      const bNo = Number(v.boothNo);
      if (!bNo) return;
      if (!snoCounter.has(bNo)) {
        snoCounter.set(bNo, maxSnoStmt.get(bNo).m);
      }
      if (!villageCache.has(bNo)) {
        const bRow = boothVillageStmt.get(bNo);
        villageCache.set(bNo, bRow ? bRow.village : '');
      }
      const nextSno = v.sno ? Number(v.sno) : (snoCounter.get(bNo) + 1);
      snoCounter.set(bNo, Math.max(snoCounter.get(bNo), nextSno));

      const vil = String(v.village || villageCache.get(bNo) || '').trim();
      insertVoter.run(
        uid('vtr'),
        nextSno,
        bNo,
        String(v.nameEn || '').trim(),
        String(v.nameHi || '').trim(),
        String(v.fatherEn || '').trim(),
        String(v.fatherHi || '').trim(),
        v.age ? Number(v.age) : null,
        String(v.gender || '').trim(),
        String(v.houseNo ?? '').trim(),
        vil,
        String(v.voterId || '').trim(),
        vil,
        String(v.mobile || '').trim(),
        v.green ? 1 : 0
      );
      added++;
    });

    db.exec('COMMIT;');
  } catch (e) {
    db.exec('ROLLBACK;');
    return res.status(500).json({ error: e.message });
  }

  res.json({ added });
});

/* ============================= WORKERS ENDPOINTS ============================= */
app.post('/api/workers', requireAuth, (req, res) => {
  const { name, role, boothNo, mobile, remarks, photo } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: 'Worker name is required' });

  const bNo = boothNo ? Number(boothNo) : null;
  const b = bNo ? db.prepare('SELECT * FROM booths WHERE boothNo = ?').get(bNo) : null;
  const id = uid('wrk');

  db.prepare(`
    INSERT INTO workers (id, name, mobile, boothNo, village, zone, role, remarks, photo)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    name.trim(),
    String(mobile || '').trim(),
    bNo,
    b ? b.village : (req.body.village || ''),
    b ? b.zone : (req.body.zone || ''),
    (role || 'Booth Karyakarta').trim(),
    (remarks || '').trim(),
    photo || null
  );

  res.json({ worker: db.prepare('SELECT * FROM workers WHERE id = ?').get(id) });
});

app.put('/api/workers/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  const ex = db.prepare('SELECT * FROM workers WHERE id = ?').get(id);
  if (!ex) return res.status(404).json({ error: 'Worker not found' });

  const name = req.body.name !== undefined ? req.body.name.trim() : ex.name;
  const role = req.body.role !== undefined ? req.body.role.trim() : ex.role;
  const bNo = req.body.boothNo !== undefined ? (req.body.boothNo ? Number(req.body.boothNo) : null) : ex.boothNo;
  const b = bNo ? db.prepare('SELECT * FROM booths WHERE boothNo = ?').get(bNo) : null;
  const village = b ? b.village : (req.body.village !== undefined ? req.body.village : ex.village);
  const zone = b ? b.zone : (req.body.zone !== undefined ? req.body.zone : ex.zone);
  const mobile = req.body.mobile !== undefined ? String(req.body.mobile).trim() : ex.mobile;
  const remarks = req.body.remarks !== undefined ? String(req.body.remarks).trim() : ex.remarks;
  const photo = req.body.photo !== undefined ? req.body.photo : ex.photo;

  db.prepare(`
    UPDATE workers
    SET name = ?, role = ?, boothNo = ?, village = ?, zone = ?, mobile = ?, remarks = ?, photo = ?
    WHERE id = ?
  `).run(name, role, bNo, village, zone, mobile, remarks, photo, id);

  res.json({ worker: db.prepare('SELECT * FROM workers WHERE id = ?').get(id) });
});

app.delete('/api/workers/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM workers WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/workers/bulk-import', requireAuth, (req, res) => {
  const { rows } = req.body || {};
  if (!Array.isArray(rows) || !rows.length) {
    return res.status(400).json({ error: 'No worker rows provided' });
  }
  let added = 0;
  db.exec('BEGIN TRANSACTION;');
  try {
    const insertWorker = db.prepare(`
      INSERT INTO workers (id, name, mobile, boothNo, village, zone, role, remarks, photo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const findBooth = db.prepare('SELECT village, zone FROM booths WHERE boothNo = ?');

    rows.forEach(r => {
      const name = String(r.name || '').trim();
      if (!name) return;
      const bNo = r.boothNo ? Number(r.boothNo) : null;
      const b = bNo ? findBooth.get(bNo) : null;
      insertWorker.run(
        uid('wrk'),
        name,
        String(r.mobile || '').trim(),
        bNo,
        b ? b.village : String(r.village || '').trim(),
        b ? b.zone : String(r.zone || '').trim(),
        String(r.role || 'Booth Karyakarta').trim(),
        String(r.remarks || '').trim(),
        null
      );
      added++;
    });
    db.exec('COMMIT;');
  } catch (e) {
    db.exec('ROLLBACK;');
    return res.status(500).json({ error: e.message });
  }
  res.json({ added });
});

/* ============================= CAMPAIGN TASKS ENDPOINTS ============================= */
app.post('/api/campaign', requireAuth, (req, res) => {
  const { title, boothNo, zone, assignee, due, status, notes } = req.body || {};
  if (!title || !title.trim()) return res.status(400).json({ error: 'Task title is required' });

  const id = uid('task');
  db.prepare(`
    INSERT INTO campaign_tasks (id, title, boothNo, zone, assignee, due, status, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    title.trim(),
    boothNo ? Number(boothNo) : null,
    (zone || '').trim(),
    (assignee || '').trim(),
    (due || '').trim(),
    status || 'Pending',
    (notes || '').trim()
  );
  res.json({ task: db.prepare('SELECT * FROM campaign_tasks WHERE id = ?').get(id) });
});

app.put('/api/campaign/:id', requireAuth, (req, res) => {
  const { id } = req.params;
  const ex = db.prepare('SELECT * FROM campaign_tasks WHERE id = ?').get(id);
  if (!ex) return res.status(404).json({ error: 'Task not found' });

  db.prepare(`
    UPDATE campaign_tasks
    SET title = ?, boothNo = ?, zone = ?, assignee = ?, due = ?, status = ?, notes = ?
    WHERE id = ?
  `).run(
    req.body.title !== undefined ? req.body.title.trim() : ex.title,
    req.body.boothNo !== undefined ? (req.body.boothNo ? Number(req.body.boothNo) : null) : ex.boothNo,
    req.body.zone !== undefined ? req.body.zone.trim() : ex.zone,
    req.body.assignee !== undefined ? req.body.assignee.trim() : ex.assignee,
    req.body.due !== undefined ? req.body.due.trim() : ex.due,
    req.body.status !== undefined ? req.body.status : ex.status,
    req.body.notes !== undefined ? req.body.notes.trim() : ex.notes,
    id
  );
  res.json({ task: db.prepare('SELECT * FROM campaign_tasks WHERE id = ?').get(id) });
});

app.delete('/api/campaign/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM campaign_tasks WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

/* ============================= MAPS ENDPOINTS ============================= */
app.post('/api/maps', requireAuth, (req, res) => {
  const { type, village, imageData } = req.body || {};
  if (!imageData) return res.status(400).json({ error: 'Image data is required' });

  if (type === 'constituency') {
    db.prepare('INSERT OR REPLACE INTO maps (key, title, imageData) VALUES (?, ?, ?)').run('constituency', 'Constituency', imageData);
  } else if (type === 'village' && village) {
    db.prepare('INSERT OR REPLACE INTO maps (key, title, imageData) VALUES (?, ?, ?)').run(`village:${village}`, village, imageData);
  } else {
    return res.status(400).json({ error: 'Invalid map type or missing village name' });
  }
  res.json({ ok: true });
});

app.delete('/api/maps', requireAuth, (req, res) => {
  const { key } = req.query;
  if (!key) return res.status(400).json({ error: 'Map key required' });
  db.prepare('DELETE FROM maps WHERE key = ?').run(key);
  res.json({ ok: true });
});

// Fallback to index.html for SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Constituency Manager — Fatehabad running at http://localhost:${PORT}`);
});
