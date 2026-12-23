// config/permissions.js
// Role-Based Access Control (RBAC) in one place.
//
// Every action in the app has a permission name (for example "orders.create"),
// and each permission lists the roles that are allowed to do it.
// The routes check these with authorize('orders.create') (see middleware/auth.js),
// and the frontend receives the signed-in user's permission list at login,
// so the server and the screens always follow the same rules.
//
// To change what a role can do, edit the lists below. Nothing else needs to change.

const ROLES = {
  owner: 'Restaurant Owner',
  manager: 'Restaurant Manager',
  cashier: 'Cashier',
};

const EVERYONE = ['owner', 'manager', 'cashier'];
const MANAGEMENT = ['owner', 'manager'];

const PERMISSIONS = {
  // ----- Customer orders -----
  // Owners and managers can watch orders, but only the cashier takes and processes them.
  'orders.view': EVERYONE,
  'orders.create': ['cashier'],    // place an order at the Point of Sale (billing, promo codes)
  'orders.process': ['cashier'],   // move an order forward, complete it or cancel it

  // ----- Dining tables -----
  'tables.view': EVERYONE,
  'tables.status': EVERYONE,       // reserve or free a table
  'tables.manage': MANAGEMENT,     // add, edit and delete tables

  // ----- Menu -----
  'menu.view': EVERYONE,           // read dishes, prices and categories
  'menu.manage': MANAGEMENT,       // add, edit and delete dishes and categories
  'menu.price': MANAGEMENT,        // change the price of a dish
  'prices.history': MANAGEMENT,    // see who changed which price, and when

  // ----- Business information -----
  'reports.view': MANAGEMENT,      // sales, revenue and best sellers

  // ----- Inventory -----
  'inventory.view': MANAGEMENT,    // stock levels and stock history
  'inventory.manage': MANAGEMENT,  // add items, record purchases, usage, wastage and stock counts

  // ----- Expenses -----
  'expenses.view': MANAGEMENT,     // expenses and profit
  'expenses.manage': MANAGEMENT,   // record and edit expenses
  'expenses.delete': ['owner'],    // only the owner can delete a recorded expense

  // ----- Staff -----
  'staff.view': MANAGEMENT,
  'staff.manage': MANAGEMENT,      // managers can only manage cashier accounts (see staffController)
  'attendance.record': EVERYONE,   // check staff in and out
  'attendance.view': MANAGEMENT,   // attendance history and the monthly attendance report

  // ----- Payroll -----
  'payroll.view': ['owner'],       // salaries and pay in the monthly report and on the Staff page
  'payroll.manage': ['owner'],     // set a staff member's monthly salary
};

// can('cashier', 'orders.create') -> true
function can(role, permission) {
  const allowedRoles = PERMISSIONS[permission];
  return Boolean(allowedRoles && allowedRoles.includes(role));
}

// Every permission a role has, e.g. ['orders.view', 'orders.create', ...]
function permissionsFor(role) {
  return Object.keys(PERMISSIONS).filter((permission) => can(role, permission));
}

module.exports = { ROLES, PERMISSIONS, can, permissionsFor };
