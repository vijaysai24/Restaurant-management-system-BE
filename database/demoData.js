// database/demoData.js
// Fills the app with recent demo data, so every dashboard has something to show.
// Run it with:  npm run demo-data      (run "npm run setup-db" first)
//
// What it adds (each step is skipped if that data is already there, so it is safe to run again):
//   1. A few more staff accounts (a second manager, two cashiers and one deactivated account).
//   2. Orders for the last two weeks up to right now, taken by the cashiers,
//      and orders for any earlier day in the last two months that has none.
//      Old sample orders that were left "in the kitchen" for days are marked completed.
//   3. Ten weeks of staff attendance (late arrivals, half days, a few missed check-outs),
//      including who is on shift today, and monthly salaries for the payroll report.//   4. A history of price changes made by the owner and the manager.
//   5. Two months of expenses: rent, salaries, utilities, maintenance, marketing, ingredients.
//   6. An inventory of ingredients and supplies, with two weeks of purchases, usage and wastage.
//      Each purchase is also recorded as an expense, the same way the Inventory page does it.
//
// It never changes a dish or a price. For existing accounts it only fills in a salary
// or joining date where none is set yet (step 2c).

require('dotenv').config({ quiet: true });

const pool = require('../config/db');
const { calculateOrderTotals, PROMO_CODES } = require('../config/pricing');
const { hashPassword } = require('../utils/passwords');
const { buildSampleOrders } = require('./sampleData');

// Every demo account gets this password. Change it before real use.
const DEMO_PASSWORD = 'Staff@123';

const EXTRA_STAFF = [
  { full_name: 'Meera Iyer', username: 'meera', role: 'manager', phone: '+91 98200 11223', is_active: true },
  { full_name: 'Priya Sharma', username: 'priya', role: 'cashier', phone: '+91 98200 44556', is_active: true },
  { full_name: 'Rohan Mehta', username: 'rohan', role: 'cashier', phone: '+91 98200 77889', is_active: true },
  { full_name: 'Sanjay Gupta', username: 'sanjay', role: 'cashier', phone: '+91 98200 33221', is_active: false },
];

// Price changes to show in the history: the dish, how much the price moved (in rupees),
// how many days ago, and who changed it. The dish keeps its current price: the history
// simply says the price used to be different.
const PRICE_CHANGES = [
  { dish: 'Butter Chicken', difference: 20, daysAgo: 19, by: 'manager' },
  { dish: 'Chicken Biryani', difference: 30, daysAgo: 16, by: 'manager' },
  { dish: 'Masala Chai', difference: 5, daysAgo: 12, by: 'owner' },
  { dish: 'Paneer Tikka', difference: 15, daysAgo: 9, by: 'manager' },
  { dish: 'Mango Lassi', difference: -10, daysAgo: 7, by: 'manager' },
  { dish: 'Garlic Naan', difference: 5, daysAgo: 4, by: 'owner' },
  { dish: 'Gulab Jamun', difference: -10, daysAgo: 2, by: 'manager' },
  { dish: 'Dal Makhani', difference: 20, daysAgo: 1, by: 'manager' },
];

// A tiny random number generator with a fixed starting point,
// so the demo data is the same every time.
function createRandom(seed) {
  let value = seed;
  return function random() {
    value = (value * 9301 + 49297) % 233280;
    return value / 233280;
  };
}

// A date as "2026-12-23" in the computer's own time zone
function toDateText(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

// Step 1: More staff accounts.
async function addStaff() {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  let added = 0;

  for (const person of EXTRA_STAFF) {
    const result = await pool.query(
      `INSERT INTO users (full_name, username, password_hash, role, phone, is_active, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP - INTERVAL '30 days')
       ON CONFLICT (username) DO NOTHING`,
      [person.full_name, person.username, passwordHash, person.role, person.phone, person.is_active]
    );
    added += result.rowCount;
  }

  console.log(
    added > 0
      ? `${added} staff accounts added (password for each: ${DEMO_PASSWORD})`
      : 'Demo staff accounts already exist'
  );
}

// Step 2: Orders for the last two weeks.
async function addOrders() {
  const recent = await pool.query(
    `SELECT COUNT(*)::int AS total FROM orders
     WHERE created_at >= CURRENT_DATE - 7 AND created_at < CURRENT_DATE`
  );
  if (recent.rows[0].total > 0) {
    console.log('Recent orders already exist, demo orders were skipped');
    return;
  }

  // Sample orders from long ago that were never finished would sit at the top
  // of the kitchen queue as "30 days ago". Close them.
  const stale = await pool.query(
    `UPDATE orders SET status = 'completed', updated_at = created_at + INTERVAL '40 minutes'
     WHERE status IN ('pending', 'preparing', 'ready') AND created_at < CURRENT_DATE - 1`
  );
  if (stale.rowCount > 0) {
    console.log(`${stale.rowCount} old unfinished sample orders marked as completed`);
  }

  const dishes = (await pool.query('SELECT id, name, price FROM food_items')).rows;
  const tables = (await pool.query('SELECT id, name FROM restaurant_tables')).rows;
  const cashiers = (await pool.query("SELECT id FROM users WHERE role = 'cashier' AND is_active ORDER BY id")).rows;
  if (dishes.length === 0 || tables.length === 0 || cashiers.length === 0) {
    console.log('No dishes, tables or cashiers yet: run "npm run setup-db" first');
    return;
  }

  const orders = buildSampleOrders(dishes, tables);

  for (const [index, order] of orders.entries()) {
    const totals = calculateOrderTotals(order.lines, order.promo_code ? PROMO_CODES[order.promo_code] : 0);
    const cashier = cashiers[index % cashiers.length];

    const orderResult = await pool.query(
      `INSERT INTO orders
         (customer_name, order_type, table_id, status, subtotal, discount, tax, total, promo_code, created_by, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
       RETURNING id`,
      [
        order.customer_name,
        order.order_type,
        order.table_id,
        order.status,
        totals.subtotal,
        totals.discount,
        totals.tax,
        totals.total,
        order.promo_code,
        cashier.id,
        order.created_at,
      ]
    );

    for (const line of order.lines) {
      await pool.query(
        `INSERT INTO order_items (order_id, food_item_id, item_name, unit_price, quantity)
         VALUES ($1, $2, $3, $4, $5)`,
        [orderResult.rows[0].id, line.food_item_id, line.item_name, line.unit_price, line.quantity]
      );
    }
  }

  // Make the floor plan match the orders: a table with an active order is occupied,
  // and an occupied table with no active order is free again.
  await pool.query(
    `UPDATE restaurant_tables SET status = 'occupied'
     WHERE id IN (SELECT table_id FROM orders
                  WHERE table_id IS NOT NULL AND status IN ('pending', 'preparing', 'ready'))`
  );
  await pool.query(
    `UPDATE restaurant_tables SET status = 'available'
     WHERE status = 'occupied'
       AND id NOT IN (SELECT table_id FROM orders
                      WHERE table_id IS NOT NULL AND status IN ('pending', 'preparing', 'ready'))`
  );

  console.log(`${orders.length} orders added for the last two weeks`);
}

// Step 2b: Fill any day in the last 60 days that has no orders at all, so the
// 30- and 90-day reports and the profit figures cover a full period.
async function addOrderHistory() {
  const dishes = (await pool.query('SELECT id, name, price FROM food_items')).rows;
  const tables = (await pool.query("SELECT id FROM restaurant_tables WHERE status <> 'reserved'")).rows;
  const cashiers = (await pool.query("SELECT id FROM users WHERE role = 'cashier' ORDER BY id")).rows;
  if (dishes.length === 0 || tables.length === 0 || cashiers.length === 0) return;

  const busyDays = new Set(
    (await pool.query(
      "SELECT DISTINCT TO_CHAR(created_at, 'YYYY-MM-DD') AS day FROM orders WHERE created_at >= CURRENT_DATE - 60"
    )).rows.map((row) => row.day)
  );

  const random = createRandom(31);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const names = ['Ananya Iyer', 'Rohit Sharma', 'Meera Nair', 'Vikram Rao', 'Sneha Kulkarni', 'Arjun Das', 'Isha Kapoor', 'Rahul Verma'];
  const now = new Date();
  let added = 0;

  for (let daysAgo = 60; daysAgo >= 1; daysAgo--) {
    const day = new Date(now);
    day.setDate(now.getDate() - daysAgo);
    if (busyDays.has(toDateText(day))) continue;

    const isWeekend = day.getDay() === 0 || day.getDay() === 6;
    const orderCount = (isWeekend ? 6 : 3) + Math.floor(random() * 4);

    for (let i = 0; i < orderCount; i++) {
      const createdAt = new Date(day);
      createdAt.setHours(random() < 0.45 ? 12 + Math.floor(random() * 3) : 19 + Math.floor(random() * 4), Math.floor(random() * 60), 0, 0);

      const lines = [];
      const lineCount = 1 + Math.floor(random() * 4);
      while (lines.length < lineCount) {
        const dish = pick(dishes);
        if (lines.some((line) => line.food_item_id === dish.id)) continue;
        lines.push({ food_item_id: dish.id, item_name: dish.name, unit_price: Number(dish.price), quantity: 1 + Math.floor(random() * 2) });
      }

      const typeRoll = random();
      const orderType = typeRoll < 0.6 ? 'dine_in' : typeRoll < 0.85 ? 'takeaway' : 'delivery';
      const promo = random() < 0.12 ? 'WELCOME10' : null;
      const totals = calculateOrderTotals(lines, promo ? PROMO_CODES[promo] : 0);

      const order = await pool.query(
        `INSERT INTO orders
           (customer_name, order_type, table_id, status, subtotal, discount, tax, total, promo_code, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamp, $11::timestamp + INTERVAL '45 minutes')
         RETURNING id`,
        [
          random() < 0.8 ? pick(names) : null,
          orderType,
          orderType === 'dine_in' ? pick(tables).id : null,
          random() < 0.08 ? 'cancelled' : 'completed',
          totals.subtotal,
          totals.discount,
          totals.tax,
          totals.total,
          promo,
          cashiers[(added + i) % cashiers.length].id,
          createdAt,
        ]
      );
      for (const line of lines) {
        await pool.query(
          'INSERT INTO order_items (order_id, food_item_id, item_name, unit_price, quantity) VALUES ($1, $2, $3, $4, $5)',
          [order.rows[0].id, line.food_item_id, line.item_name, line.unit_price, line.quantity]
        );
      }
    }
    added += orderCount;
  }

  console.log(added > 0 ? `${added} orders added to fill earlier days with no sales` : 'Order history is already complete');
}

// Step 2c: Salaries and joining dates, used by the monthly attendance report.
// Only filled in where none is set, so salaries you entered are never replaced.
const DEMO_SALARIES = {
  manager: 18000,
  meera: 16000,
  cashier: 12000,
  priya: 11000,
  rohan: 11000,
  sanjay: 10000,
};

// Rohan joined in the middle of last month, so his first month's pay is for part of the month
const JOINED_DAYS_AGO = { rohan: 41 };

// Sanjay's account is deactivated: he stopped coming in this many days ago
const LEFT_DAYS_AGO = 25;

// Extra minutes some people tend to arrive late by (the rest are usually on time)
const LATE_TENDENCY = { priya: 25, rohan: 15, sanjay: 30 };

async function addPayrollDetails() {
  let salaries = 0;
  for (const [username, salary] of Object.entries(DEMO_SALARIES)) {
    const result = await pool.query(
      'UPDATE users SET monthly_salary = $1 WHERE username = $2 AND monthly_salary IS NULL',
      [salary, username]
    );
    salaries += result.rowCount;
  }

  for (const [username, daysAgo] of Object.entries(JOINED_DAYS_AGO)) {
    await pool.query(
      'UPDATE users SET joined_on = CURRENT_DATE - $1::int WHERE username = $2 AND joined_on IS NULL',
      [daysAgo, username]
    );
  }

  console.log(salaries > 0 ? `Monthly salaries set for ${salaries} staff members` : 'Staff salaries are already set');
}

// Step 3: Attendance for every day of the last 10 weeks that has none yet.
async function addAttendance() {
  const staff = (await pool.query(
    "SELECT id, username, role, is_active, TO_CHAR(joined_on, 'YYYY-MM-DD') AS joined_on FROM users ORDER BY id"
  )).rows;
  const recorder = staff.find((person) => person.role === 'cashier' && person.is_active) || staff[0];
  if (!recorder) return;

  // Days that already have attendance are left alone
  const recordedDays = new Set(
    (await pool.query(
      "SELECT DISTINCT TO_CHAR(work_date, 'YYYY-MM-DD') AS day FROM attendance WHERE work_date >= CURRENT_DATE - 70"
    )).rows.map((row) => row.day)
  );

  const random = createRandom(7);
  const now = new Date();
  let added = 0;

  for (let daysAgo = 70; daysAgo >= 0; daysAgo--) {
    const day = new Date(now);
    day.setDate(now.getDate() - daysAgo);
    const dayText = toDateText(day);
    if (recordedDays.has(dayText)) continue;

    for (const person of staff) {
      if (person.joined_on && dayText < person.joined_on) continue;
      // A deactivated account stopped coming in about 25 days ago
      if (!person.is_active && daysAgo <= LEFT_DAYS_AGO) continue;

      // The owner comes in about every other day; everyone else has about one day off a week
      const dayOffChance = person.role === 'owner' ? 0.5 : 0.15;
      if (random() < dayOffChance) continue;

      // Arrive around 10:30 to 11:30 (some people tend to run later), leave 9:30 pm to 11:00 pm
      const lateness = LATE_TENDENCY[person.username] || 0;
      const checkIn = new Date(day);
      checkIn.setHours(10, 30 + Math.floor(random() * 55) + Math.floor(random() * lateness), 0, 0);
      let checkOut = new Date(day);
      checkOut.setHours(21, 30 + Math.floor(random() * 90), 0, 0);

      const roll = random();
      if (roll < 0.03) {
        // Now and then someone leaves early: a half day
        checkOut = new Date(checkIn.getTime() + (3 + random() * 1.5) * 3600000);
      } else if (roll < 0.05 && daysAgo > 0) {
        // ...or forgets to check out
        checkOut = null;
      }

      if (daysAgo === 0) {
        // Today: nobody can have arrived in the future, and most people are still on shift
        if (checkIn > now) continue;
        if (checkOut && checkOut > now) checkOut = null;
      }

      const result = await pool.query(
        `INSERT INTO attendance (user_id, work_date, check_in, check_out, recorded_by, checked_out_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, work_date) DO NOTHING`,
        [person.id, dayText, checkIn, checkOut, recorder.id, checkOut ? recorder.id : null]
      );
      added += result.rowCount;
    }
  }

  console.log(added > 0 ? `${added} attendance records added (up to 10 weeks back)` : 'Attendance records already exist');
}

// Step 4: Price change history.
async function addPriceChanges() {
  const users = (await pool.query("SELECT id, username FROM users WHERE username IN ('owner', 'manager')")).rows;
  let added = 0;

  for (const change of PRICE_CHANGES) {
    const dish = (await pool.query('SELECT id, name, price FROM food_items WHERE name = $1', [change.dish])).rows[0];
    const user = users.find((row) => row.username === change.by);
    if (!dish || !user) continue;

    // The current price is the "new" price; the old one was lower or higher by the difference
    const newPrice = Number(dish.price);
    const oldPrice = newPrice - change.difference;
    if (oldPrice <= 0) continue;

    // Skip a change that is already in the history (real changes made in the app are left alone)
    const existing = await pool.query(
      'SELECT 1 FROM price_changes WHERE food_item_id = $1 AND old_price = $2 AND new_price = $3',
      [dish.id, oldPrice, newPrice]
    );
    if (existing.rowCount > 0) continue;

    const changedAt = new Date();
    changedAt.setDate(changedAt.getDate() - change.daysAgo);
    changedAt.setHours(10 + (change.daysAgo % 6), 15 + change.daysAgo, 0, 0);

    await pool.query(
      `INSERT INTO price_changes (food_item_id, item_name, old_price, new_price, changed_by, changed_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [dish.id, dish.name, oldPrice, newPrice, user.id, changedAt]
    );
    added += 1;
  }

  console.log(added > 0 ? `${added} price changes added to the price history` : 'Demo price changes already exist');
}

// ---------- Step 5: Expenses ----------

// Fixed monthly costs, paid on a day of the month
const MONTHLY_EXPENSES = [
  { day: 1, category: 'Rent', description: 'Shop rent', amount: 15000, method: 'bank_transfer', paid_to: 'Kapoor Properties' },
  { day: 1, category: 'Salaries', description: 'Staff salaries', amount: 24000, method: 'bank_transfer', paid_to: 'Staff payroll' },
  { day: 5, category: 'Utilities', description: 'Electricity bill', amount: 3800, method: 'upi', paid_to: 'State Electricity Board' },
  { day: 8, category: 'Utilities', description: 'Water bill', amount: 600, method: 'upi', paid_to: 'Municipal Water Supply' },
  { day: 10, category: 'Utilities', description: 'Internet and phone', amount: 999, method: 'card', paid_to: 'FiberNet Broadband' },
  { day: 15, category: 'Marketing', description: 'Social media promotion', amount: 1500, method: 'card', paid_to: 'Instagram Ads' },
];

// Costs that happen now and then: [days ago, category, description, amount, method, paid to]
const OCCASIONAL_EXPENSES = [
  [52, 'Maintenance', 'Kitchen exhaust cleaning', 1800, 'cash', 'CleanAir Services'],
  [44, 'Supplies', 'Uniforms for new staff', 2400, 'card', 'StitchWell Garments'],
  [37, 'Maintenance', 'Refrigerator gas refill', 1500, 'cash', 'CoolTech Repairs'],
  [29, 'Marketing', 'Printed menus and flyers', 2200, 'upi', 'PrintPoint'],
  [23, 'Utilities', 'LPG cylinders', 1850, 'cash', 'Indane Gas Agency'],
  [18, 'Other', 'Pest control service', 1200, 'cash', 'SafeHome Pest Control'],
  [11, 'Utilities', 'LPG cylinders', 1850, 'cash', 'Indane Gas Agency'],
  [6, 'Maintenance', 'Tandoor repair', 1200, 'cash', 'Sharma Clay Works'],
  [3, 'Other', 'Trade licence renewal fee', 1500, 'bank_transfer', 'Municipal Corporation'],
];

async function addExpenses() {
  const existing = await pool.query('SELECT COUNT(*)::int AS total FROM expenses');
  if (existing.rows[0].total > 0) {
    console.log('Expenses already exist, demo expenses were skipped');
    return;
  }

  const users = (await pool.query("SELECT id, username FROM users WHERE username IN ('owner', 'manager')")).rows;
  const ownerId = (users.find((row) => row.username === 'owner') || users[0] || {}).id || null;
  const managerId = (users.find((row) => row.username === 'manager') || users[0] || {}).id || null;
  const random = createRandom(11);
  const now = new Date();
  const rows = [];

  // Day by day for the last 60 days
  for (let daysAgo = 60; daysAgo >= 0; daysAgo--) {
    const day = new Date(now);
    day.setDate(now.getDate() - daysAgo);

    MONTHLY_EXPENSES.filter((expense) => expense.day === day.getDate()).forEach((expense) => {
      const monthName = day.toLocaleDateString('en-IN', { month: 'long' });
      rows.push([expense.category, `${expense.description} · ${monthName}`, expense.amount, day, expense.method, expense.paid_to, ownerId]);
    });

    // Before the inventory existed (more than two weeks ago), ingredients were bought every other day
    if (daysAgo > 14 && daysAgo % 2 === 0) {
      const amount = 1700 + Math.round(random() * 6) * 100;
      rows.push(['Ingredients', 'Vegetables, dairy and groceries', amount, day, 'cash', 'Mandi Fresh Traders', managerId]);
    }
  }

  OCCASIONAL_EXPENSES.forEach(([daysAgo, category, description, amount, method, paidTo]) => {
    const day = new Date(now);
    day.setDate(now.getDate() - daysAgo);
    rows.push([category, description, amount, day, method, paidTo, managerId]);
  });

  for (const [category, description, amount, day, method, paidTo, recordedBy] of rows) {
    await pool.query(
      `INSERT INTO expenses (category, description, amount, expense_date, payment_method, paid_to, recorded_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [category, description, amount, toDateText(day), method, paidTo, recordedBy, day]
    );
  }

  console.log(`${rows.length} expenses added for the last two months`);
}

// ---------- Step 6: Inventory ----------

// stock: what is in stock today. use: used per day at a busy restaurant. buy: bought every "every" days.
// The demo restaurant serves only a few orders a day, so "use" and "buy" are scaled down
// by USAGE_SCALE to keep the ingredient bill in line with its sales.
// Items with a low "stock" are the ones the Inventory page shows as running low.
const INVENTORY = [
  { name: 'Chicken (boneless)', category: 'Meat & Poultry', unit: 'kg', stock: 14, reorder: 8, cost: 260, use: 4.5, buy: 18, every: 3, supplier: 'Fresh Farm Poultry' },
  { name: 'Chicken (with bone)', category: 'Meat & Poultry', unit: 'kg', stock: 5, reorder: 6, cost: 190, use: 2, buy: 10, every: 4, supplier: 'Fresh Farm Poultry' },
  { name: 'Paneer', category: 'Dairy', unit: 'kg', stock: 2.5, reorder: 5, cost: 380, use: 2.5, buy: 10, every: 3, supplier: 'Amul Distributor' },
  { name: 'Milk', category: 'Dairy', unit: 'L', stock: 18, reorder: 10, cost: 58, use: 9, buy: 20, every: 2, supplier: 'Amul Distributor' },
  { name: 'Fresh cream', category: 'Dairy', unit: 'L', stock: 1.5, reorder: 3, cost: 220, use: 1, buy: 4, every: 3, supplier: 'Amul Distributor' },
  { name: 'Butter', category: 'Dairy', unit: 'kg', stock: 6, reorder: 3, cost: 520, use: 1.2, buy: 5, every: 4, supplier: 'Amul Distributor' },
  { name: 'Curd', category: 'Dairy', unit: 'kg', stock: 7, reorder: 4, cost: 70, use: 3, buy: 10, every: 3, supplier: 'Amul Distributor' },
  { name: 'Basmati rice', category: 'Grains & Flour', unit: 'kg', stock: 42, reorder: 15, cost: 110, use: 4, buy: 50, every: 12, supplier: 'Agarwal Grain Store' },
  { name: 'Wheat flour (atta)', category: 'Grains & Flour', unit: 'kg', stock: 8, reorder: 10, cost: 42, use: 3, buy: 25, every: 7, supplier: 'Agarwal Grain Store' },
  { name: 'Refined flour (maida)', category: 'Grains & Flour', unit: 'kg', stock: 16, reorder: 8, cost: 38, use: 2, buy: 20, every: 9, supplier: 'Agarwal Grain Store' },
  { name: 'Black lentils (urad dal)', category: 'Grains & Flour', unit: 'kg', stock: 9, reorder: 4, cost: 135, use: 1, buy: 10, every: 10, supplier: 'Agarwal Grain Store' },
  { name: 'Onions', category: 'Vegetables', unit: 'kg', stock: 24, reorder: 10, cost: 35, use: 6, buy: 25, every: 4, supplier: 'Mandi Fresh Traders' },
  { name: 'Tomatoes', category: 'Vegetables', unit: 'kg', stock: 12, reorder: 8, cost: 40, use: 5, buy: 20, every: 4, supplier: 'Mandi Fresh Traders' },
  { name: 'Spinach', category: 'Vegetables', unit: 'kg', stock: 0, reorder: 3, cost: 30, use: 1.5, buy: 5, every: 3, supplier: 'Mandi Fresh Traders' },
  { name: 'Ginger-garlic paste', category: 'Spices', unit: 'kg', stock: 3, reorder: 1.5, cost: 160, use: 0.4, buy: 3, every: 7, supplier: 'Spice Bazaar' },
  { name: 'Garam masala', category: 'Spices', unit: 'kg', stock: 1.2, reorder: 0.5, cost: 720, use: 0.08, buy: 1, every: 14, supplier: 'Spice Bazaar' },
  { name: 'Cooking oil', category: 'Oils', unit: 'L', stock: 22, reorder: 10, cost: 145, use: 3, buy: 30, every: 9, supplier: 'Agarwal Grain Store' },
  { name: 'Ghee', category: 'Oils', unit: 'kg', stock: 4, reorder: 2, cost: 620, use: 0.4, buy: 4, every: 10, supplier: 'Amul Distributor' },
  { name: 'Mango pulp', category: 'Beverages', unit: 'kg', stock: 2, reorder: 3, cost: 180, use: 0.8, buy: 6, every: 6, supplier: 'Kesar Foods' },
  { name: 'Tea leaves', category: 'Beverages', unit: 'kg', stock: 2.5, reorder: 1, cost: 480, use: 0.15, buy: 2, every: 12, supplier: 'Spice Bazaar' },
  { name: 'Takeaway containers', category: 'Packaging', unit: 'pcs', stock: 180, reorder: 100, cost: 6, use: 25, buy: 300, every: 10, supplier: 'PackRight Supplies' },
  { name: 'Paper bags', category: 'Packaging', unit: 'pcs', stock: 70, reorder: 80, cost: 4, use: 15, buy: 200, every: 12, supplier: 'PackRight Supplies' },
  { name: 'Dishwash liquid', category: 'Cleaning', unit: 'L', stock: 6, reorder: 2, cost: 190, use: 0.5, buy: 5, every: 10, supplier: 'CleanCo Wholesale' },
];

const USAGE_SCALE = 0.15;

// Whole numbers for items counted in pieces, one decimal place for the rest
function roundFor(unit, value) {
  return ['pcs', 'pack', 'dozen', 'bottle'].includes(unit) ? Math.round(value) : Math.round(value * 10) / 10;
}

async function addInventory() {
  const existing = await pool.query('SELECT COUNT(*)::int AS total FROM inventory_items');
  if (existing.rows[0].total > 0) {
    console.log('Inventory already exists, demo inventory was skipped');
    return;
  }

  const manager = (await pool.query("SELECT id FROM users WHERE username = 'manager'")).rows[0];
  const managerId = manager ? manager.id : null;
  const random = createRandom(23);
  const now = new Date();
  let movementCount = 0;
  let purchaseCount = 0;

  for (const [index, item] of INVENTORY.entries()) {
    // Plan two weeks of movements, oldest first: purchases in the morning, usage at closing time
    const planned = [];
    for (let daysAgo = 13; daysAgo >= 0; daysAgo--) {
      const day = new Date(now);
      day.setDate(now.getDate() - daysAgo);

      // Low items have not been bought for a few days, so they are running out
      const isLow = item.stock <= item.reorder;
      if ((daysAgo + index) % item.every === 0 && !(isLow && daysAgo < 4)) {
        const at = new Date(day);
        at.setHours(9, 30 + Math.floor(random() * 50), 0, 0);
        if (at < now) planned.push({ type: 'purchase', amount: roundFor(item.unit, item.buy * USAGE_SCALE), at });
      }

      const at = new Date(day);
      at.setHours(22, 45, 0, 0);
      if (at < now) {
        const used = roundFor(item.unit, item.use * USAGE_SCALE * (0.75 + random() * 0.5));
        if (used > 0) planned.push({ type: 'usage', amount: used, at });
        // Now and then something spoils
        if (['Vegetables', 'Dairy'].includes(item.category) && random() < 0.12) {
          planned.push({ type: 'wastage', amount: roundFor(item.unit, item.use * USAGE_SCALE * 0.5), at: new Date(at.getTime() + 60000) });
        }
      }
    }

    // Work backwards from today's stock to find the stock before each movement.
    // A purchase can never be bigger than the stock straight after it.
    let after = item.stock;
    for (let i = planned.length - 1; i >= 0; i--) {
      const movement = planned[i];
      movement.after = roundFor(item.unit, after);
      if (movement.type === 'purchase') {
        movement.amount = roundFor(item.unit, Math.min(movement.amount, after));
        after -= movement.amount;
      } else {
        after += movement.amount;
      }
    }
    const opening = roundFor(item.unit, Math.max(0, after));

    const itemResult = await pool.query(
      `INSERT INTO inventory_items (name, category, unit, quantity, reorder_level, cost_per_unit, supplier, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP - INTERVAL '15 days')
       RETURNING id`,
      [item.name, item.category, item.unit, item.stock, item.reorder, item.cost, item.supplier]
    );
    const itemId = itemResult.rows[0].id;

    const openingAt = new Date(now);
    openingAt.setDate(now.getDate() - 14);
    openingAt.setHours(20, 0, 0, 0);
    await pool.query(
      `INSERT INTO stock_movements (item_id, movement_type, change, quantity_after, note, created_by, created_at)
       VALUES ($1, 'count', $2, $2, 'Opening stock', $3, $4)`,
      [itemId, opening, managerId, openingAt]
    );
    movementCount += 1;

    for (const movement of planned) {
      if (movement.amount <= 0) continue;

      let expenseId = null;
      if (movement.type === 'purchase') {
        const amount = Math.round(movement.amount * item.cost * 100) / 100;
        const category = ['Packaging', 'Cleaning'].includes(item.category) ? 'Supplies' : 'Ingredients';
        const expense = await pool.query(
          `INSERT INTO expenses (category, description, amount, expense_date, payment_method, paid_to, recorded_by, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id`,
          [category, `${item.name}: ${movement.amount} ${item.unit}`, amount, toDateText(movement.at), amount > 2000 ? 'upi' : 'cash', item.supplier, managerId, movement.at]
        );
        expenseId = expense.rows[0].id;
        purchaseCount += 1;
      }

      const change = movement.type === 'purchase' ? movement.amount : -movement.amount;
      const notes = { purchase: null, usage: 'Kitchen use', wastage: 'Spoiled' };
      await pool.query(
        `INSERT INTO stock_movements (item_id, movement_type, change, quantity_after, unit_cost, note, expense_id, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [itemId, movement.type, change, movement.after, movement.type === 'purchase' ? item.cost : null, notes[movement.type], expenseId, managerId, movement.at]
      );
      movementCount += 1;
    }
  }

  console.log(`${INVENTORY.length} inventory items added with ${movementCount} stock movements (${purchaseCount} purchases recorded as expenses)`);
}

async function addDemoData() {
  try {
    await addStaff();
    await addOrders();
    await addOrderHistory();
    await addPayrollDetails();
    await addAttendance();
    await addPriceChanges();
    await addExpenses();
    await addInventory();
    await pool.end();
    console.log('Demo data is ready. Sign in and open the dashboard.');
  } catch (error) {
    console.error('Adding demo data failed:', error.message);
    console.error('Run "npm run setup-db" first, and check the values in your .env file.');
    process.exit(1);
  }
}

addDemoData();
