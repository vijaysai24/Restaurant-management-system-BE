// routes/orderRoutes.js
// Connects each order URL to the controller function that handles it.
// These paths are added after "/api/orders" (see server.js).
// The fixed paths (/counts, /pricing, /promo) must come before "/:id",
// otherwise Express would treat the word "counts" as an order id.

const express = require('express');
const { authorize } = require('../middleware/auth');
const {
  getAllOrders,
  getOrderCounts,
  getPricing,
  checkPromoCode,
  getOrderById,
  createOrder,
  updateOrderStatus,
} = require('../controllers/orderController');

const router = express.Router();

// Everyone can look at orders. Only the cashier takes and processes them.
router.get('/', authorize('orders.view'), getAllOrders);                       // GET   /api/orders?status=active
router.get('/counts', authorize('orders.view'), getOrderCounts);               // GET   /api/orders/counts
router.get('/pricing', authorize('orders.create'), getPricing);                // GET   /api/orders/pricing
router.get('/promo/:code', authorize('orders.create'), checkPromoCode);        // GET   /api/orders/promo/WELCOME10
router.get('/:id', authorize('orders.view'), getOrderById);                    // GET   /api/orders/5
router.post('/', authorize('orders.create'), createOrder);                     // POST  /api/orders
router.patch('/:id/status', authorize('orders.process'), updateOrderStatus);   // PATCH /api/orders/5/status

module.exports = router;
