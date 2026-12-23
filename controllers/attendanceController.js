// controllers/attendanceController.js
// Staff attendance: check-in and check-out times, one record per person per day.
//
// The cashier (or a manager) records attendance at the counter for any staff member.
// Owners and managers can also look at the history and the monthly report,
// and the owner sees the pay worked out from it (config/payroll.js).
//
// A shift that runs past midnight is still "open" the next morning, so check-out
// closes the person's latest open record instead of looking only at today's date.

const pool = require('../config/db');
const { can } = require('../config/permissions');
const { PAYROLL_RULES } = require('../config/payroll');

// An open check-in older than 18 hours is treated as forgotten, not as a running shift
const OPEN_RECORD = `attendance.check_out IS NULL AND attendance.check_in > CURRENT_TIMESTAMP - INTERVAL '18 hours'`;

// GET /api/attendance/today
// Every active staff member with today's record (check_in is null if they have not arrived).
// Only names and roles are returned, so the cashier does not see phone numbers or usernames.
async function getTodayAttendance(req, res) {
  try {
    const result = await pool.query(
      `SELECT users.id AS user_id, users.full_name, users.role,
              record.id AS attendance_id, record.check_in, record.check_out
       FROM users
       LEFT JOIN LATERAL (
         SELECT * FROM attendance
         WHERE attendance.user_id = users.id
           AND (attendance.work_date = CURRENT_DATE OR (${OPEN_RECORD}))
         ORDER BY attendance.check_in DESC
         LIMIT 1
       ) AS record ON true
       WHERE users.is_active
       ORDER BY users.full_name`
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching attendance:', error.message);
    res.status(500).json({ message: 'Failed to fetch attendance' });
  }
}

// Finds the active staff member named in the request body, or returns null.
async function findStaffMember(userId) {
  if (!userId || !Number.isInteger(Number(userId))) return null;
  const result = await pool.query('SELECT id, full_name FROM users WHERE id = $1 AND is_active', [userId]);
  return result.rows[0] || null;
}

// POST /api/attendance/check-in
// Body: { user_id }
async function checkIn(req, res) {
  try {
    const staff = await findStaffMember((req.body || {}).user_id);
    if (!staff) {
      return res.status(404).json({ message: 'Staff member not found' });
    }

    const open = await pool.query(`SELECT id FROM attendance WHERE user_id = $1 AND ${OPEN_RECORD}`, [staff.id]);
    if (open.rowCount > 0) {
      return res.status(400).json({ message: `${staff.full_name} is already checked in` });
    }

    // The table allows one record per person per day (UNIQUE user_id + work_date)
    const result = await pool.query(
      `INSERT INTO attendance (user_id, recorded_by) VALUES ($1, $2)
       ON CONFLICT (user_id, work_date) DO NOTHING
       RETURNING *`,
      [staff.id, req.user.id]
    );
    if (result.rowCount === 0) {
      return res.status(400).json({ message: `${staff.full_name}'s attendance for today is already recorded` });
    }

    res.status(201).json({ message: `${staff.full_name} checked in`, attendance: result.rows[0] });
  } catch (error) {
    console.error('Error checking in:', error.message);
    res.status(500).json({ message: 'Failed to record the check-in' });
  }
}

// POST /api/attendance/check-out
// Body: { user_id }
async function checkOut(req, res) {
  try {
    const staff = await findStaffMember((req.body || {}).user_id);
    if (!staff) {
      return res.status(404).json({ message: 'Staff member not found' });
    }

    const result = await pool.query(
      `UPDATE attendance
       SET check_out = CURRENT_TIMESTAMP, checked_out_by = $2
       WHERE id = (
         SELECT id FROM attendance
         WHERE user_id = $1 AND ${OPEN_RECORD}
         ORDER BY check_in DESC
         LIMIT 1
       )
       RETURNING *`,
      [staff.id, req.user.id]
    );
    if (result.rowCount === 0) {
      return res.status(400).json({ message: `${staff.full_name} is not checked in` });
    }

    res.json({ message: `${staff.full_name} checked out`, attendance: result.rows[0] });
  } catch (error) {
    console.error('Error checking out:', error.message);
    res.status(500).json({ message: 'Failed to record the check-out' });
  }
}

// GET /api/attendance?days=7&user_id=3
// Attendance history, newest first (owner and manager only).
async function getAttendanceHistory(req, res) {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 365);
  const values = [days];
  let userFilter = '';

  if (req.query.user_id) {
    if (!Number.isInteger(Number(req.query.user_id))) {
      return res.status(400).json({ message: 'Unknown staff member' });
    }
    values.push(Number(req.query.user_id));
    userFilter = 'AND attendance.user_id = $2';
  }

  try {
    const result = await pool.query(
      `SELECT attendance.id, attendance.user_id,
              TO_CHAR(attendance.work_date, 'YYYY-MM-DD') AS work_date,
              attendance.check_in, attendance.check_out,
              users.full_name, users.role,
              recorder.full_name AS recorded_by_name
       FROM attendance
       JOIN users ON users.id = attendance.user_id
       LEFT JOIN users AS recorder ON recorder.id = attendance.recorded_by
       WHERE attendance.work_date >= CURRENT_DATE - ($1::int - 1) ${userFilter}
       ORDER BY attendance.work_date DESC, attendance.check_in DESC
       LIMIT 1000`,
      values
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching attendance history:', error.message);
    res.status(500).json({ message: 'Failed to fetch attendance history' });
  }
}

// ---------- Monthly report and payroll ----------

function pad(number) {
  return String(number).padStart(2, '0');
}

// A date as "2026-12-23" in the server's own time zone
function toDateText(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function round(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

// "11:00" -> 660 (minutes after midnight)
function toMinutes(timeText) {
  const [hours, minutes] = timeText.split(':').map(Number);
  return hours * 60 + minutes;
}

// One day of one person: what happened and how long they worked.
//   status: present | half | absent | upcoming (later this month) | not_joined | left
function describeDay(date, record, rules, todayText) {
  if (!record) return { date, status: null };

  const checkIn = new Date(record.check_in);
  const checkOut = record.check_out ? new Date(record.check_out) : null;
  const hours = checkOut ? (checkOut - checkIn) / 3600000 : null;
  const arrivedAt = checkIn.getHours() * 60 + checkIn.getMinutes();

  return {
    date,
    status: hours !== null && hours < rules.halfDayHours ? 'half' : 'present',
    check_in: record.check_in,
    check_out: record.check_out,
    hours: hours === null ? null : round(hours),
    late: arrivedAt > toMinutes(rules.shiftStart) + rules.graceMinutes,
    overtime: hours === null ? 0 : round(Math.max(0, hours - rules.standardHours)),
    // A shift from an earlier day that was never closed: someone forgot to check out
    missing_checkout: !checkOut && date < todayText,
  };
}

// GET /api/attendance/monthly?month=2026-12
// Attendance for every staff member for one month: a day-by-day register, totals,
// and (for roles with payroll.view) the pay worked out with config/payroll.js.
async function getMonthlyReport(req, res) {
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const month = String(req.query.month || currentMonth);

  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < '2000-01') {
    return res.status(400).json({ message: 'Choose a month, for example 2026-12' });
  }
  if (month > currentMonth) {
    return res.status(400).json({ message: 'This month has not started yet' });
  }

  const [year, monthNumber] = month.split('-').map(Number);
  const daysInMonth = new Date(year, monthNumber, 0).getDate();
  const isCurrentMonth = month === currentMonth;
  // The last day that has happened: today for the current month, otherwise the month's last day
  const lastDay = isCurrentMonth ? now.getDate() : daysInMonth;
  const todayText = toDateText(now);
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${pad(daysInMonth)}`;

  const rules = PAYROLL_RULES;
  const showPay = can(req.user.role, 'payroll.view');

  try {
    const [usersResult, recordsResult] = await Promise.all([
      pool.query(
        `SELECT id, full_name, role, is_active, monthly_salary,
                TO_CHAR(joined_on, 'YYYY-MM-DD') AS joined_on
         FROM users
         ORDER BY CASE role WHEN 'owner' THEN 1 WHEN 'manager' THEN 2 ELSE 3 END, full_name`
      ),
      pool.query(
        `SELECT user_id, TO_CHAR(work_date, 'YYYY-MM-DD') AS work_date, check_in, check_out
         FROM attendance
         WHERE work_date BETWEEN $1 AND $2`,
        [monthStart, monthEnd]
      ),
    ]);

    // records["5|2026-12-03"] = that person's record for that day
    const records = new Map();
    const lastRecordDay = new Map(); // user id -> last day of the month they came in
    recordsResult.rows.forEach((row) => {
      records.set(`${row.user_id}|${row.work_date}`, row);
      const day = Number(row.work_date.slice(8));
      lastRecordDay.set(row.user_id, Math.max(lastRecordDay.get(row.user_id) || 0, day));
    });

    const staff = [];

    for (const person of usersResult.rows) {
      // Someone who left (deactivated) is only listed for months they worked in,
      // and their period ends on the last day they came in.
      if (!person.is_active && !lastRecordDay.has(person.id)) continue;
      // Someone who joins after this month (or later this month) is not listed yet
      if (person.joined_on && person.joined_on > `${month}-${pad(lastDay)}`) continue;

      const firstDay = person.joined_on && person.joined_on > monthStart ? Number(person.joined_on.slice(8)) : 1;
      const endDay = person.is_active ? lastDay : lastRecordDay.get(person.id);

      const days = [];
      for (let day = 1; day <= daysInMonth; day++) {
        const date = `${month}-${pad(day)}`;
        const described = describeDay(date, records.get(`${person.id}|${date}`), rules, todayText);
        if (!described.status) {
          if (day > lastDay) described.status = 'upcoming';
          else if (day < firstDay) described.status = 'not_joined';
          else if (day > endDay) described.status = 'left';
          else described.status = 'absent';
        }
        days.push(described);
      }

      const counted = days.filter((day) => ['present', 'half', 'absent'].includes(day.status));
      const fullDays = days.filter((day) => day.status === 'present').length;
      const halfDays = days.filter((day) => day.status === 'half').length;
      const absentDays = days.filter((day) => day.status === 'absent').length;
      const withHours = days.filter((day) => day.hours !== null && day.hours !== undefined);
      const totalHours = withHours.reduce((sum, day) => sum + day.hours, 0);
      const overtimeHours = days.reduce((sum, day) => sum + (day.overtime || 0), 0);

      const periodDays = counted.length;
      const daysWorked = fullDays + halfDays / 2;
      const paidDaysOff = Math.min(
        Math.round((rules.paidDaysOffPerMonth * periodDays) / daysInMonth),
        periodDays - daysWorked
      );
      const unpaidDays = Math.max(0, periodDays - daysWorked - paidDaysOff);

      const summary = {
        user_id: person.id,
        full_name: person.full_name,
        role: person.role,
        is_active: person.is_active,
        joined_on: person.joined_on,
        period_days: periodDays,
        days_worked: daysWorked,
        full_days: fullDays,
        half_days: halfDays,
        absent_days: absentDays,
        paid_days_off: paidDaysOff,
        unpaid_days: unpaidDays,
        late_days: days.filter((day) => day.late).length,
        missing_checkouts: days.filter((day) => day.missing_checkout).length,
        total_hours: round(totalHours, 1),
        overtime_hours: round(overtimeHours, 1),
        average_hours: withHours.length > 0 ? round(totalHours / withHours.length, 1) : 0,
        attendance_rate: periodDays > 0 ? round((daysWorked / periodDays) * 100, 1) : null,
        days,
        pay: null,
      };

      if (showPay && person.monthly_salary !== null) {
        const salary = Number(person.monthly_salary);
        const dailyRate = salary / daysInMonth;
        const hourlyRate = dailyRate / rules.standardHours;
        const earned = dailyRate * periodDays;
        const deduction = dailyRate * unpaidDays;
        const overtimePay = overtimeHours * hourlyRate * rules.overtimeMultiplier;

        summary.pay = {
          monthly_salary: salary,
          daily_rate: round(dailyRate),
          hourly_rate: round(hourlyRate),
          earned: round(earned),
          deduction: round(deduction),
          overtime_pay: round(overtimePay),
          net_pay: round(Math.max(0, earned - deduction + overtimePay)),
        };
      }

      staff.push(summary);
    }

    const sum = (pick) => round(staff.reduce((total, person) => total + pick(person), 0));
    const withPay = staff.filter((person) => person.pay);

    res.json({
      month,
      days_in_month: daysInMonth,
      last_day: lastDay,
      is_complete: !isCurrentMonth,
      rules,
      show_pay: showPay,
      staff,
      totals: {
        staff: staff.length,
        period_days: sum((person) => person.period_days),
        days_worked: sum((person) => person.days_worked),
        absent_days: sum((person) => person.absent_days),
        unpaid_days: sum((person) => person.unpaid_days),
        late_days: sum((person) => person.late_days),
        missing_checkouts: sum((person) => person.missing_checkouts),
        total_hours: round(sum((person) => person.total_hours), 1),
        overtime_hours: round(sum((person) => person.overtime_hours), 1),
        pay: showPay
          ? {
              staff_paid: withPay.length,
              earned: round(withPay.reduce((total, person) => total + person.pay.earned, 0)),
              deduction: round(withPay.reduce((total, person) => total + person.pay.deduction, 0)),
              overtime_pay: round(withPay.reduce((total, person) => total + person.pay.overtime_pay, 0)),
              net_pay: round(withPay.reduce((total, person) => total + person.pay.net_pay, 0)),
            }
          : null,
      },
    });
  } catch (error) {
    console.error('Error building the monthly attendance report:', error.message);
    res.status(500).json({ message: 'Failed to load the monthly report' });
  }
}

module.exports = { getTodayAttendance, checkIn, checkOut, getAttendanceHistory, getMonthlyReport };
