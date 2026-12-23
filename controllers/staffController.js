// controllers/staffController.js
// Staff accounts: the people who can sign in, and their role (owner, manager or cashier).
//
// Rules enforced here (not only in the screens):
//   - The owner can manage every account.
//   - A manager can only add and change CASHIER accounts. This stops a manager
//     from making themselves (or anyone else) an owner.
//   - Nobody can change their own role or deactivate themselves, so the
//     restaurant can never be left without an owner.
//   - Accounts are deactivated, not deleted, so attendance and order history stay complete.
//   - Only roles with payroll.manage (the owner) can set a salary, and only roles with
//     payroll.view see salaries at all.

const pool = require('../config/db');
const { ROLES, can } = require('../config/permissions');
const { hashPassword } = require('../utils/passwords');
const { MIN_PASSWORD_LENGTH } = require('./authController');

// Never send password_hash to the browser
const STAFF_COLUMNS = `id, full_name, username, role, phone, is_active, created_at, monthly_salary,
  TO_CHAR(joined_on, 'YYYY-MM-DD') AS joined_on`;

const MAX_SALARY = 10000000;

// Removes the salary from an account for roles that may not see pay
function forViewer(account, viewer) {
  if (can(viewer.role, 'payroll.view')) return account;
  const { monthly_salary, ...rest } = account;
  return rest;
}

// The value to save for an optional field that may be left out:
//   undefined (not sent) -> keep what is saved, '' or null -> clear it
function optionalValue(value) {
  if (value === undefined) return { change: false, value: null };
  if (value === '' || value === null) return { change: true, value: null };
  return { change: true, value };
}

function canManageAccount(actor, accountRole) {
  return actor.role === 'owner' || accountRole === 'cashier';
}

// Returns an error message if something is wrong, otherwise returns null.
function validateStaff(data, isNew) {
  const fullName = String(data.full_name || '').trim();
  const username = String(data.username || '').trim().toLowerCase();
  const phone = String(data.phone || '').trim();
  const password = data.password ? String(data.password) : '';

  if (fullName === '') return 'Full name is required';
  if (fullName.length > 100) return 'Full name must be 100 characters or less';
  if (!/^[a-z0-9._-]{3,50}$/.test(username)) {
    return 'Username must be 3 to 50 characters: letters, numbers, dots, dashes or underscores';
  }
  if (!Object.hasOwn(ROLES, String(data.role))) return 'Please choose a role';
  if (phone.length > 20 || !/^[0-9+\-\s()]*$/.test(phone)) return 'Enter a valid phone number';
  if (data.joined_on && (!/^\d{4}-\d{2}-\d{2}$/.test(String(data.joined_on)) || isNaN(new Date(`${data.joined_on}T00:00:00`).getTime()))) {
    return 'Enter a valid joining date';
  }
  if (data.monthly_salary !== undefined && data.monthly_salary !== null && data.monthly_salary !== '') {
    const salary = Number(data.monthly_salary);
    if (isNaN(data.monthly_salary) || salary < 0 || salary > MAX_SALARY) return 'Enter a valid monthly salary';
  }
  if (isNew && password === '') return 'A password is required';
  if (password !== '' && (password.length < MIN_PASSWORD_LENGTH || password.length > 200)) {
    return `The password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  return null;
}

// GET /api/staff
async function getAllStaff(req, res) {
  try {
    const result = await pool.query(
      `SELECT ${STAFF_COLUMNS} FROM users
       ORDER BY is_active DESC,
                CASE role WHEN 'owner' THEN 1 WHEN 'manager' THEN 2 ELSE 3 END,
                full_name`
    );
    res.json(result.rows.map((account) => forViewer(account, req.user)));
  } catch (error) {
    console.error('Error fetching staff:', error.message);
    res.status(500).json({ message: 'Failed to fetch staff' });
  }
}

// POST /api/staff
// Body: { full_name, username, password, role, phone }
async function createStaff(req, res) {
  try {
    const data = req.body || {};
    const validationError = validateStaff(data, true);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }
    if (!canManageAccount(req.user, data.role)) {
      return res.status(403).json({ message: 'Only the owner can add manager and owner accounts' });
    }
    const salary = optionalValue(data.monthly_salary);
    if (salary.change && salary.value !== null && !can(req.user.role, 'payroll.manage')) {
      return res.status(403).json({ message: 'Only the owner can set salaries' });
    }

    const result = await pool.query(
      `INSERT INTO users (full_name, username, password_hash, role, phone, joined_on, monthly_salary)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6::date, CURRENT_DATE), $7)
       RETURNING ${STAFF_COLUMNS}`,
      [
        String(data.full_name).trim(),
        String(data.username).trim().toLowerCase(),
        await hashPassword(data.password),
        data.role,
        String(data.phone || '').trim() || null,
        data.joined_on || null,
        salary.value === null ? null : Math.round(Number(salary.value) * 100) / 100,
      ]
    );
    res.status(201).json({ message: 'Staff member added successfully', staff: forViewer(result.rows[0], req.user) });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(400).json({ message: 'This username is already taken' });
    }
    console.error('Error adding staff:', error.message);
    res.status(500).json({ message: 'Failed to add staff member' });
  }
}

// PUT /api/staff/:id
// Body: { full_name, username, role, phone, is_active, password (optional: sets a new password) }
async function updateStaff(req, res) {
  try {
    const data = req.body || {};
    const validationError = validateStaff(data, false);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }
    if (!Number.isInteger(Number(req.params.id))) {
      return res.status(404).json({ message: 'Staff member not found' });
    }

    const current = await pool.query('SELECT id, role, is_active FROM users WHERE id = $1', [req.params.id]);
    if (current.rowCount === 0) {
      return res.status(404).json({ message: 'Staff member not found' });
    }
    const target = current.rows[0];
    const newRole = data.role;
    const isActive = data.is_active !== false;

    if (!canManageAccount(req.user, target.role) || !canManageAccount(req.user, newRole)) {
      return res.status(403).json({ message: 'Only the owner can change manager and owner accounts' });
    }
    if (target.id === req.user.id && (newRole !== target.role || !isActive)) {
      return res.status(400).json({ message: 'You cannot change your own role or deactivate your own account' });
    }

    // Salary and joining date are only changed when they are sent
    const salary = optionalValue(data.monthly_salary);
    const joinedOn = optionalValue(data.joined_on);
    if (salary.change && !can(req.user.role, 'payroll.manage')) {
      return res.status(403).json({ message: 'Only the owner can set salaries' });
    }

    const newPassword = data.password ? String(data.password) : '';
    const result = await pool.query(
      `UPDATE users
       SET full_name = $1, username = $2, role = $3, phone = $4, is_active = $5,
           password_hash = COALESCE($6, password_hash),
           monthly_salary = CASE WHEN $8 THEN $9::numeric ELSE monthly_salary END,
           joined_on = CASE WHEN $10 THEN $11::date ELSE joined_on END
       WHERE id = $7
       RETURNING ${STAFF_COLUMNS}`,
      [
        String(data.full_name).trim(),
        String(data.username).trim().toLowerCase(),
        newRole,
        String(data.phone || '').trim() || null,
        isActive,
        newPassword ? await hashPassword(newPassword) : null,
        target.id,
        salary.change,
        salary.value === null ? null : Math.round(Number(salary.value) * 100) / 100,
        joinedOn.change,
        joinedOn.value,
      ]
    );

    // A changed role, a new password or a deactivated account signs that person out
    // everywhere (except the person making a change to their own account).
    if (target.id !== req.user.id && (newRole !== target.role || !isActive || newPassword)) {
      await pool.query('DELETE FROM sessions WHERE user_id = $1', [target.id]);
    }

    res.json({ message: 'Staff member updated successfully', staff: forViewer(result.rows[0], req.user) });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(400).json({ message: 'This username is already taken' });
    }
    console.error('Error updating staff:', error.message);
    res.status(500).json({ message: 'Failed to update staff member' });
  }
}

module.exports = { getAllStaff, createStaff, updateStaff };
