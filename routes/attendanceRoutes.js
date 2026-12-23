// routes/attendanceRoutes.js
// Staff attendance. These paths are added after "/api/attendance" (see server.js).

const express = require('express');
const { authorize } = require('../middleware/auth');
const {
  getTodayAttendance,
  checkIn,
  checkOut,
  getAttendanceHistory,
  getMonthlyReport,
} = require('../controllers/attendanceController');

const router = express.Router();

router.get('/', authorize('attendance.view'), getAttendanceHistory);        // GET  /api/attendance?days=7
router.get('/monthly', authorize('attendance.view'), getMonthlyReport);     // GET  /api/attendance/monthly?month=2026-12
router.get('/today', authorize('attendance.record'), getTodayAttendance);   // GET  /api/attendance/today
router.post('/check-in', authorize('attendance.record'), checkIn);          // POST /api/attendance/check-in
router.post('/check-out', authorize('attendance.record'), checkOut);        // POST /api/attendance/check-out

module.exports = router;
