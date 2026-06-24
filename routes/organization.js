const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET all organizations
router.get('/', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT organisation_id, organisation_name, registration_number, email, phone, address, created_at 
       FROM organisation 
       ORDER BY organisation_id ASC`
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching organizations:', err);
    res.status(500).json({ error: 'Server error fetching organizations' });
  }
});

module.exports = router;