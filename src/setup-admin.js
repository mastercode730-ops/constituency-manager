// US-1.1: Create the first and only top Admin account during deployment (idempotent setup script)
require('dotenv').config();
const { pool, uid, hashPassword, initSchema, logAudit } = require('./db');
const { DEFAULT_ROLE_PERMISSIONS } = require('./haryana-master');

async function setupFirstAdmin() {
  await initSchema();

  // Save Party Org Settings & Fixed Target Settings (US-1.1 AC4 & US-2.4)
  await pool.query(
    `INSERT INTO app_settings (key, value) VALUES
      ('org', $1::jsonb),
      ('targets', $2::jsonb)
     ON CONFLICT (key) DO NOTHING`,
    [
      JSON.stringify({
        partyName: 'Indian National Lok Dal',
        portalName: 'INLD One Portal',
        shortName: 'INLD',
        state: 'Haryana'
      }),
      JSON.stringify({
        turnoutPct: 70,
        targetPct: 38,
        formula: 'total',
        locked: true
      })
    ]
  );

  // Ensure State = Haryana
  const stRes = await pool.query(
    `INSERT INTO states (name) VALUES ('Haryana') ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`
  );
  const haryanaId = stRes.rows[0].id;

  // Seed default RBAC roles
  for (const [key, cfg] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
    const { label, scope, ...perms } = cfg;
    await pool.query(
      `INSERT INTO roles (key, label, scope, permissions, is_system)
       VALUES ($1, $2, $3, $4::jsonb, TRUE)
       ON CONFLICT (key) DO NOTHING`,
      [key, label, scope, JSON.stringify(perms)]
    );
  }

  // US-1.1 AC3: If an Admin already exists, do NOT create a second Admin
  const existingAdmin = await pool.query(`SELECT id, username FROM users WHERE role_key = 'admin' LIMIT 1`);
  if (existingAdmin.rows.length > 0) {
    console.log(`Admin already exists (${existingAdmin.rows[0].username}). Skipping duplicate creation.`);
    return existingAdmin.rows[0];
  }

  const adminUsername = process.env.ADMIN_USERNAME || 'inld_admin';
  const adminPassword = process.env.ADMIN_PASSWORD || 'Inld@2026';
  const adminName = process.env.ADMIN_NAME || 'State President (HQ)';
  const adminMobile = process.env.ADMIN_MOBILE || '9812000001';
  const mustChange = process.env.ADMIN_FORCE_RESET === 'true';

  const id = uid('usr');
  await pool.query(
    `INSERT INTO users (id, username, password_hash, name, mobile, role_key, state_id, status, must_change_password, mobile_verified, created_by)
     VALUES ($1,$2,$3,$4,$5,'admin',$6,'active',$7,$8,'setup-script')`,
    [id, adminUsername, hashPassword(adminPassword), adminName, adminMobile, haryanaId, mustChange, !mustChange]
  );

  await logAudit({
    action: 'SETUP_ADMIN',
    module: 'users',
    recordId: id,
    summary: `Initial Admin account '${adminUsername}' created by setup script`
  });

  console.log(`Created first Admin account: username=${adminUsername}, mobile=${adminMobile}, must_change_password=${mustChange}`);
  return { id, username: adminUsername };
}

if (require.main === module) {
  setupFirstAdmin()
    .then(() => pool.end())
    .catch(err => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { setupFirstAdmin };
