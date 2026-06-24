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

// POST a new organization
router.post('/', async (req, res) => {
  const { organisation_name, registration_number, email, phone, address } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO organisation (organisation_name, registration_number, email, phone, address) 
       VALUES ($1, $2, $3, $4, $5) 
       RETURNING *`,
      [organisation_name, registration_number, email, phone, address]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Error creating organization:', err);
    res.status(500).json({ error: 'Failed to create organization' });
  }
});

// PUT (Update) an existing organization
router.put('/:id', async (req, res) => {
  const { id } = req.params;
  const { organisation_name, registration_number, email, phone, address } = req.body;
  try {
    const result = await pool.query(
      `UPDATE organisation 
       SET organisation_name = $1, registration_number = $2, email = $3, phone = $4, address = $5 
       WHERE organisation_id = $6 
       RETURNING *`,
      [organisation_name, registration_number, email, phone, address, id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Organization not found' });
    }
    
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Error updating organization:', err);
    res.status(500).json({ error: 'Failed to update organization' });
  }
});

// DELETE an organization
router.delete('/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query(
      `DELETE FROM organisation WHERE organisation_id = $1 RETURNING organisation_id`,
      [id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Organization not found' });
    }
    
    res.json({ message: 'Organization deleted successfully' });
  } catch (err) {
    console.error('Error deleting organization:', err);
    res.status(500).json({ error: 'Failed to delete organization' });
  }
});

module.exports = router;