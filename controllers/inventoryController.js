// controllers/inventoryController.js
// Inventory: the ingredients and supplies the restaurant keeps in stock.
//
// The quantity of an item is never typed in directly after it is created.
// It only changes through a "stock movement", so there is always a record of why:
//   purchase - stock received from a supplier (adds; can also be recorded as an expense)
//   usage    - stock used in the kitchen (subtracts)
//   wastage  - stock thrown away: spoiled, spilled, expired (subtracts)
//   count    - a physical stock count: the quantity becomes the counted number
//
// Owner and manager only (see config/permissions.js).

const pool = require('../config/db');

const INVENTORY_CATEGORIES = [
  'Vegetables',
  'Dairy',
  'Meat & Poultry',
  'Grains & Flour',
  'Spices',
  'Oils',
  'Beverages',
  'Packaging',
  'Cleaning',
  'Other',
];
const UNITS = ['kg', 'g', 'L', 'ml', 'pcs', 'pack', 'dozen', 'bottle'];
const MOVEMENT_TYPES = ['purchase', 'usage', 'wastage', 'count'];
const PAYMENT_METHODS = ['cash', 'card', 'upi', 'bank_transfer'];
const MAX_AMOUNT = 1000000;

// Quantities are kept to 3 decimals (e.g. 0.250 kg)
function roundQuantity(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function isValidNumber(value, { min = 0, allowZero = true } = {}) {
  if (value === undefined || value === null || value === '' || isNaN(value)) return false;
  const number = Number(value);
  return allowZero ? number >= min && number <= MAX_AMOUNT : number > min && number <= MAX_AMOUNT;
}

// Returns an error message if something is wrong, otherwise returns null.
function validateItem(data, isNew) {
  const name = String(data.name || '').trim();

  if (name === '') return 'Item name is required';
  if (name.length > 150) return 'Item name must be 150 characters or less';
  if (!INVENTORY_CATEGORIES.includes(data.category)) return 'Please choose a category';
  if (!UNITS.includes(data.unit)) return 'Please choose a unit';
  if (!isValidNumber(data.reorder_level)) return 'Reorder level must be 0 or more';
  if (!isValidNumber(data.cost_per_unit)) return 'Cost per unit must be 0 or more';
  if (data.supplier && String(data.supplier).trim().length > 100) return 'Supplier must be 100 characters or less';
  if (isNew && data.quantity !== undefined && data.quantity !== '' && !isValidNumber(data.quantity)) {
    return 'Opening stock must be 0 or more';
  }
  return null;
}

// Every item with its stock value, whether it is running low, and its last movement
const SELECT_ITEMS = `
  SELECT inventory_items.*,
         (inventory_items.quantity <= inventory_items.reorder_level) AS is_low,
         ROUND(inventory_items.quantity * inventory_items.cost_per_unit, 2) AS stock_value,
         last_movement.created_at AS last_movement_at
  FROM inventory_items
  LEFT JOIN LATERAL (
    SELECT created_at FROM stock_movements
    WHERE stock_movements.item_id = inventory_items.id
    ORDER BY created_at DESC
    LIMIT 1
  ) AS last_movement ON true
`;

// GET /api/inventory
async function getAllItems(req, res) {
  try {
    const result = await pool.query(`${SELECT_ITEMS} ORDER BY inventory_items.name`);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching inventory:', error.message);
    res.status(500).json({ message: 'Failed to fetch inventory' });
  }
}

// GET /api/inventory/movements?item_id=5&limit=50
// The latest stock movements, newest first.
async function getMovements(req, res) {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
  const values = [limit];
  let where = '';

  if (req.query.item_id) {
    if (!Number.isInteger(Number(req.query.item_id))) {
      return res.status(400).json({ message: 'Unknown inventory item' });
    }
    values.push(Number(req.query.item_id));
    where = 'WHERE stock_movements.item_id = $2';
  }

  try {
    const result = await pool.query(
      `SELECT stock_movements.*,
              inventory_items.name AS item_name,
              inventory_items.unit,
              users.full_name AS created_by_name
       FROM stock_movements
       JOIN inventory_items ON inventory_items.id = stock_movements.item_id
       LEFT JOIN users ON users.id = stock_movements.created_by
       ${where}
       ORDER BY stock_movements.created_at DESC, stock_movements.id DESC
       LIMIT $1`,
      values
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching stock movements:', error.message);
    res.status(500).json({ message: 'Failed to fetch stock movements' });
  }
}

// POST /api/inventory
// Body: { name, category, unit, reorder_level, cost_per_unit, supplier, quantity (opening stock) }
async function createItem(req, res) {
  const data = req.body || {};
  const validationError = validateItem(data, true);
  if (validationError) {
    return res.status(400).json({ message: validationError });
  }

  const openingStock = data.quantity ? roundQuantity(data.quantity) : 0;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const result = await client.query(
      `INSERT INTO inventory_items (name, category, unit, quantity, reorder_level, cost_per_unit, supplier)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        String(data.name).trim(),
        data.category,
        data.unit,
        openingStock,
        roundQuantity(data.reorder_level),
        roundMoney(data.cost_per_unit),
        data.supplier ? String(data.supplier).trim() : null,
      ]
    );
    const item = result.rows[0];

    // The opening stock is the first entry in the item's history
    if (openingStock > 0) {
      await client.query(
        `INSERT INTO stock_movements (item_id, movement_type, change, quantity_after, note, created_by)
         VALUES ($1, 'count', $2, $2, 'Opening stock', $3)`,
        [item.id, openingStock, req.user.id]
      );
    }

    await client.query('COMMIT');
    res.status(201).json({ message: `${item.name} added to inventory`, item });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') {
      return res.status(400).json({ message: 'An inventory item with this name already exists' });
    }
    console.error('Error adding inventory item:', error.message);
    res.status(500).json({ message: 'Failed to add inventory item' });
  } finally {
    client.release();
  }
}

// PUT /api/inventory/:id
// Changes the details of an item. The quantity is changed with a stock movement instead.
async function updateItem(req, res) {
  const data = req.body || {};
  const validationError = validateItem(data, false);
  if (validationError) {
    return res.status(400).json({ message: validationError });
  }

  try {
    const result = await pool.query(
      `UPDATE inventory_items
       SET name = $1, category = $2, unit = $3, reorder_level = $4, cost_per_unit = $5, supplier = $6
       WHERE id = $7
       RETURNING *`,
      [
        String(data.name).trim(),
        data.category,
        data.unit,
        roundQuantity(data.reorder_level),
        roundMoney(data.cost_per_unit),
        data.supplier ? String(data.supplier).trim() : null,
        req.params.id,
      ]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ message: 'Inventory item not found' });
    }
    res.json({ message: `${result.rows[0].name} updated`, item: result.rows[0] });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(400).json({ message: 'An inventory item with this name already exists' });
    }
    if (error.code === '22P02') {
      return res.status(404).json({ message: 'Inventory item not found' });
    }
    console.error('Error updating inventory item:', error.message);
    res.status(500).json({ message: 'Failed to update inventory item' });
  }
}

// DELETE /api/inventory/:id
// Its stock movements are deleted with it. Expenses recorded for its purchases are kept.
async function deleteItem(req, res) {
  try {
    const result = await pool.query('DELETE FROM inventory_items WHERE id = $1 RETURNING name', [req.params.id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ message: 'Inventory item not found' });
    }
    res.json({ message: `${result.rows[0].name} removed from inventory` });
  } catch (error) {
    if (error.code === '22P02') {
      return res.status(404).json({ message: 'Inventory item not found' });
    }
    console.error('Error deleting inventory item:', error.message);
    res.status(500).json({ message: 'Failed to delete inventory item' });
  }
}

// POST /api/inventory/:id/movements
// Body: { movement_type, quantity, unit_cost, note, record_expense, payment_method }
//   quantity - how much was received, used or wasted; for "count", the counted quantity
async function recordMovement(req, res) {
  const data = req.body || {};
  const type = data.movement_type;

  if (!MOVEMENT_TYPES.includes(type)) {
    return res.status(400).json({ message: 'Please choose what happened to the stock' });
  }
  if (!isValidNumber(data.quantity, { allowZero: type === 'count' })) {
    return res.status(400).json({ message: type === 'count' ? 'Enter the counted quantity' : 'Enter a quantity above 0' });
  }
  if (data.note && String(data.note).trim().length > 200) {
    return res.status(400).json({ message: 'The note must be 200 characters or less' });
  }
  if (type === 'purchase' && data.unit_cost !== undefined && data.unit_cost !== '' && !isValidNumber(data.unit_cost)) {
    return res.status(400).json({ message: 'Cost per unit must be 0 or more' });
  }
  const paymentMethod = data.payment_method || 'cash';
  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    return res.status(400).json({ message: 'Please choose a payment method' });
  }

  const quantity = roundQuantity(data.quantity);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // "FOR UPDATE" locks the item, so two movements cannot be saved at the same moment
    const current = await client.query('SELECT * FROM inventory_items WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (current.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Inventory item not found' });
    }
    const item = current.rows[0];
    const inStock = Number(item.quantity);

    let change;
    if (type === 'purchase') change = quantity;
    else if (type === 'count') change = roundQuantity(quantity - inStock);
    else change = -quantity;

    const quantityAfter = roundQuantity(inStock + change);
    if (quantityAfter < 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ message: `Only ${inStock} ${item.unit} of ${item.name} is in stock` });
    }

    // A purchase uses the price paid; without one, the item's usual cost
    let unitCost = null;
    let expenseId = null;
    if (type === 'purchase') {
      const hasCost = data.unit_cost !== undefined && data.unit_cost !== '';
      unitCost = hasCost ? roundMoney(data.unit_cost) : Number(item.cost_per_unit);

      const amount = roundMoney(quantity * unitCost);
      if (data.record_expense && amount > 0) {
        const category = ['Packaging', 'Cleaning'].includes(item.category) ? 'Supplies' : 'Ingredients';
        const expense = await client.query(
          `INSERT INTO expenses (category, description, amount, payment_method, paid_to, recorded_by)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [category, `${item.name}: ${quantity} ${item.unit}`, amount, paymentMethod, item.supplier, req.user.id]
        );
        expenseId = expense.rows[0].id;
      }
    }

    // The latest purchase price becomes the item's cost, so the stock value stays current
    const result = await client.query(
      `UPDATE inventory_items
       SET quantity = $1, cost_per_unit = COALESCE($2, cost_per_unit)
       WHERE id = $3
       RETURNING *`,
      [quantityAfter, unitCost && unitCost > 0 ? unitCost : null, item.id]
    );

    await client.query(
      `INSERT INTO stock_movements (item_id, movement_type, change, quantity_after, unit_cost, note, expense_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [item.id, type, change, quantityAfter, unitCost, data.note ? String(data.note).trim() : null, expenseId, req.user.id]
    );

    await client.query('COMMIT');

    const messages = {
      purchase: `${quantity} ${item.unit} of ${item.name} received${expenseId ? ' and recorded as an expense' : ''}`,
      usage: `${quantity} ${item.unit} of ${item.name} used`,
      wastage: `${quantity} ${item.unit} of ${item.name} recorded as waste`,
      count: `${item.name} counted: ${quantityAfter} ${item.unit} in stock`,
    };
    res.status(201).json({ message: messages[type], item: result.rows[0] });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '22P02') {
      return res.status(404).json({ message: 'Inventory item not found' });
    }
    console.error('Error recording stock movement:', error.message);
    res.status(500).json({ message: 'Failed to update the stock' });
  } finally {
    client.release();
  }
}

module.exports = { getAllItems, getMovements, createItem, updateItem, deleteItem, recordMovement };
