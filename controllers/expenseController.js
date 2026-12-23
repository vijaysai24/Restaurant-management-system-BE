// controllers/expenseController.js
// Expenses: money paid out by the restaurant (rent, salaries, ingredients, electricity, ...).
// Together with the sales from the orders table, this gives the profit for a period.
//
// Owner and manager can view and record expenses. Only the owner can delete one
// (see config/permissions.js), so a recorded payment cannot quietly disappear.

const pool = require('../config/db');

const EXPENSE_CATEGORIES = [
  'Ingredients',
  'Salaries',
  'Rent',
  'Utilities',
  'Maintenance',
  'Marketing',
  'Supplies',
  'Other',
];
const PAYMENT_METHODS = ['cash', 'card', 'upi', 'bank_transfer'];
const MAX_AMOUNT = 10000000;

function toNumber(value) {
  return Number(value) || 0;
}

// "2026-12-23" in the server's own time zone
function todayText() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// Returns an error message if something is wrong, otherwise returns null.
function validateExpense(data) {
  const description = String(data.description || '').trim();
  const amount = Number(data.amount);
  const date = String(data.expense_date || '');

  if (!EXPENSE_CATEGORIES.includes(data.category)) return 'Please choose a category';
  if (description === '') return 'Description is required';
  if (description.length > 200) return 'Description must be 200 characters or less';
  if (data.amount === '' || data.amount === undefined || isNaN(data.amount) || amount <= 0) {
    return 'Amount must be more than 0';
  }
  if (amount > MAX_AMOUNT) return 'Amount is too large';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(`${date}T00:00:00`).getTime())) {
    return 'Please choose a valid date';
  }
  if (date > todayText()) return 'The date cannot be in the future';
  if (!PAYMENT_METHODS.includes(data.payment_method)) return 'Please choose a payment method';
  if (data.paid_to && String(data.paid_to).trim().length > 100) return 'Paid to must be 100 characters or less';
  return null;
}

function getExpenseValues(data) {
  return [
    data.category,
    String(data.description).trim(),
    Math.round(Number(data.amount) * 100) / 100,
    data.expense_date,
    data.payment_method,
    data.paid_to ? String(data.paid_to).trim() : null,
  ];
}

// Period: "today and the days before it", the same as the sales reports
function readDays(query) {
  return Math.min(Math.max(parseInt(query.days, 10) || 30, 1), 365);
}

// GET /api/expenses?days=30&category=Rent
async function getAllExpenses(req, res) {
  const days = readDays(req.query);
  const values = [days];
  let categoryFilter = '';

  if (req.query.category) {
    if (!EXPENSE_CATEGORIES.includes(req.query.category)) {
      return res.status(400).json({ message: 'Unknown expense category' });
    }
    values.push(req.query.category);
    categoryFilter = 'AND expenses.category = $2';
  }

  try {
    const result = await pool.query(
      `SELECT expenses.*,
              TO_CHAR(expenses.expense_date, 'YYYY-MM-DD') AS expense_date,
              users.full_name AS recorded_by_name,
              EXISTS (SELECT 1 FROM stock_movements WHERE stock_movements.expense_id = expenses.id) AS from_stock
       FROM expenses
       LEFT JOIN users ON users.id = expenses.recorded_by
       WHERE expenses.expense_date >= CURRENT_DATE - ($1::int - 1) ${categoryFilter}
       ORDER BY expenses.expense_date DESC, expenses.id DESC
       LIMIT 1000`,
      values
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching expenses:', error.message);
    res.status(500).json({ message: 'Failed to fetch expenses' });
  }
}

// GET /api/expenses/summary?days=30
// Expenses for the period, the period before it, per category, and the sales
// for the same period, so the page can show the profit.
async function getExpenseSummary(req, res) {
  const days = readDays(req.query);
  const IN_PERIOD = 'expense_date >= CURRENT_DATE - ($1::int - 1)';

  try {
    const [totals, previous, byCategory, sales] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0) AS total FROM expenses WHERE ${IN_PERIOD}`, [days]),
      pool.query(
        `SELECT COALESCE(SUM(amount), 0) AS total FROM expenses
         WHERE expense_date >= CURRENT_DATE - ($1::int * 2 - 1) AND expense_date < CURRENT_DATE - ($1::int - 1)`,
        [days]
      ),
      pool.query(
        `SELECT category, COUNT(*)::int AS count, SUM(amount) AS total
         FROM expenses WHERE ${IN_PERIOD}
         GROUP BY category ORDER BY total DESC`,
        [days]
      ),
      // The same rule as the sales reports: cancelled orders are not sales
      pool.query(
        `SELECT COALESCE(SUM(total), 0) AS revenue FROM orders
         WHERE status <> 'cancelled' AND created_at >= CURRENT_DATE - ($1::int - 1)`,
        [days]
      ),
    ]);

    const total = toNumber(totals.rows[0].total);
    const revenue = toNumber(sales.rows[0].revenue);

    res.json({
      days,
      total,
      count: totals.rows[0].count,
      previous_total: toNumber(previous.rows[0].total),
      revenue,
      profit: Math.round((revenue - total) * 100) / 100,
      by_category: byCategory.rows.map((row) => ({ ...row, total: toNumber(row.total) })),
    });
  } catch (error) {
    console.error('Error building expense summary:', error.message);
    res.status(500).json({ message: 'Failed to load the expense summary' });
  }
}

// POST /api/expenses
// Body: { category, description, amount, expense_date, payment_method, paid_to }
async function createExpense(req, res) {
  const data = req.body || {};
  const validationError = validateExpense(data);
  if (validationError) {
    return res.status(400).json({ message: validationError });
  }

  try {
    const result = await pool.query(
      `INSERT INTO expenses (category, description, amount, expense_date, payment_method, paid_to, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [...getExpenseValues(data), req.user.id]
    );
    res.status(201).json({ message: 'Expense recorded', expense: result.rows[0] });
  } catch (error) {
    console.error('Error recording expense:', error.message);
    res.status(500).json({ message: 'Failed to record the expense' });
  }
}

// PUT /api/expenses/:id
async function updateExpense(req, res) {
  const data = req.body || {};
  const validationError = validateExpense(data);
  if (validationError) {
    return res.status(400).json({ message: validationError });
  }

  try {
    const result = await pool.query(
      `UPDATE expenses
       SET category = $1, description = $2, amount = $3, expense_date = $4, payment_method = $5, paid_to = $6
       WHERE id = $7
       RETURNING *`,
      [...getExpenseValues(data), req.params.id]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ message: 'Expense not found' });
    }
    res.json({ message: 'Expense updated', expense: result.rows[0] });
  } catch (error) {
    if (error.code === '22P02') {
      return res.status(404).json({ message: 'Expense not found' });
    }
    console.error('Error updating expense:', error.message);
    res.status(500).json({ message: 'Failed to update the expense' });
  }
}

// DELETE /api/expenses/:id   (owner only)
async function deleteExpense(req, res) {
  try {
    const result = await pool.query('DELETE FROM expenses WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ message: 'Expense not found' });
    }
    res.json({ message: 'Expense deleted' });
  } catch (error) {
    if (error.code === '22P02') {
      return res.status(404).json({ message: 'Expense not found' });
    }
    console.error('Error deleting expense:', error.message);
    res.status(500).json({ message: 'Failed to delete the expense' });
  }
}

module.exports = { getAllExpenses, getExpenseSummary, createExpense, updateExpense, deleteExpense };
