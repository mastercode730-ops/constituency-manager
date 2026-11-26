const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { extractSeedFromHtml } = require('./extract-seed');

const dataDir = path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, 'constituency.db');
const db = new DatabaseSync(dbPath);

// Enable WAL mode for high concurrency and performance
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function uid(prefix = 'id') {
  return prefix + '_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
}

function hashPassword(password) {
  return crypto.createHash('sha256').update(password + '_cm_salt_2026').digest('hex');
}

function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      passwordHash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin', -- 'admin', 'zone_parbhari', 'booth_worker'
      assignedZone TEXT DEFAULT '',
      assignedBooth INTEGER DEFAULT NULL,
      mobile TEXT DEFAULT '',
      createdAt TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS zones (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      parbhari TEXT DEFAULT '',
      mobile TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS villages (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      zone TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS booths (
      id TEXT PRIMARY KEY,
      boothNo INTEGER UNIQUE NOT NULL,
      village TEXT NOT NULL,
      zone TEXT DEFAULT '',
      totalVoters INTEGER DEFAULT 0,
      poll70 REAL DEFAULT 0,
      target38 REAL DEFAULT 0,
      hhTarget INTEGER DEFAULT 72,
      green INTEGER DEFAULT 0,
      zoneIncharge TEXT DEFAULT '',
      boothIncharge TEXT DEFAULT '',
      mobile TEXT DEFAULT '',
      mapImage TEXT DEFAULT NULL
    );

    CREATE TABLE IF NOT EXISTS workers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mobile TEXT DEFAULT '',
      boothNo INTEGER DEFAULT NULL,
      village TEXT DEFAULT '',
      zone TEXT DEFAULT '',
      role TEXT DEFAULT 'Booth Karyakarta',
      remarks TEXT DEFAULT '',
      photo TEXT DEFAULT NULL
    );

    CREATE TABLE IF NOT EXISTS voters (
      id TEXT PRIMARY KEY,
      sno INTEGER DEFAULT NULL,
      boothNo INTEGER NOT NULL,
      nameEn TEXT DEFAULT '',
      nameHi TEXT DEFAULT '',
      fatherEn TEXT DEFAULT '',
      fatherHi TEXT DEFAULT '',
      age INTEGER DEFAULT NULL,
      gender TEXT DEFAULT '',
      houseNo TEXT DEFAULT '',
      village TEXT DEFAULT '',
      voterId TEXT DEFAULT '',
      pollingBooth TEXT DEFAULT '',
      mobile TEXT DEFAULT '',
      green INTEGER DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_voters_booth ON voters(boothNo);
    CREATE INDEX IF NOT EXISTS idx_voters_green ON voters(boothNo, green);
    CREATE INDEX IF NOT EXISTS idx_voters_voterId ON voters(voterId);

    CREATE TABLE IF NOT EXISTS campaign_tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      boothNo INTEGER DEFAULT NULL,
      zone TEXT DEFAULT '',
      assignee TEXT DEFAULT '',
      due TEXT DEFAULT '',
      status TEXT DEFAULT 'Pending',
      notes TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS maps (
      key TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      imageData TEXT NOT NULL
    );
  `);

  seedIfEmpty();
}

function seedIfEmpty() {
  const boothCount = db.prepare('SELECT COUNT(*) as c FROM booths').get().c;
  const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;

  if (userCount === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (id, username, passwordHash, name, role, assignedZone, assignedBooth, mobile)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertUser.run(uid('usr'), 'admin', hashPassword('admin123'), 'Chief Election Admin', 'admin', '', null, '9812000000');
    insertUser.run(uid('usr'), 'ramesh', hashPassword('zone123'), 'Ramesh Arora (Zone Parbhari)', 'zone_parbhari', 'FATEHABAD SHEHRI', null, '9812420225');
    insertUser.run(uid('usr'), 'booth1', hashPassword('booth123'), 'Khanpur Booth Worker', 'booth_worker', '', 1, '9416112954');
    console.log('Seeded default users: admin / admin123, ramesh / zone123, booth1 / booth123');
  }

  if (boothCount > 0) {
    return;
  }

  console.log('Seeding database from Fatehabad HTML dataset...');
  const { booths: boothsSeed, workers: workersSeed, voters: votersSeed } = extractSeedFromHtml();

  db.exec('BEGIN TRANSACTION;');
  try {
    // 1. Meta
    const upsertMeta = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
    upsertMeta.run('state', 'Haryana');
    upsertMeta.run('district', 'Fatehabad');
    upsertMeta.run('constituency', 'Fatehabad');
    upsertMeta.run('constNo', '40');

    // 2. Zones
    const zoneMap = new Map();
    boothsSeed.forEach(b => {
      const zname = (b.zone || '').trim();
      if (zname && !zoneMap.has(zname)) {
        zoneMap.set(zname, {
          id: uid('zone'),
          name: zname,
          parbhari: (b.zoneIncharge || '').trim(),
          mobile: ''
        });
      } else if (zname && zoneMap.has(zname) && !zoneMap.get(zname).parbhari && b.zoneIncharge) {
        zoneMap.get(zname).parbhari = b.zoneIncharge.trim();
      }
    });

    const insertZone = db.prepare('INSERT OR IGNORE INTO zones (id, name, parbhari, mobile) VALUES (?, ?, ?, ?)');
    for (const z of zoneMap.values()) {
      insertZone.run(z.id, z.name, z.parbhari, z.mobile);
    }

    // 3. Villages
    const villageMap = new Map();
    boothsSeed.forEach(b => {
      const vname = (b.village || '').trim();
      if (vname && !villageMap.has(vname)) {
        villageMap.set(vname, {
          id: uid('vil'),
          name: vname,
          zone: (b.zone || '').trim()
        });
      } else if (vname && villageMap.has(vname) && !villageMap.get(vname).zone && b.zone) {
        villageMap.get(vname).zone = b.zone.trim();
      }
    });

    const insertVillage = db.prepare('INSERT OR IGNORE INTO villages (id, name, zone) VALUES (?, ?, ?)');
    for (const v of villageMap.values()) {
      insertVillage.run(v.id, v.name, v.zone);
    }

    // 4. Booths
    const insertBooth = db.prepare(`
      INSERT OR REPLACE INTO booths (
        id, boothNo, village, zone, totalVoters, poll70, target38, hhTarget, green, zoneIncharge, boothIncharge, mobile, mapImage
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const boothLookup = new Map();
    boothsSeed.forEach(b => {
      const bObj = {
        id: uid('bth'),
        boothNo: Number(b.boothNo),
        village: (b.village || '').trim(),
        zone: (b.zone || '').trim(),
        totalVoters: Number(b.totalVoters) || 0,
        poll70: Number(b.poll70) || Math.round((Number(b.totalVoters) || 0) * 0.7 * 10) / 10,
        target38: Number(b.target38) || Math.round((Number(b.totalVoters) || 0) * 0.38 * 10) / 10,
        hhTarget: Number(b.hhTarget) || 72,
        green: typeof b.green === 'number' ? b.green : 0,
        zoneIncharge: (b.zoneIncharge || '').trim(),
        boothIncharge: (b.boothIncharge || '').trim(),
        mobile: String(b.mobile || '').trim()
      };
      boothLookup.set(bObj.boothNo, bObj);
      insertBooth.run(
        bObj.id, bObj.boothNo, bObj.village, bObj.zone,
        bObj.totalVoters, bObj.poll70, bObj.target38, bObj.hhTarget,
        bObj.green, bObj.zoneIncharge, bObj.boothIncharge, bObj.mobile, null
      );
    });

    // 5. Workers
    const insertWorker = db.prepare(`
      INSERT INTO workers (id, name, mobile, boothNo, village, zone, role, remarks, photo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    workersSeed.forEach(w => {
      const b = boothLookup.get(Number(w.boothNo));
      insertWorker.run(
        uid('wrk'),
        (w.name || '').trim(),
        String(w.mobile || '').trim(),
        w.boothNo ? Number(w.boothNo) : null,
        b ? b.village : '',
        b ? b.zone : '',
        w.role || 'Booth Karyakarta',
        (w.remarks || '').trim(),
        null
      );
    });

    // 6. Voters
    const insertVoter = db.prepare(`
      INSERT INTO voters (
        id, sno, boothNo, nameEn, nameHi, fatherEn, fatherHi, age, gender, houseNo, village, voterId, pollingBooth, mobile, green
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    votersSeed.forEach(v => {
      insertVoter.run(
        uid('vtr'),
        v.sno ? Number(v.sno) : null,
        Number(v.boothNo),
        (v.nameEn || '').trim(),
        (v.nameHi || '').trim(),
        (v.fatherEn || '').trim(),
        (v.fatherHi || '').trim(),
        v.age ? Number(v.age) : null,
        (v.gender || '').trim(),
        String(v.houseNo ?? '').trim(),
        (v.village || '').trim(),
        (v.voterId || '').trim(),
        (v.pollingBooth || '').trim(),
        String(v.mobile || '').trim(),
        v.green ? 1 : 0
      );
    });

    // 7. Sample Campaign Tasks
    const insertTask = db.prepare(`
      INSERT INTO campaign_tasks (id, title, boothNo, zone, assignee, due, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertTask.run(uid('task'), 'Door-to-door voter list distribution & verification', 1, '', 'CHAND SINGH', '2026-12-05', 'In Progress', 'Cover all households in Khanpur');
    insertTask.run(uid('task'), 'Booth committee verification & WhatsApp group setup', 6, 'FATEHABAD SHEHRI', 'RAMESH ARORA', '2026-12-10', 'Pending', 'Verify booth agents');
    insertTask.run(uid('task'), 'Green voter slip printing for Bhattukalan Zone', 130, 'BHATTUKALAN', 'MADAM SANTOSH MACHRA', '2026-12-01', 'Done', 'Completed 331 green markings');

    db.exec('COMMIT;');
    console.log('Database seeded successfully!');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('Error seeding database:', err);
    throw err;
  }
}

module.exports = {
  db,
  uid,
  hashPassword,
  initDatabase,
  seedIfEmpty
};
