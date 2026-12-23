// routes/foodItemRoutes.js
// Connects each food item URL to the controller function that handles it.
// These paths are added after "/api/food-items" (see server.js).
// "/price-changes" must come before "/:id", otherwise Express would treat it as an id.

const express = require('express');
const { authorize } = require('../middleware/auth');
const {
  getAllFoodItems,
  getPriceChanges,
  getFoodItemById,
  createFoodItem,
  updateFoodItem,
  deleteFoodItem,
} = require('../controllers/foodItemController');

const router = express.Router();

router.get('/', authorize('menu.view'), getAllFoodItems);                     // GET    /api/food-items
router.get('/price-changes', authorize('prices.history'), getPriceChanges);   // GET    /api/food-items/price-changes
router.get('/:id', authorize('menu.view'), getFoodItemById);                  // GET    /api/food-items/5
router.post('/', authorize('menu.manage'), createFoodItem);                   // POST   /api/food-items
router.put('/:id', authorize('menu.manage'), updateFoodItem);                 // PUT    /api/food-items/5  (a new price also needs menu.price)
router.delete('/:id', authorize('menu.manage'), deleteFoodItem);              // DELETE /api/food-items/5

module.exports = router;
