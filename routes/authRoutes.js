// routes/authRoutes.js
// Signing in and out. These paths are added after "/api/auth" (see server.js).
// Signing in is the only route in the whole API that works without a token.

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { login, getCurrentUser, logout, changePassword } = require('../controllers/authController');

const router = express.Router();

router.post('/login', login);                                   // POST /api/auth/login
router.get('/me', authenticate, getCurrentUser);                // GET  /api/auth/me
router.post('/logout', authenticate, logout);                   // POST /api/auth/logout
router.post('/change-password', authenticate, changePassword);  // POST /api/auth/change-password

module.exports = router;
