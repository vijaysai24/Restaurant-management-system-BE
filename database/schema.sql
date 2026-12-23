-- ============================================================
-- Restaurant Management System - Database Tables
-- ============================================================
-- Run automatically by "npm run setup-db".
-- You can also paste this into pgAdmin's Query Tool and run it.
--
-- "IF NOT EXISTS" means running this file again will NOT delete your data.

-- One category (for example "Desserts") can have many food items.
CREATE TABLE IF NOT EXISTS categories (
  id          SERIAL PRIMARY KEY,               -- auto-increasing number: 1, 2, 3...
  name        VARCHAR(100) NOT NULL UNIQUE,     -- two categories cannot have the same name
  description TEXT,
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Every food item belongs to exactly one category.
CREATE TABLE IF NOT EXISTS food_items (
  id           SERIAL PRIMARY KEY,
  name         VARCHAR(150) NOT NULL,
  description  TEXT,

  -- Foreign key: must match an id in the categories table.
  -- ON DELETE RESTRICT stops a category from being deleted while it still has food items.
  category_id  INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,

  price        NUMERIC(10, 2) NOT NULL CHECK (price >= 0),  -- e.g. 249.50
  image_url    TEXT,                                        -- optional link to a picture
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================================
-- Restaurant operations: tables, orders and the dishes in each order
-- ============================================================

-- Dining tables. Named "restaurant_tables" because TABLE is a SQL keyword.
CREATE TABLE IF NOT EXISTS restaurant_tables (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(50) NOT NULL UNIQUE,                   -- e.g. "T1"
  seats      INTEGER NOT NULL CHECK (seats BETWEEN 1 AND 50),
  area       VARCHAR(50) NOT NULL DEFAULT 'Main hall',      -- e.g. "Terrace"
  status     VARCHAR(20) NOT NULL DEFAULT 'available'
             CHECK (status IN ('available', 'occupied', 'reserved')),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- One row per customer order. Money is calculated by the server, never trusted from the browser.
CREATE TABLE IF NOT EXISTS orders (
  id            SERIAL PRIMARY KEY,
  customer_name VARCHAR(100),                               -- empty for walk-in customers
  order_type    VARCHAR(20) NOT NULL
                CHECK (order_type IN ('dine_in', 'takeaway', 'delivery')),

  -- ON DELETE SET NULL: deleting a table keeps its old orders
  table_id      INTEGER REFERENCES restaurant_tables(id) ON DELETE SET NULL,

  status        VARCHAR(20) NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'preparing', 'ready', 'completed', 'cancelled')),
  subtotal      NUMERIC(10, 2) NOT NULL CHECK (subtotal >= 0),
  discount      NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax           NUMERIC(10, 2) NOT NULL CHECK (tax >= 0),
  total         NUMERIC(10, 2) NOT NULL CHECK (total >= 0),
  promo_code    VARCHAR(30),
  notes         TEXT,
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- The dishes inside an order. The name and price are copied at the time of ordering,
-- so old orders stay correct even if a dish is renamed, repriced or deleted later.
CREATE TABLE IF NOT EXISTS order_items (
  id           SERIAL PRIMARY KEY,
  order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  food_item_id INTEGER REFERENCES food_items(id) ON DELETE SET NULL,
  item_name    VARCHAR(150) NOT NULL,
  unit_price   NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
  quantity     INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 100)
);

-- Reports filter orders by date, so an index on created_at keeps them fast
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders (created_at);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items (order_id);

-- ============================================================
-- Staff accounts, sign-in, attendance and the price history (role-based access)
-- ============================================================

-- Everyone who can sign in. The role decides what they may do (backend/config/permissions.js).
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  full_name     VARCHAR(100) NOT NULL,
  username      VARCHAR(50) NOT NULL UNIQUE,                -- always saved in lower case
  password_hash TEXT NOT NULL,                              -- a scrypt hash, never the password itself
  role          VARCHAR(20) NOT NULL
                CHECK (role IN ('owner', 'manager', 'cashier')),
  phone         VARCHAR(20),
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,              -- false = cannot sign in any more
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- One row per signed-in browser. Only a hash of the token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL
);

-- Staff attendance: one record per person per day.
CREATE TABLE IF NOT EXISTS attendance (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date      DATE NOT NULL DEFAULT CURRENT_DATE,
  check_in       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  check_out      TIMESTAMP,                                  -- empty while the person is still at work
  recorded_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- who recorded the check-in
  checked_out_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (user_id, work_date)
);

-- Every change to a dish's price: old price, new price, who and when.
CREATE TABLE IF NOT EXISTS price_changes (
  id           SERIAL PRIMARY KEY,
  food_item_id INTEGER REFERENCES food_items(id) ON DELETE SET NULL,
  item_name    VARCHAR(150) NOT NULL,                       -- copied, so the row survives a deleted dish
  old_price    NUMERIC(10, 2) NOT NULL,
  new_price    NUMERIC(10, 2) NOT NULL,
  changed_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  changed_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Which cashier took each order (empty for orders made before sign-in existed)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_attendance_work_date ON attendance (work_date);
CREATE INDEX IF NOT EXISTS idx_price_changes_changed_at ON price_changes (changed_at);

-- ============================================================
-- Expenses and inventory
-- ============================================================

-- Money paid out by the restaurant. Together with the sales, this gives the profit.
CREATE TABLE IF NOT EXISTS expenses (
  id             SERIAL PRIMARY KEY,
  category       VARCHAR(30) NOT NULL
                 CHECK (category IN ('Ingredients', 'Salaries', 'Rent', 'Utilities',
                                     'Maintenance', 'Marketing', 'Supplies', 'Other')),
  description    VARCHAR(200) NOT NULL,
  amount         NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  expense_date   DATE NOT NULL DEFAULT CURRENT_DATE,
  payment_method VARCHAR(20) NOT NULL DEFAULT 'cash'
                 CHECK (payment_method IN ('cash', 'card', 'upi', 'bank_transfer')),
  paid_to        VARCHAR(100),                                -- e.g. the supplier or the landlord
  recorded_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Ingredients and supplies kept in stock
CREATE TABLE IF NOT EXISTS inventory_items (
  id            SERIAL PRIMARY KEY,
  name          VARCHAR(150) NOT NULL UNIQUE,
  category      VARCHAR(30) NOT NULL,
  unit          VARCHAR(10) NOT NULL,                          -- kg, L, pcs, ...
  quantity      NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  reorder_level NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),  -- "running low" at or below this
  cost_per_unit NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (cost_per_unit >= 0),  -- the latest purchase price
  supplier      VARCHAR(100),
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Every change to a stock level: what happened, by how much, and the stock afterwards
CREATE TABLE IF NOT EXISTS stock_movements (
  id             SERIAL PRIMARY KEY,
  item_id        INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  movement_type  VARCHAR(20) NOT NULL
                 CHECK (movement_type IN ('purchase', 'usage', 'wastage', 'count')),
  change         NUMERIC(12, 3) NOT NULL,                      -- + received, - used or wasted
  quantity_after NUMERIC(12, 3) NOT NULL CHECK (quantity_after >= 0),
  unit_cost      NUMERIC(10, 2),                               -- purchases only
  note           VARCHAR(200),
  expense_id     INTEGER REFERENCES expenses(id) ON DELETE SET NULL,  -- the expense recorded for a purchase
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_expenses_expense_date ON expenses (expense_date);
CREATE INDEX IF NOT EXISTS idx_stock_movements_item_id ON stock_movements (item_id, created_at);
CREATE INDEX IF NOT EXISTS idx_stock_movements_created_at ON stock_movements (created_at);

-- ============================================================
-- Payroll: each staff member's salary and joining date
-- ============================================================

-- Used by the monthly attendance report to work out pay (backend/config/payroll.js).
-- Empty salary = not on the payroll. Empty joining date = employed for the whole period.
ALTER TABLE users ADD COLUMN IF NOT EXISTS monthly_salary NUMERIC(10, 2) CHECK (monthly_salary >= 0);
ALTER TABLE users ADD COLUMN IF NOT EXISTS joined_on DATE;
