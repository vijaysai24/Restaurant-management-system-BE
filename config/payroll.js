// config/payroll.js
// The rules the monthly attendance report uses to count days, hours and pay.
// Change a number here and the report (and its payslips) follow straight away.
//
// How pay is worked out for one person and one month:
//   daily rate   = monthly salary / days in the month
//   hourly rate  = daily rate / standard hours
//   earned       = daily rate x days in the period (the whole month, or up to today,
//                  starting from the joining date for someone who joined mid-month)
//   unpaid days  = days in the period - days worked - paid days off
//                  (a half day counts as half a day worked)
//   overtime pay = hours beyond the standard day x hourly rate x overtime multiplier
//   net pay      = earned - unpaid days x daily rate + overtime pay

const PAYROLL_RULES = {
  shiftStart: '11:00',      // when the working day starts
  graceMinutes: 15,         // arriving later than shiftStart + graceMinutes counts as late
  standardHours: 11,        // a full working day; time beyond this is overtime
  halfDayHours: 5,          // a shift shorter than this counts as half a day
  paidDaysOffPerMonth: 4,   // weekly offs: this many absences a month are not deducted
  overtimeMultiplier: 1.5,  // overtime is paid at 1.5 x the hourly rate
};

module.exports = { PAYROLL_RULES };
