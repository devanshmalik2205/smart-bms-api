const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET organizations (Filtered by Tenant Isolation)
router.get('/', async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  const orgId = req.headers['x-org-id'];

  try {
    if (roleCode === 'PA') {
      // Platform Admin sees EVERYTHING
      const result = await pool.query(`SELECT * FROM organisation ORDER BY organisation_id ASC`);
      res.json(result.rows);
    } else {
      // Company Admin sees ONLY THEIR OWN organization
      const result = await pool.query(`SELECT * FROM organisation WHERE organisation_id = $1`, [orgId]);
      res.json(result.rows);
    }
  } catch (err) {
    console.error('Error fetching organizations:', err);
    res.status(500).json({ error: 'Server error fetching organizations' });
  }
});

// POST a new organization (ONLY PLATFORM ADMIN)
router.post('/', async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  if (roleCode !== 'PA') return res.status(403).json({ error: 'Forbidden: Only Platform Admins can create organizations.' });

  const { organisation_name, registration_number, email, phone, address } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO organisation (organisation_name, registration_number, email, phone, address) 
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [organisation_name, registration_number, email, phone, address]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to create organization' });
  }
});

// PUT (Update) an existing organization
router.put('/:id', async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  const orgId = req.headers['x-org-id'];
  const { id } = req.params;

  // Security Check: SAs can only edit THEIR OWN organization ID
  if (roleCode !== 'PA' && parseInt(orgId) !== parseInt(id)) {
    return res.status(403).json({ error: 'Forbidden: You can only edit your own organization.' });
  }

  const { organisation_name, registration_number, email, phone, address } = req.body;
  try {
    const result = await pool.query(
      `UPDATE organisation 
       SET organisation_name = $1, registration_number = $2, email = $3, phone = $4, address = $5 
       WHERE organisation_id = $6 RETURNING *`,
      [organisation_name, registration_number, email, phone, address, id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update organization' });
  }
});

// DELETE an organization (ONLY PLATFORM ADMIN)
router.delete('/:id', async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  if (roleCode !== 'PA') return res.status(403).json({ error: 'Forbidden: Only Platform Admins can delete organizations.' });

  const { id } = req.params;
  try {
    await pool.query(`DELETE FROM organisation WHERE organisation_id = $1`, [id]);
    res.json({ message: 'Organization deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete organization' });
  }
});

module.exports = router;