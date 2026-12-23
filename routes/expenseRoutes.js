// routes/expenseRoutes.js
// Expenses. These paths are added after "/api/expenses" (see server.js).
// "/summary" must come before "/:id", otherwise Express would treat it as an id.

const express = require('express');
const { authorize } = require('../middleware/auth');
const {
  getAllExpenses,
  getExpenseSummary,
  createExpense,
  updateExpense,
  deleteExpense,
} = require('../controllers/expenseController');

const router = express.Router();

router.get('/', authorize('expenses.view'), getAllExpenses);              // GET    /api/expenses?days=30
router.get('/summary', authorize('expenses.view'), getExpenseSummary);    // GET    /api/expenses/summary?days=30
router.post('/', authorize('expenses.manage'), createExpense);            // POST   /api/expenses
router.put('/:id', authorize('expenses.manage'), updateExpense);          // PUT    /api/expenses/5
router.delete('/:id', authorize('expenses.delete'), deleteExpense);       // DELETE /api/expenses/5  (owner only)

module.exports = router;
