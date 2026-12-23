// middleware/auth.js
// Two checks that run before the controllers:
//
//   authenticate         - "Who are you?"  Reads the sign-in token sent by the browser
//                          and loads that user into req.user. No valid token -> 401.
//   authorize('x.y')     - "Are you allowed?"  Checks the user's role against
//                          config/permissions.js. Not allowed -> 403.
//
// The role is read from the database on every request, so when an account is
// deactivated or its role changes, it takes effect immediately.

const pool = require('../config/db');
const { ROLES, can, permissionsFor } = require('../config/permissions');
const { hashToken } = require('../utils/passwords');

async function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';

  if (!token) {
    return res.status(401).json({ message: 'Please sign in to continue' });
  }

  try {
    const tokenHash = hashToken(token);
    const result = await pool.query(
      `SELECT users.id, users.full_name, users.username, users.role, users.phone
       FROM sessions
       JOIN users ON users.id = sessions.user_id
       WHERE sessions.token_hash = $1
         AND sessions.expires_at > CURRENT_TIMESTAMP
         AND users.is_active`,
      [tokenHash]
    );

    if (result.rowCount === 0) {
      return res.status(401).json({ message: 'Your session has ended. Please sign in again.' });
    }

    req.user = result.rows[0];
    req.tokenHash = tokenHash;
    next();
  } catch (error) {
    console.error('Error checking sign-in:', error.message);
    res.status(500).json({ message: 'Could not check your sign-in' });
  }
}

// authorize('orders.create') lets the request through only if the user's role has that permission.
// With several names, any one of them is enough.
function authorize(...permissions) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Please sign in to continue' });
    }
    if (permissions.some((permission) => can(req.user.role, permission))) {
      return next();
    }
    res.status(403).json({
      message: `You do not have permission to do this. Your role (${ROLES[req.user.role]}) does not allow it.`,
    });
  };
}

// The user as sent to the browser, with the list of things their role may do
function describeUser(user) {
  return {
    id: user.id,
    full_name: user.full_name,
    username: user.username,
    role: user.role,
    role_label: ROLES[user.role],
    phone: user.phone,
    permissions: permissionsFor(user.role),
  };
}

module.exports = { authenticate, authorize, describeUser };
