const express = require('express');
const crypto = require('crypto');
const {
  pool,
  hashPassword,
  verifyPassword,
  validatePasswordPolicy,
  generateOtp,
  logAudit
} = require('../db');
const { requireAuth, ALLOWED_LOGIN_SCOPES } = require('../middleware/auth');

const router = express.Router();

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

// POST /api/auth/login (US-1.3: username or mobile, 5-try lockout for 15 min, deactivated check)
router.post('/login', async (req, res) => {
  try {
    const { identifier, username, password } = req.body || {};
    const loginId = String(identifier || username || '').trim();
    if (!loginId || !password) {
      return res.status(400).json({ error: 'Username/Mobile and password are required' });
    }

    const uRes = await pool.query(
      `SELECT u.*, r.label AS role_label, r.scope AS role_scope, r.permissions AS role_permissions,
              st.name AS state_name, d.name AS district_name, c.name AS constituency_name,
              z.name AS zone_name, b.booth_no, b.booth_name, v.name AS village_name, cl.name AS cell_name
       FROM users u
       JOIN roles r ON r.key = u.role_key
       LEFT JOIN states st ON st.id = u.state_id
       LEFT JOIN districts d ON d.id = u.district_id
       LEFT JOIN constituencies c ON c.id = u.constituency_id
       LEFT JOIN zones z ON z.id = u.zone_id
       LEFT JOIN booths b ON b.id = u.booth_id
       LEFT JOIN villages v ON v.id = b.village_id
       LEFT JOIN master_cells cl ON cl.id = u.cell_id
       WHERE (LOWER(u.username) = LOWER($1) OR (u.mobile <> '' AND u.mobile = $1))
         AND u.status <> 'deleted'
       LIMIT 1`,
      [loginId]
    );

    if (!uRes.rows.length) {
      return res.status(401).json({ error: 'Wrong username or password' });
    }
    const user = uRes.rows[0];

    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Your access has been stopped. Contact Admin.' });
    }

    if (!ALLOWED_LOGIN_SCOPES.has(user.role_scope)) {
      return res.status(403).json({ error: 'Login access is restricted to State, District, and Constituency levels only. Logins below Constituency level are disabled.' });
    }

    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      const minsLeft = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60000);
      return res.status(423).json({
        error: `Account locked due to 5 failed attempts. Please try again in ${minsLeft} minute(s).`
      });
    }

    if (!verifyPassword(password, user.password_hash)) {
      const attempts = (user.failed_attempts || 0) + 1;
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        await pool.query(
          `UPDATE users SET failed_attempts = $1, locked_until = NOW() + INTERVAL '${LOCK_MINUTES} minutes' WHERE id = $2`,
          [attempts, user.id]
        );
        await logAudit({ user, action: 'LOGIN_LOCKED', module: 'auth', recordId: user.id, summary: 'Account locked for 15 min after 5 failed attempts', req });
        return res.status(423).json({
          error: `Wrong username or password. Account locked for ${LOCK_MINUTES} minutes after ${MAX_FAILED_ATTEMPTS} failed tries.`
        });
      }
      await pool.query(`UPDATE users SET failed_attempts = $1 WHERE id = $2`, [attempts, user.id]);
      return res.status(401).json({ error: `Wrong username or password (${MAX_FAILED_ATTEMPTS - attempts} tries left)` });
    }

    // Success -> reset lock & failed count, create session
    const token = crypto.randomBytes(32).toString('hex');
    const ip = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').toString().split(',')[0].trim();
    const ua = (req.headers['user-agent'] || '').toString().slice(0, 250);

    await pool.query(
      `UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = NOW(), password_hash = $2 WHERE id = $1`,
      [user.id, String(password)]
    );
    await pool.query(
      `INSERT INTO sessions (token, user_id, ip_address, user_agent, last_activity_at) VALUES ($1,$2,$3,$4,NOW())`,
      [token, user.id, ip, ua]
    );

    await logAudit({ user, action: 'LOGIN', module: 'auth', recordId: user.id, summary: `User ${user.username} logged in`, req });

    const { password_hash, ...safeUser } = user;
    res.json({ token, user: safeUser, mustChangePassword: Boolean(user.must_change_password) });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed' });
  }
});

// POST /api/auth/logout
router.post('/logout', requireAuth, async (req, res) => {
  await pool.query(`DELETE FROM sessions WHERE token = $1`, [req.authToken]);
  await logAudit({ user: req.user, action: 'LOGOUT', module: 'auth', recordId: req.user.id, summary: 'User logged out', req });
  res.json({ ok: true });
});

// GET /api/auth/me
router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user, mustChangePassword: Boolean(req.user.must_change_password) });
});

// POST /api/auth/request-otp (First login OTP or Profile mobile OTP)
router.post('/request-otp', requireAuth, async (req, res) => {
  try {
    const purpose = req.body.purpose || 'first_login';
    const targetMobile = purpose === 'change_mobile' ? String(req.body.mobile || '').replace(/\D/g, '') : req.user.mobile;
    if (!targetMobile || !/^[6-9]\d{9}$/.test(targetMobile)) {
      return res.status(400).json({ error: 'Valid 10-digit Indian mobile number (starting 6–9) is required' });
    }
    const code = generateOtp();
    await pool.query(
      `INSERT INTO otp_codes (user_id, mobile, purpose, code, expires_at) VALUES ($1,$2,$3,$4,NOW() + INTERVAL '10 minutes')`,
      [req.user.id, targetMobile, purpose, code]
    );
    const echoOtp = process.env.OTP_DEV_ECHO !== 'false';
    res.json({
      ok: true,
      message: `OTP sent to ${targetMobile.slice(0, 2)}XXXXXX${targetMobile.slice(-2)}`,
      ...(echoOtp ? { devOtp: code } : {})
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/first-login-complete (US-1.2: forced password reset + mobile OTP)
router.post('/first-login-complete', requireAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword, otp } = req.body || {};
    const uRes = await pool.query(`SELECT * FROM users WHERE id = $1`, [req.user.id]);
    const user = uRes.rows[0];

    if (currentPassword && !verifyPassword(currentPassword, user.password_hash)) {
      return res.status(400).json({ error: 'Current/temporary password is incorrect' });
    }
    const policyErr = validatePasswordPolicy(newPassword, currentPassword || null);
    if (policyErr) return res.status(400).json({ error: policyErr });
    if (verifyPassword(newPassword, user.password_hash)) {
      return res.status(400).json({ error: 'New password cannot match the temporary password' });
    }

    // Verify OTP if mobile is registered
    if (user.mobile) {
      const oRes = await pool.query(
        `SELECT id FROM otp_codes
         WHERE user_id = $1 AND purpose = 'first_login' AND code = $2 AND used = FALSE AND expires_at > NOW()
         ORDER BY created_at DESC LIMIT 1`,
        [user.id, String(otp || '').trim()]
      );
      if (!oRes.rows.length) {
        return res.status(400).json({ error: 'Invalid or expired OTP. Please request a new OTP.' });
      }
      await pool.query(`UPDATE otp_codes SET used = TRUE WHERE id = $1`, [oRes.rows[0].id]);
    }

    await pool.query(
      `UPDATE users SET password_hash = $1, must_change_password = FALSE, mobile_verified = TRUE WHERE id = $2`,
      [hashPassword(newPassword), user.id]
    );
    await logAudit({ user: req.user, action: 'FIRST_LOGIN_PASSWORD_SET', module: 'auth', recordId: user.id, summary: 'User set permanent password & verified mobile', req });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/forgot-password/request-otp (US-1.3 AC4)
router.post('/forgot-password/request-otp', async (req, res) => {
  try {
    const mobile = String(req.body?.mobile || '').replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      return res.status(400).json({ error: 'Enter a valid 10-digit registered mobile number' });
    }
    const uRes = await pool.query(`SELECT id, username, status FROM users WHERE mobile = $1 AND status <> 'deleted' LIMIT 1`, [mobile]);
    if (!uRes.rows.length) {
      return res.status(404).json({ error: 'No active account found with this mobile number' });
    }
    if (uRes.rows[0].status !== 'active') {
      return res.status(403).json({ error: 'Your access has been stopped. Contact Admin.' });
    }
    const code = generateOtp();
    await pool.query(
      `INSERT INTO otp_codes (user_id, mobile, purpose, code, expires_at) VALUES ($1,$2,'forgot_password',$3,NOW() + INTERVAL '10 minutes')`,
      [uRes.rows[0].id, mobile, code]
    );
    const echoOtp = process.env.OTP_DEV_ECHO !== 'false';
    res.json({
      ok: true,
      message: `OTP sent to ${mobile.slice(0, 2)}XXXXXX${mobile.slice(-2)}`,
      ...(echoOtp ? { devOtp: code } : {})
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/forgot-password/reset (US-1.3 AC4)
router.post('/forgot-password/reset', async (req, res) => {
  try {
    const { mobile, otp, newPassword } = req.body || {};
    const cleanMob = String(mobile || '').replace(/\D/g, '');
    const policyErr = validatePasswordPolicy(newPassword);
    if (policyErr) return res.status(400).json({ error: policyErr });

    const oRes = await pool.query(
      `SELECT id, user_id FROM otp_codes
       WHERE mobile = $1 AND purpose = 'forgot_password' AND code = $2 AND used = FALSE AND expires_at > NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [cleanMob, String(otp || '').trim()]
    );
    if (!oRes.rows.length) {
      return res.status(400).json({ error: 'Invalid or expired OTP' });
    }

    await pool.query(`UPDATE otp_codes SET used = TRUE WHERE id = $1`, [oRes.rows[0].id]);
    await pool.query(
      `UPDATE users SET password_hash = $1, failed_attempts = 0, locked_until = NULL, must_change_password = FALSE WHERE id = $2`,
      [hashPassword(newPassword), oRes.rows[0].user_id]
    );
    await logAudit({ action: 'PASSWORD_RESET_OTP', module: 'auth', recordId: oRes.rows[0].user_id, summary: `Password reset via OTP for mobile ${cleanMob}`, req });
    res.json({ ok: true, message: 'Password updated successfully. You can now log in.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/auth/profile (US-1.4: update name, photo, password, mobile with OTP)
router.put('/profile', requireAuth, async (req, res) => {
  try {
    const { name, photo, oldPassword, newPassword, newMobile, mobileOtp } = req.body || {};
    const uRes = await pool.query(`SELECT * FROM users WHERE id = $1`, [req.user.id]);
    const user = uRes.rows[0];

    let updatedHash = user.password_hash;
    if (newPassword) {
      if (!oldPassword || !verifyPassword(oldPassword, user.password_hash)) {
        return res.status(400).json({ error: 'Current password is incorrect' });
      }
      const policyErr = validatePasswordPolicy(newPassword, oldPassword);
      if (policyErr) return res.status(400).json({ error: policyErr });
      updatedHash = hashPassword(newPassword);
    }

    let updatedMobile = user.mobile;
    if (newMobile && newMobile.replace(/\D/g, '') !== user.mobile) {
      const cleanMob = newMobile.replace(/\D/g, '');
      if (!/^[6-9]\d{9}$/.test(cleanMob)) {
        return res.status(400).json({ error: 'Valid 10-digit mobile number required' });
      }
      const oRes = await pool.query(
        `SELECT id FROM otp_codes
         WHERE user_id = $1 AND mobile = $2 AND purpose = 'change_mobile' AND code = $3 AND used = FALSE AND expires_at > NOW()
         ORDER BY created_at DESC LIMIT 1`,
        [user.id, cleanMob, String(mobileOtp || '').trim()]
      );
      if (!oRes.rows.length) {
        return res.status(400).json({ error: 'Please verify OTP sent to the new mobile number first' });
      }
      await pool.query(`UPDATE otp_codes SET used = TRUE WHERE id = $1`, [oRes.rows[0].id]);
      updatedMobile = cleanMob;
    }

    await pool.query(
      `UPDATE users SET name = $1, photo = $2, password_hash = $3, mobile = $4, mobile_verified = TRUE WHERE id = $5`,
      [
        name !== undefined ? name.trim() : user.name,
        photo !== undefined ? photo : user.photo,
        updatedHash,
        updatedMobile,
        user.id
      ]
    );
    await logAudit({ user: req.user, action: 'PROFILE_UPDATE', module: 'profile', recordId: user.id, summary: 'Updated own profile', req });
    res.json({ ok: true });
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'That mobile number is already linked to another login' });
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
