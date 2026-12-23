// routes/categoryRoutes.js
// Connects each category URL to the controller function that handles it.
// These paths are added after "/api/categories" (see server.js).

const express = require('express');
const { authorize } = require('../middleware/auth');
const {
  getAllCategories,
  createCategory,
  updateCategory,
  deleteCategory,
} = require('../controllers/categoryController');

const router = express.Router();

router.get('/', authorize('menu.view'), getAllCategories);         // GET    /api/categories
router.post('/', authorize('menu.manage'), createCategory);        // POST   /api/categories
router.put('/:id', authorize('menu.manage'), updateCategory);      // PUT    /api/categories/5
router.delete('/:id', authorize('menu.manage'), deleteCategory);   // DELETE /api/categories/5

module.exports = router;
