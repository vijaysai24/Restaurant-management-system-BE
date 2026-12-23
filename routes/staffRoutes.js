// routes/staffRoutes.js
// Staff accounts. These paths are added after "/api/staff" (see server.js).

const express = require('express');
const { authorize } = require('../middleware/auth');
const { getAllStaff, createStaff, updateStaff } = require('../controllers/staffController');

const router = express.Router();

router.get('/', authorize('staff.view'), getAllStaff);       // GET  /api/staff
router.post('/', authorize('staff.manage'), createStaff);    // POST /api/staff
router.put('/:id', authorize('staff.manage'), updateStaff);  // PUT  /api/staff/5

module.exports = router;
