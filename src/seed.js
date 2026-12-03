require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool, uid, hashPassword } = require('./db');
const { setupFirstAdmin } = require('./setup-admin');
const {
  HARYANA_CONSTITUENCIES,
  MASTER_POSTS,
  MASTER_CELLS,
  MASTER_CATEGORIES
} = require('./haryana-master');

async function seedAll() {
  await setupFirstAdmin();

  const stateRes = await pool.query(`SELECT id FROM states WHERE name = 'Haryana'`);
  const haryanaId = stateRes.rows[0].id;

  // 1. Seed all 22 Districts & 90 Constituencies of Haryana
  console.log('Seeding 22 Haryana districts & 90 constituencies...');
  const districtIds = new Map();
  for (const c of HARYANA_CONSTITUENCIES) {
    if (!districtIds.has(c.district)) {
      const dRes = await pool.query(
        `INSERT INTO districts (state_id, name) VALUES ($1, $2)
         ON CONFLICT (state_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
        [haryanaId, c.district]
      );
      districtIds.set(c.district, dRes.rows[0].id);
    }
    await pool.query(
      `INSERT INTO constituencies (district_id, ac_no, name) VALUES ($1, $2, $3)
       ON CONFLICT (district_id, name) DO UPDATE SET ac_no = EXCLUDED.ac_no`,
      [districtIds.get(c.district), c.acNo, c.name]
    );
  }

  // 2. Seed Master Posts (with rank)
  console.log('Seeding Master Posts, Cells, Categories & Castes...');
  for (const [level, posts] of Object.entries(MASTER_POSTS)) {
    for (let i = 0; i < posts.length; i++) {
      await pool.query(
        `INSERT INTO master_posts (level, name, rank) VALUES ($1, $2, $3)
         ON CONFLICT (level, name) DO UPDATE SET rank = EXCLUDED.rank`,
        [level, posts[i], i + 1]
      );
    }
  }

  // 3. Seed Master Cells
  for (const cell of MASTER_CELLS) {
    await pool.query(
      `INSERT INTO master_cells (name) VALUES ($1) ON CONFLICT (name) DO NOTHING`,
      [cell]
    );
  }

  // 4. Seed Master Categories & Castes
  for (const [catName, castes] of Object.entries(MASTER_CATEGORIES)) {
    const cRes = await pool.query(
      `INSERT INTO master_categories (name) VALUES ($1)
       ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
      [catName]
    );
    const catId = cRes.rows[0].id;
    for (const caste of castes) {
      await pool.query(
        `INSERT INTO master_castes (category_id, name) VALUES ($1, $2)
         ON CONFLICT (category_id, name) DO NOTHING`,
        [catId, caste]
      );
    }
  }

  // 5. Seed Fatehabad Zones, Villages, Booths, Workers from extracted real material
  const extDir = path.join(__dirname, '..', 'data', 'extracted');
  const boothsFile = path.join(extDir, 'fatehabad_booths.json');
  const workersFile = path.join(extDir, 'fatehabad_workers.json');

  const fatDistId = districtIds.get('Fatehabad');
  const fatConstRes = await pool.query(
    `SELECT id FROM constituencies WHERE district_id = $1 AND name = 'Fatehabad'`,
    [fatDistId]
  );
  const fatConstId = fatConstRes.rows[0].id;

  const zoneIdMap = new Map();
  const villageIdMap = new Map();
  const boothIdMap = new Map();

  if (fs.existsSync(boothsFile)) {
    const boothsSeed = JSON.parse(fs.readFileSync(boothsFile, 'utf8'));
    console.log(`Seeding ${boothsSeed.length} Fatehabad booths, zones & villages...`);

    // Zones
    const zonePrabhari = new Map();
    for (const b of boothsSeed) {
      const z = (b.zone || '').trim();
      if (z && (!zonePrabhari.has(z) || (!zonePrabhari.get(z) && b.zoneIncharge))) {
        zonePrabhari.set(z, (b.zoneIncharge || '').trim());
      }
    }
    for (const [zName, prabhari] of zonePrabhari.entries()) {
      const zRes = await pool.query(
        `INSERT INTO zones (constituency_id, name, prabhari_name) VALUES ($1, $2, $3)
         ON CONFLICT (constituency_id, name) DO UPDATE SET prabhari_name = COALESCE(NULLIF(EXCLUDED.prabhari_name,''), zones.prabhari_name)
         RETURNING id`,
        [fatConstId, zName, prabhari]
      );
      zoneIdMap.set(zName, zRes.rows[0].id);
    }

    // Villages
    const vilZone = new Map();
    for (const b of boothsSeed) {
      const v = (b.village || '').trim();
      const z = (b.zone || '').trim();
      if (v && (!vilZone.has(v) || (!vilZone.get(v) && z))) {
        vilZone.set(v, z);
      }
    }
    for (const [vName, zName] of vilZone.entries()) {
      const zId = zName ? zoneIdMap.get(zName) || null : null;
      const vRes = await pool.query(
        `INSERT INTO villages (constituency_id, zone_id, name) VALUES ($1, $2, $3)
         ON CONFLICT (constituency_id, name) DO UPDATE SET zone_id = COALESCE(EXCLUDED.zone_id, villages.zone_id)
         RETURNING id`,
        [fatConstId, zId, vName]
      );
      villageIdMap.set(vName, vRes.rows[0].id);
    }

    // Booths
    for (const b of boothsSeed) {
      const vId = villageIdMap.get((b.village || '').trim()) || null;
      const zId = zoneIdMap.get((b.zone || '').trim()) || null;
      const tv = b.extractedVoters || b.totalVoters || 0;
      const gc = Math.max(b.extractedGreen || 0, b.reportGreen || 0);
      const bRes = await pool.query(
        `INSERT INTO booths (constituency_id, village_id, zone_id, booth_no, booth_name, total_voters, green_count, hh_target, booth_incharge, mobile)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (constituency_id, booth_no) DO UPDATE
         SET village_id = EXCLUDED.village_id, zone_id = EXCLUDED.zone_id, booth_name = EXCLUDED.booth_name,
             total_voters = GREATEST(booths.total_voters, EXCLUDED.total_voters),
             green_count = GREATEST(booths.green_count, EXCLUDED.green_count),
             booth_incharge = COALESCE(NULLIF(EXCLUDED.booth_incharge,''), booths.booth_incharge),
             mobile = COALESCE(NULLIF(EXCLUDED.mobile,''), booths.mobile)
         RETURNING id`,
        [fatConstId, vId, zId, b.boothNo, b.boothName || b.village, tv, gc, b.hhTarget || 72, b.boothIncharge || '', b.mobile || '']
      );
      boothIdMap.set(b.boothNo, { id: bRes.rows[0].id, villageId: vId, zoneId: zId, village: b.village });
    }
  }

  // 6. Seed People (Office Bearers + Workers) from extracted Fatehabad workers
  if (fs.existsSync(workersFile)) {
    const workersSeed = JSON.parse(fs.readFileSync(workersFile, 'utf8'));
    const existingPeople = await pool.query(`SELECT COUNT(*)::int AS c FROM people`);
    if (existingPeople.rows[0].c === 0) {
      console.log(`Seeding ${workersSeed.length} Fatehabad Karyakartas / Office Bearers...`);
      const inchargePostRes = await pool.query(`SELECT id, rank FROM master_posts WHERE level = 'Booth' AND name = 'Incharge' LIMIT 1`);
      const inchargePost = inchargePostRes.rows[0] || { id: null, rank: 1 };
      const zonePrabhariPostRes = await pool.query(`SELECT id, rank FROM master_posts WHERE level = 'Zone' AND name = 'Zone Prabhari' LIMIT 1`);
      const zonePrabhariPost = zonePrabhariPostRes.rows[0] || { id: null, rank: 4 };

      // Also add Zone Prabharis as Office Bearers
      const zoneRows = await pool.query(`SELECT id, name, prabhari_name FROM zones WHERE constituency_id = $1 AND prabhari_name <> ''`, [fatConstId]);
      let seq = 1001;
      for (const z of zoneRows.rows) {
        const pid = uid('per');
        await pool.query(
          `INSERT INTO people (
            id, member_code, person_type, state_id, district_id, constituency_id, zone_id,
            name, gender, post_level, post_id, post_name, post_rank,
            address, city, remarks, consent_given, consent_status, created_by_name
          ) VALUES ($1,$2,'office_bearer',$3,$4,$5,$6,$7,'Male','Zone',$8,'Zone Prabhari',$9,$10,'Fatehabad','Zone Prabhari from Final Report',FALSE,'pending','System Seed')
          ON CONFLICT DO NOTHING`,
          [pid, `INLD-FTB-${seq++}`, haryanaId, fatDistId, fatConstId, z.id, z.prabhari_name, zonePrabhariPost.id, zonePrabhariPost.rank, `${z.name}, Fatehabad, Haryana`]
        );
      }

      for (const w of workersSeed) {
        const bInfo = w.boothNo ? boothIdMap.get(Number(w.boothNo)) : null;
        const isOB = Boolean(w.role && w.role.toLowerCase().includes('incharge'));
        const pid = uid('per');
        const mob = w.mobile || null;
        try {
          await pool.query(
            `INSERT INTO people (
              id, member_code, person_type, state_id, district_id, constituency_id, zone_id, village_id, booth_id,
              name, mobile, whatsapp, gender, post_level, post_id, post_name, post_rank,
              address, city, remarks, consent_given, consent_status, created_by_name
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'Male',$13,$14,$15,$16,$17,'Fatehabad',$18,FALSE,'pending','System Seed')`,
            [
              pid,
              `INLD-FTB-${seq++}`,
              isOB ? 'office_bearer' : 'worker',
              haryanaId, fatDistId, fatConstId,
              bInfo ? bInfo.zoneId : null,
              bInfo ? bInfo.villageId : null,
              bInfo ? bInfo.id : null,
              w.name,
              mob,
              mob || '',
              isOB ? 'Booth' : '',
              isOB ? inchargePost.id : null,
              isOB ? 'Incharge' : '',
              isOB ? inchargePost.rank : 999,
              `${bInfo ? bInfo.village : w.village || 'Fatehabad'}, Fatehabad, Haryana`,
              w.remarks || ''
            ]
          );
        } catch (err) {
          // Ignore duplicate mobile collisions cleanly
          if (err.code !== '23505') console.error('Worker insert err:', err.message);
        }
      }
    }
  }

  // 7. Seed sample role users (District, Constituency, Zone, Booth, Cell) if not existing
  const shehriZoneId = zoneIdMap.get('FATEHABAD SHEHRI') || null;
  const booth6 = boothIdMap.get(6);
  const womenCellRes = await pool.query(`SELECT id FROM master_cells WHERE name = 'Women Cell' LIMIT 1`);
  const womenCellId = womenCellRes.rows[0]?.id || null;

  const sampleUsers = [
    {
      username: 'fatehabad_district',
      pass: 'District@2026',
      name: 'Fatehabad District President',
      mobile: '9812000002',
      role: 'district_admin',
      districtId: fatDistId
    },
    {
      username: 'fatehabad_const',
      pass: 'Const@2026',
      name: 'Fatehabad Constituency Admin',
      mobile: '9812000003',
      role: 'constituency_admin',
      districtId: fatDistId,
      constituencyId: fatConstId
    },
    {
      username: 'shehri_zone',
      pass: 'Zone@2026',
      name: 'Ramesh Arora (Zone Admin)',
      mobile: '9812420225',
      role: 'zone_admin',
      districtId: fatDistId,
      constituencyId: fatConstId,
      zoneId: shehriZoneId
    },
    {
      username: 'fatehabad_b006',
      pass: 'Booth@2026',
      name: 'Suman Lata (Booth 6 Admin)',
      mobile: '9416112954',
      role: 'booth_admin',
      districtId: fatDistId,
      constituencyId: fatConstId,
      zoneId: booth6?.zoneId || null,
      boothId: booth6?.id || null
    },
    {
      username: 'women_cell',
      pass: 'Cell@2026',
      name: 'Women Cell President',
      mobile: '9812000006',
      role: 'cell_admin',
      cellId: womenCellId
    }
  ];

  for (const u of sampleUsers) {
    await pool.query(
      `INSERT INTO users (
        id, username, password_hash, name, mobile, role_key, state_id, district_id, constituency_id, zone_id, booth_id, cell_id,
        status, must_change_password, mobile_verified, created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'active',FALSE,TRUE,'seed')
      ON CONFLICT (username) DO NOTHING`,
      [
        uid('usr'), u.username, hashPassword(u.pass), u.name, u.mobile, u.role,
        haryanaId, u.districtId || null, u.constituencyId || null, u.zoneId || null, u.boothId || null, u.cellId || null
      ]
    );
  }

  // 8. Seed initial Campaign Tasks if none exist
  const taskCnt = await pool.query(`SELECT COUNT(*)::int AS c FROM campaign_tasks`);
  if (taskCnt.rows[0].c === 0 && booth6) {
    const b1 = boothIdMap.get(1);
    const b7 = boothIdMap.get(7);
    await pool.query(
      `INSERT INTO campaign_tasks (id, title, details, constituency_id, zone_id, booth_id, booth_no, assignee_name, start_date, due_date, status, created_by_name)
       VALUES
         ($1, 'Complete 38% Green Marking Target (478 supporters)', 'Door-to-door verification and green marking in Swami Nagar Booth 6.', $4, $5, $6, 6, 'Suman Lata', CURRENT_DATE, CURRENT_DATE + INTERVAL '10 days', 'In Progress', 'Fatehabad Constituency Admin'),
         ($2, 'Distribute printed voter field list & start booth marking', 'Deliver Booth 1 Khanpur printed field list with 339 supporter target.', $4, NULL, $7, 1, 'Khanpur Booth Team', CURRENT_DATE - INTERVAL '5 days', CURRENT_DATE - INTERVAL '1 day', 'Pending', 'Fatehabad Constituency Admin'),
         ($3, 'Verify Booth 7 Green Supporters & Mobile Numbers', 'Cross-check 224 green marked voters in Swami Nagar Booth 7.', $4, NULL, $8, 7, 'Kaval Jeet Bitta', CURRENT_DATE - INTERVAL '10 days', CURRENT_DATE + INTERVAL '2 days', 'Done', 'Fatehabad Constituency Admin')`,
      [uid('tsk'), uid('tsk'), uid('tsk'), fatConstId, booth6.zoneId, booth6.id, b1?.id || null, b7?.id || null]
    );
  }

  console.log('Master structure, Fatehabad booths, workers, roles & sample tasks seeded successfully!');
}

if (require.main === module) {
  seedAll()
    .then(() => pool.end())
    .catch(err => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}

module.exports = { seedAll };
