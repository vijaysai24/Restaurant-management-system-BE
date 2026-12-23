// controllers/authController.js
// Signing in and out.
//
// How it works: after a correct username and password, the server creates a random
// token, saves it in the "sessions" table and sends it to the browser. The browser
// sends the token back with every request (Authorization: Bearer <token>), and
// middleware/auth.js uses it to find out who is asking.

const pool = require('../config/db');
const { describeUser } = require('../middleware/auth');
const { hashPassword, verifyPassword, createToken, hashToken } = require('../utils/passwords');

// How long someone stays signed in (about one working shift)
const SESSION_HOURS = 12;

const MIN_PASSWORD_LENGTH = 8;

// ---------- Protection against password guessing ----------
// After 5 wrong passwords for the same username from the same address, wait 15 minutes.
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const failedLogins = new Map(); // "ip|username" -> { count, firstAt }

function isLockedOut(key) {
  const entry = failedLogins.get(key);
  if (!entry) return false;
  if (Date.now() - entry.firstAt > LOCK_MINUTES * 60000) {
    failedLogins.delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function recordFailure(key) {
  const entry = failedLogins.get(key);
  if (entry) {
    entry.count += 1;
  } else {
    // Keep the list from growing forever
    if (failedLogins.size > 10000) failedLogins.clear();
    failedLogins.set(key, { count: 1, firstAt: Date.now() });
  }
}

// Used when the username does not exist, so a wrong username takes as long as a wrong password
const DUMMY_HASH = `scrypt$${'0'.repeat(32)}$${'0'.repeat(128)}`;

// POST /api/auth/login
// Body: { username, password }
async function login(req, res) {
  const body = req.body || {};
  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '');

  if (username === '' || password === '') {
    return res.status(400).json({ message: 'Enter your username and password' });
  }

  const attemptKey = `${req.ip}|${username}`;
  if (isLockedOut(attemptKey)) {
    return res.status(429).json({ message: `Too many wrong attempts. Please try again in ${LOCK_MINUTES} minutes.` });
  }

  try {
    const result = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
    const user = result.rows[0];

    const passwordIsCorrect = await verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !passwordIsCorrect) {
      recordFailure(attemptKey);
      // The same message for both cases, so nobody can find out which usernames exist
      return res.status(401).json({ message: 'Incorrect username or password' });
    }
    if (!user.is_active) {
      return res.status(403).json({ message: 'This account has been deactivated. Please speak to your manager.' });
    }

    failedLogins.delete(attemptKey);

    // Tidy up old sessions, then start a new one
    await pool.query('DELETE FROM sessions WHERE expires_at <= CURRENT_TIMESTAMP');
    const token = createToken();
    await pool.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, CURRENT_TIMESTAMP + make_interval(hours => $3::int))`,
      [hashToken(token), user.id, SESSION_HOURS]
    );

    res.json({ message: `Welcome, ${user.full_name}`, token, user: describeUser(user) });
  } catch (error) {
    console.error('Error signing in:', error.message);
    res.status(500).json({ message: 'Could not sign in. Has "npm run setup-db" been run?' });
  }
}

// GET /api/auth/me
// Who is signed in (the browser calls this when the app opens).
function getCurrentUser(req, res) {
  res.json(describeUser(req.user));
}

// POST /api/auth/logout
async function logout(req, res) {
  try {
    await pool.query('DELETE FROM sessions WHERE token_hash = $1', [req.tokenHash]);
    res.json({ message: 'Signed out' });
  } catch (error) {
    console.error('Error signing out:', error.message);
    res.status(500).json({ message: 'Could not sign out' });
  }
}

// POST /api/auth/change-password
// Body: { current_password, new_password }   Anyone can change their own password.
async function changePassword(req, res) {
  const body = req.body || {};
  const currentPassword = String(body.current_password || '');
  const newPassword = String(body.new_password || '');

  if (newPassword.length < MIN_PASSWORD_LENGTH || newPassword.length > 200) {
    return res.status(400).json({ message: `The new password must be at least ${MIN_PASSWORD_LENGTH} characters` });
  }

  try {
    const result = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!(await verifyPassword(currentPassword, result.rows[0].password_hash))) {
      return res.status(400).json({ message: 'Your current password is not correct' });
    }

    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword(newPassword), req.user.id]);
    // Sign out every other device that was using the old password
    await pool.query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [req.user.id, req.tokenHash]);

    res.json({ message: 'Password changed successfully' });
  } catch (error) {
    console.error('Error changing password:', error.message);
    res.status(500).json({ message: 'Failed to change the password' });
  }
}

module.exports = { MIN_PASSWORD_LENGTH, login, getCurrentUser, logout, changePassword };
