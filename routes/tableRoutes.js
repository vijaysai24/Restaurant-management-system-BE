// routes/tableRoutes.js
// Connects each dining table URL to the controller function that handles it.
// These paths are added after "/api/tables" (see server.js).

const express = require('express');
const { authorize } = require('../middleware/auth');
const {
  getAllTables,
  createTable,
  updateTable,
  updateTableStatus,
  deleteTable,
} = require('../controllers/tableController');

const router = express.Router();

router.get('/', authorize('tables.view'), getAllTables);                      // GET    /api/tables
router.post('/', authorize('tables.manage'), createTable);                    // POST   /api/tables
router.put('/:id', authorize('tables.manage'), updateTable);                  // PUT    /api/tables/5
router.patch('/:id/status', authorize('tables.status'), updateTableStatus);   // PATCH  /api/tables/5/status
router.delete('/:id', authorize('tables.manage'), deleteTable);               // DELETE /api/tables/5

module.exports = router;
