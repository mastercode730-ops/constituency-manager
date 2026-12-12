require('dotenv').config();
const { Pool } = require('pg');
const crypto = require('crypto');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://inld_user:InldPortal2026Secure@127.0.0.1:5432/inld_one_portal',
  max: 25,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

function uid(prefix = 'id') {
  return prefix + '_' + crypto.randomBytes(5).toString('hex') + Date.now().toString(36).slice(-4);
}

function hashPassword(password) {
  return String(password);
}

function verifyPassword(password, storedHash) {
  if (storedHash === null || storedHash === undefined) return false;
  if (String(password) === String(storedHash)) return true;
  // Backward compatibility for legacy scrypt hashes
  if (/^[0-9a-f]{64}$/i.test(String(storedHash))) {
    try {
      const legacy = crypto.scryptSync(String(password), 'inld_one_portal_scrypt_2026', 32).toString('hex');
      return crypto.timingSafeEqual(Buffer.from(legacy, 'hex'), Buffer.from(String(storedHash), 'hex'));
    } catch {
      return false;
    }
  }
  return false;
}

function validatePasswordPolicy(password, oldPassword = null) {
  if (!password || password.length < 8) {
    return 'Password must be at least 8 characters long';
  }
  if (!/[0-9]/.test(password) || !/[A-Za-z]/.test(password)) {
    return 'Password must contain both letters and at least one number';
  }
  if (oldPassword && password === oldPassword) {
    return 'New password cannot be the same as the temporary/old password';
  }
  return null;
}

function generateTempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
  const nums = '23456789';
  let p = 'Inld';
  for (let i = 0; i < 3; i++) p += chars[crypto.randomInt(chars.length)];
  for (let i = 0; i < 3; i++) p += nums[crypto.randomInt(nums.length)];
  return p;
}

function generateOtp() {
  return String(crypto.randomInt(100000, 999999));
}

async function query(text, params) {
  return pool.query(text, params);
}

async function logAudit({
  user = null,
  action,
  module: mod,
  recordId = null,
  summary = '',
  oldValue = null,
  newValue = null,
  req = null
}) {
  try {
    const ip = req ? (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').toString().split(',')[0].trim() : 'system';
    const ua = req ? (req.headers['user-agent'] || '').toString().slice(0, 250) : 'system';
    await pool.query(
      `INSERT INTO audit_logs (user_id, user_name, user_role, action, module, record_id, summary, old_value, new_value, ip_address, user_agent)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        user?.id || null,
        user?.name || 'System',
        user?.role_key || 'system',
        action,
        mod,
        recordId ? String(recordId) : null,
        summary,
        oldValue ? JSON.stringify(oldValue) : null,
        newValue ? JSON.stringify(newValue) : null,
        ip,
        ua
      ]
    );
  } catch (err) {
    console.error('Audit log insert failed:', err.message);
  }
}

async function initSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS states (
      id SERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL
    );

    CREATE TABLE IF NOT EXISTS districts (
      id SERIAL PRIMARY KEY,
      state_id INTEGER NOT NULL REFERENCES states(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      UNIQUE(state_id, name)
    );

    CREATE TABLE IF NOT EXISTS constituencies (
      id SERIAL PRIMARY KEY,
      district_id INTEGER NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
      ac_no INTEGER,
      name TEXT NOT NULL,
      UNIQUE(district_id, name)
    );

    CREATE TABLE IF NOT EXISTS zones (
      id SERIAL PRIMARY KEY,
      constituency_id INTEGER NOT NULL REFERENCES constituencies(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      prabhari_name TEXT DEFAULT '',
      prabhari_mobile TEXT DEFAULT '',
      UNIQUE(constituency_id, name)
    );

    CREATE TABLE IF NOT EXISTS villages (
      id SERIAL PRIMARY KEY,
      constituency_id INTEGER NOT NULL REFERENCES constituencies(id) ON DELETE CASCADE,
      zone_id INTEGER REFERENCES zones(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      UNIQUE(constituency_id, name)
    );

    CREATE TABLE IF NOT EXISTS booths (
      id SERIAL PRIMARY KEY,
      constituency_id INTEGER NOT NULL REFERENCES constituencies(id) ON DELETE CASCADE,
      village_id INTEGER REFERENCES villages(id) ON DELETE SET NULL,
      zone_id INTEGER REFERENCES zones(id) ON DELETE SET NULL,
      booth_no INTEGER NOT NULL,
      booth_name TEXT DEFAULT '',
      total_voters INTEGER DEFAULT 0,
      green_count INTEGER DEFAULT 0,
      hh_target INTEGER DEFAULT 72,
      booth_incharge TEXT DEFAULT '',
      mobile TEXT DEFAULT '',
      UNIQUE(constituency_id, booth_no)
    );
    CREATE INDEX IF NOT EXISTS idx_booths_const ON booths(constituency_id);
    CREATE INDEX IF NOT EXISTS idx_booths_zone ON booths(zone_id);
    CREATE INDEX IF NOT EXISTS idx_booths_village ON booths(village_id);

    CREATE TABLE IF NOT EXISTS master_posts (
      id SERIAL PRIMARY KEY,
      level TEXT NOT NULL,
      name TEXT NOT NULL,
      rank INTEGER NOT NULL DEFAULT 100,
      is_hidden BOOLEAN DEFAULT FALSE,
      UNIQUE(level, name)
    );

    CREATE TABLE IF NOT EXISTS master_cells (
      id SERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      is_hidden BOOLEAN DEFAULT FALSE
    );

    CREATE TABLE IF NOT EXISTS master_categories (
      id SERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      is_hidden BOOLEAN DEFAULT FALSE
    );

    CREATE TABLE IF NOT EXISTS master_castes (
      id SERIAL PRIMARY KEY,
      category_id INTEGER NOT NULL REFERENCES master_categories(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      is_hidden BOOLEAN DEFAULT FALSE,
      UNIQUE(category_id, name)
    );

    CREATE TABLE IF NOT EXISTS roles (
      key TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'booth',
      permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
      is_system BOOLEAN DEFAULT TRUE
    );

    CREATE TABLE IF NOT EXISTS import_batches (
      id TEXT PRIMARY KEY,
      import_type TEXT NOT NULL,
      file_name TEXT NOT NULL,
      uploaded_by_id TEXT,
      uploaded_by_name TEXT,
      total_rows INTEGER DEFAULT 0,
      saved_rows INTEGER DEFAULT 0,
      failed_rows INTEGER DEFAULT 0,
      status TEXT DEFAULT 'completed',
      progress_pct INTEGER DEFAULT 100,
      summary JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      undone_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS people (
      id TEXT PRIMARY KEY,
      member_code TEXT UNIQUE,
      person_type TEXT NOT NULL DEFAULT 'worker',
      state_id INTEGER REFERENCES states(id),
      district_id INTEGER REFERENCES districts(id),
      constituency_id INTEGER REFERENCES constituencies(id),
      zone_id INTEGER REFERENCES zones(id) ON DELETE SET NULL,
      village_id INTEGER REFERENCES villages(id) ON DELETE SET NULL,
      booth_id INTEGER REFERENCES booths(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      father_name TEXT DEFAULT '',
      dob DATE,
      mobile TEXT,
      whatsapp TEXT DEFAULT '',
      gender TEXT DEFAULT 'Male',
      post_level TEXT DEFAULT '',
      post_id INTEGER REFERENCES master_posts(id) ON DELETE SET NULL,
      post_name TEXT DEFAULT '',
      post_rank INTEGER DEFAULT 999,
      cell_id INTEGER REFERENCES master_cells(id) ON DELETE SET NULL,
      cell_name TEXT DEFAULT '',
      category_id INTEGER REFERENCES master_categories(id) ON DELETE SET NULL,
      category_name TEXT DEFAULT '',
      caste_id INTEGER REFERENCES master_castes(id) ON DELETE SET NULL,
      caste_name TEXT DEFAULT '',
      email TEXT DEFAULT '',
      address TEXT DEFAULT '',
      city TEXT DEFAULT '',
      pincode TEXT DEFAULT '',
      photo TEXT,
      remarks TEXT DEFAULT '',
      consent_given BOOLEAN DEFAULT FALSE,
      consent_date TIMESTAMPTZ,
      consent_status TEXT DEFAULT 'pending',
      is_deleted BOOLEAN DEFAULT FALSE,
      delete_reason TEXT DEFAULT '',
      deleted_by TEXT,
      deleted_at TIMESTAMPTZ,
      booth_history JSONB DEFAULT '[]'::jsonb,
      import_batch_id TEXT REFERENCES import_batches(id) ON DELETE SET NULL,
      edited_since_import BOOLEAN DEFAULT FALSE,
      created_by_id TEXT,
      created_by_name TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_people_mobile_active ON people(mobile) WHERE mobile IS NOT NULL AND mobile <> '' AND is_deleted = FALSE;
    CREATE INDEX IF NOT EXISTS idx_people_area ON people(district_id, constituency_id, zone_id, village_id, booth_id);
    CREATE INDEX IF NOT EXISTS idx_people_filters ON people(person_type, gender, category_name, cell_id, is_deleted);
    CREATE INDEX IF NOT EXISTS idx_people_post ON people(post_id, post_rank);
    CREATE INDEX IF NOT EXISTS idx_people_batch ON people(import_batch_id);
    ALTER TABLE people ADD COLUMN IF NOT EXISTS party_zone TEXT DEFAULT '';
    ALTER TABLE people ADD COLUMN IF NOT EXISTS urban_rural TEXT DEFAULT '';
    ALTER TABLE people ADD COLUMN IF NOT EXISTS post_name_hi TEXT DEFAULT '';
    ALTER TABLE people ADD COLUMN IF NOT EXISTS occupation TEXT DEFAULT '';

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      mobile TEXT DEFAULT '',
      role_key TEXT NOT NULL REFERENCES roles(key),
      person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
      state_id INTEGER REFERENCES states(id),
      district_id INTEGER REFERENCES districts(id),
      constituency_id INTEGER REFERENCES constituencies(id),
      zone_id INTEGER REFERENCES zones(id) ON DELETE SET NULL,
      booth_id INTEGER REFERENCES booths(id) ON DELETE SET NULL,
      cell_id INTEGER REFERENCES master_cells(id) ON DELETE SET NULL,
      photo TEXT,
      status TEXT DEFAULT 'active',
      must_change_password BOOLEAN DEFAULT TRUE,
      mobile_verified BOOLEAN DEFAULT FALSE,
      failed_attempts INTEGER DEFAULT 0,
      locked_until TIMESTAMPTZ,
      last_login_at TIMESTAMPTZ,
      created_by TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_mobile_active ON users(mobile) WHERE mobile IS NOT NULL AND mobile <> '' AND status <> 'deleted';

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ip_address TEXT DEFAULT '',
      user_agent TEXT DEFAULT '',
      last_activity_at TIMESTAMPTZ DEFAULT NOW(),
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS otp_codes (
      id SERIAL PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      mobile TEXT NOT NULL,
      purpose TEXT NOT NULL,
      code TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS voters (
      id BIGSERIAL PRIMARY KEY,
      constituency_id INTEGER NOT NULL REFERENCES constituencies(id) ON DELETE CASCADE,
      booth_id INTEGER REFERENCES booths(id) ON DELETE CASCADE,
      booth_no INTEGER NOT NULL,
      sno INTEGER,
      name_en TEXT DEFAULT '',
      name_hi TEXT DEFAULT '',
      father_en TEXT DEFAULT '',
      father_hi TEXT DEFAULT '',
      age INTEGER,
      gender TEXT DEFAULT '',
      house_no TEXT DEFAULT '',
      village_name TEXT DEFAULT '',
      epic_no TEXT DEFAULT '',
      polling_booth TEXT DEFAULT '',
      mobile TEXT DEFAULT '',
      green BOOLEAN DEFAULT FALSE,
      green_marked_by_id TEXT,
      green_marked_by_name TEXT DEFAULT '',
      green_marked_at TIMESTAMPTZ,
      added_manually BOOLEAN DEFAULT FALSE,
      missing_in_latest_list BOOLEAN DEFAULT FALSE,
      import_batch_id TEXT REFERENCES import_batches(id) ON DELETE SET NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_voters_booth_sno ON voters(booth_id, sno);
    CREATE INDEX IF NOT EXISTS idx_voters_const_booth_green ON voters(constituency_id, booth_id, green);
    CREATE INDEX IF NOT EXISTS idx_voters_epic ON voters(constituency_id, epic_no) WHERE epic_no <> '';
    CREATE INDEX IF NOT EXISTS idx_voters_gender_age ON voters(booth_id, gender, age);

    CREATE TABLE IF NOT EXISTS campaign_tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      details TEXT DEFAULT '',
      constituency_id INTEGER REFERENCES constituencies(id) ON DELETE CASCADE,
      zone_id INTEGER REFERENCES zones(id) ON DELETE SET NULL,
      booth_id INTEGER REFERENCES booths(id) ON DELETE CASCADE,
      booth_no INTEGER,
      assignee_name TEXT DEFAULT '',
      start_date DATE,
      due_date DATE,
      status TEXT DEFAULT 'Pending',
      completion_note TEXT DEFAULT '',
      completed_by_name TEXT DEFAULT '',
      completed_at TIMESTAMPTZ,
      created_by_id TEXT,
      created_by_name TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_booth ON campaign_tasks(booth_id, status);
    CREATE INDEX IF NOT EXISTS idx_tasks_const ON campaign_tasks(constituency_id, status);

    CREATE TABLE IF NOT EXISTS maps (
      key TEXT PRIMARY KEY,
      constituency_id INTEGER REFERENCES constituencies(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      image_data TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id BIGSERIAL PRIMARY KEY,
      user_id TEXT,
      user_name TEXT,
      user_role TEXT,
      action TEXT NOT NULL,
      module TEXT NOT NULL,
      record_id TEXT,
      summary TEXT DEFAULT '',
      old_value JSONB,
      new_value JSONB,
      ip_address TEXT DEFAULT '',
      user_agent TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action, module);

    -- Enforce 3-level Login Hierarchy: State, District, Constituency only (no logins below Constituency)
    INSERT INTO roles (key, label, scope, permissions, is_system)
    VALUES (
      'state_admin',
      'State Level Admin',
      'state',
      '{"area_view":true,"area_manage":true,"zones_manage":true,"people_view":true,"people_add":true,"people_edit":true,"people_delete":true,"people_move":true,"export_data":true,"idcards_generate":true,"voters_view":true,"voters_upload":true,"voters_edit":true,"target_sheet_view":true,"green_mark":true,"green_unmark":true,"campaign_create":true,"campaign_view":true,"campaign_done":true,"maps_view":true,"maps_manage":true}'::jsonb,
      TRUE
    ) ON CONFLICT (key) DO NOTHING;

    DELETE FROM sessions WHERE user_id IN (
      SELECT u.id FROM users u JOIN roles r ON r.key = u.role_key
      WHERE r.scope NOT IN ('state', 'district', 'constituency')
    );
    UPDATE users SET status = 'inactive'
    WHERE role_key IN (SELECT key FROM roles WHERE scope NOT IN ('state', 'district', 'constituency'))
      AND status = 'active';
  `);
}

module.exports = {
  pool,
  query,
  uid,
  hashPassword,
  verifyPassword,
  validatePasswordPolicy,
  generateTempPassword,
  generateOtp,
  logAudit,
  initSchema
};
