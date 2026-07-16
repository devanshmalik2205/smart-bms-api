const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET all parking slots
router.get('/', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT *
      FROM parking_slot
      ORDER BY slot_id ASC
    `);

    res.json(result.rows);
  } catch (err) {
      console.error('Error fetching parking slots:', err);
      res.status(500).json({
        error: err.message
      });
    }
});

// CREATE parking slot
router.post('/', async (req, res) => {
console.log(req.body);
  const {
    parking_zone_id,
    slot_number,
    slot_type,
    vehicle_category,
    status
  } = req.body;

  try {
    const result = await pool.query(
      `
      INSERT INTO parking_slot
      (
        parking_zone_id,
        slot_number,
        slot_type,
        vehicle_category,
        status
      )
      VALUES ($1,$2,$3,$4,$5)
      RETURNING *
      `,

        [
          parking_zone_id,
          slot_number,
          slot_type,
          vehicle_category,
          status
        ]

    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Error creating parking slot:', err);
    res.status(500).json({
      error: err.message
    });
  }
});

// UPDATE parking slot
router.put('/:id', async (req, res) => {
  const { id } = req.params;

 const {
   parking_zone_id,
   slot_number,
   slot_type,
   vehicle_category,
   status
 } = req.body;

  try {
    const result = await pool.query(
      `
      UPDATE parking_slot
      SET
        parking_zone_id = $1,
        slot_number = $2,
        slot_type = $3,
        vehicle_category = $4,
        status = $5
      WHERE slot_id = $6
      RETURNING *
      `,
      [
        parking_zone_id,
        slot_number,
        slot_type,
        vehicle_category,
        status,
        id
      ]
    );

    res.json(result.rows[0]);
  } catch (err) {
    console.error('Error updating parking slot:', err);
    res.status(500).json({ error: 'Failed to update parking slot' });
  }
});

// DELETE parking slot
router.delete('/:id', async (req, res) => {
  const { id } = req.params;

  try {
    await pool.query(
      `DELETE FROM parking_slot WHERE slot_id = $1`,
      [id]
    );

    res.json({
      message: 'Parking slot deleted successfully'
    });
  } catch (err) {
    console.error('Error deleting parking slot:', err);
    res.status(500).json({ error: 'Failed to delete parking slot' });
  }
});

module.exports = router;