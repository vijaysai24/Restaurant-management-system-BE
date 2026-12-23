// routes/inventoryRoutes.js
// Inventory and stock movements. These paths are added after "/api/inventory" (see server.js).
// "/movements" must come before "/:id", otherwise Express would treat it as an id.

const express = require('express');
const { authorize } = require('../middleware/auth');
const {
  getAllItems,
  getMovements,
  createItem,
  updateItem,
  deleteItem,
  recordMovement,
} = require('../controllers/inventoryController');

const router = express.Router();

router.get('/', authorize('inventory.view'), getAllItems);                        // GET    /api/inventory
router.get('/movements', authorize('inventory.view'), getMovements);              // GET    /api/inventory/movements
router.post('/', authorize('inventory.manage'), createItem);                      // POST   /api/inventory
router.put('/:id', authorize('inventory.manage'), updateItem);                    // PUT    /api/inventory/5
router.delete('/:id', authorize('inventory.manage'), deleteItem);                 // DELETE /api/inventory/5
router.post('/:id/movements', authorize('inventory.manage'), recordMovement);     // POST   /api/inventory/5/movements

module.exports = router;
