const { pool } = require('../db');

const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes (US-1.3 AC5)
const ALLOWED_LOGIN_SCOPES = new Set(['state', 'district', 'constituency']);

async function loadUserByToken(token) {
  if (!token) return null;
  const sRes = await pool.query(
    `SELECT token, user_id, last_activity_at FROM sessions WHERE token = $1`,
    [token]
  );
  if (!sRes.rows.length) return null;

  const session = sRes.rows[0];
  const lastAct = new Date(session.last_activity_at).getTime();
  if (Date.now() - lastAct > IDLE_TIMEOUT_MS) {
    await pool.query(`DELETE FROM sessions WHERE token = $1`, [token]);
    return { expired: true };
  }

  const uRes = await pool.query(
    `SELECT u.id, u.username, u.name, u.mobile, u.role_key, u.person_id,
            u.state_id, u.district_id, u.constituency_id, u.zone_id, u.booth_id, u.cell_id,
            u.photo, u.status, u.must_change_password, u.mobile_verified, u.last_login_at, u.created_at,
            r.label AS role_label, r.scope AS role_scope, r.permissions AS role_permissions,
            st.name AS state_name,
            d.name AS district_name,
            c.name AS constituency_name, c.ac_no AS constituency_ac_no,
            z.name AS zone_name,
            b.booth_no AS booth_no, b.booth_name AS booth_name,
            v.name AS village_name,
            cl.name AS cell_name
     FROM users u
     JOIN roles r ON r.key = u.role_key
     LEFT JOIN states st ON st.id = u.state_id
     LEFT JOIN districts d ON d.id = u.district_id
     LEFT JOIN constituencies c ON c.id = u.constituency_id
     LEFT JOIN zones z ON z.id = u.zone_id
     LEFT JOIN booths b ON b.id = u.booth_id
     LEFT JOIN villages v ON v.id = b.village_id
     LEFT JOIN master_cells cl ON cl.id = u.cell_id
     WHERE u.id = $1`,
    [session.user_id]
  );
  if (!uRes.rows.length) return null;
  const user = uRes.rows[0];
  if (user.status !== 'active' || !ALLOWED_LOGIN_SCOPES.has(user.role_scope)) {
    await pool.query(`DELETE FROM sessions WHERE user_id = $1`, [user.id]);
    return { deactivated: true };
  }

  // Slide idle window
  await pool.query(`UPDATE sessions SET last_activity_at = NOW() WHERE token = $1`, [token]);
  return { user, token };
}

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : (req.query.token || '');
    const result = await loadUserByToken(token);
    if (!result) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (result.expired) {
      return res.status(401).json({ error: 'Session expired due to 30 minutes of inactivity. Please log in again.', code: 'SESSION_EXPIRED' });
    }
    if (result.deactivated) {
      return res.status(403).json({ error: 'Your access has been stopped. Contact Admin.', code: 'ACCOUNT_DEACTIVATED' });
    }
    req.user = result.user;
    req.authToken = result.token;
    next();
  } catch (err) {
    console.error('Auth error:', err);
    res.status(500).json({ error: 'Authentication check failed' });
  }
}

function hasPerm(user, permKey) {
  if (!user) return false;
  if (user.role_key === 'admin') return true;
  return Boolean(user.role_permissions && user.role_permissions[permKey]);
}

function requirePermission(permKey) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    if (!hasPerm(req.user, permKey)) {
      return res.status(403).json({ error: 'Not allowed — your role does not have permission for this action.' });
    }
    next();
  };
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role_key !== 'admin') {
    return res.status(403).json({ error: 'Not allowed — Admin access required.' });
  }
  next();
}

/**
 * Builds strict server-side area scoping SQL clause for US-4.6 (Area-based data access)
 * Supports aliases for tables that contain district_id, constituency_id, zone_id, booth_id, cell_id
 */
function applyAreaScope(user, { alias = '', hasDistrict = true, hasConstituency = true, hasZone = true, hasBooth = true, hasCell = false }, conditions, params) {
  const p = alias ? `${alias}.` : '';
  const scope = user.role_scope || 'booth';
  if (user.role_key === 'admin' || scope === 'state') return;

  if (scope === 'district' && user.district_id && hasDistrict) {
    params.push(user.district_id);
    conditions.push(`${p}district_id = $${params.length}`);
  } else if (scope === 'constituency' && user.constituency_id && hasConstituency) {
    params.push(user.constituency_id);
    conditions.push(`${p}constituency_id = $${params.length}`);
  } else if (scope === 'zone' && user.zone_id && hasZone) {
    params.push(user.zone_id);
    conditions.push(`${p}zone_id = $${params.length}`);
  } else if (scope === 'booth' && user.booth_id && hasBooth) {
    params.push(user.booth_id);
    conditions.push(`${p}booth_id = $${params.length}`);
  } else if (scope === 'cell' && user.cell_id && hasCell) {
    params.push(user.cell_id);
    conditions.push(`${p}cell_id = $${params.length}`);
  }
}

function isRecordInUserScope(user, rec) {
  if (!user || user.role_key === 'admin' || user.role_scope === 'state') return true;
  const scope = user.role_scope;
  if (scope === 'district') return Number(rec.district_id) === Number(user.district_id);
  if (scope === 'constituency') return Number(rec.constituency_id) === Number(user.constituency_id);
  if (scope === 'zone') return Number(rec.zone_id) === Number(user.zone_id);
  if (scope === 'booth') return Number(rec.booth_id) === Number(user.booth_id);
  if (scope === 'cell') return Number(rec.cell_id) === Number(user.cell_id);
  return false;
}

module.exports = {
  ALLOWED_LOGIN_SCOPES,
  requireAuth,
  requirePermission,
  requireAdmin,
  hasPerm,
  applyAreaScope,
  isRecordInUserScope
};
