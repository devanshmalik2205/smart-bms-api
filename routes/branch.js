const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET all branches (Tenant Isolated)
router.get('/', async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  const orgId = req.headers['x-org-id'];

  try {
    let query = `
      SELECT b.*, o.organisation_name 
      FROM branch b
      JOIN organisation o ON b.organisation_id = o.organisation_id
    `;
    let params = [];

    // If not Platform Admin, restrict to user's organization
    if (roleCode !== 'PA') {
      query += ` WHERE b.organisation_id = $1`;
      params.push(orgId);
    }
    
    query += ` ORDER BY b.branch_id ASC`;

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching branches:', err);
    res.status(500).json({ error: 'Server error fetching branches' });
  }
});

// POST a new branch
router.post('/', async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  let orgId = req.headers['x-org-id'];
  const { branch_name, location, contact_number, organisation_id } = req.body;

  // Platform Admins can specify which organization the branch belongs to.
  // Other roles implicitly create branches within their own organization.
  if (roleCode === 'PA' && organisation_id) {
    orgId = organisation_id;
  }

  if (!orgId) {
    return res.status(400).json({ error: 'Organization ID is required' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO branch (organisation_id, branch_name, location, contact_number) 
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [orgId, branch_name, location, contact_number]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create branch' });
  }
});

// PUT (Update) a branch
router.put('/:id', async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  const orgId = req.headers['x-org-id'];
  const { id } = req.params;
  const { branch_name, location, contact_number, organisation_id } = req.body;

  try {
    // Security Check: Non-PAs can only edit branches in their own organization
    if (roleCode !== 'PA') {
      const check = await pool.query(`SELECT organisation_id FROM branch WHERE branch_id = $1`, [id]);
      if (check.rows.length === 0 || check.rows[0].organisation_id != orgId) {
        return res.status(403).json({ error: 'Forbidden: You can only edit branches in your own organization.' });
      }
    }

    let targetOrgId = (roleCode === 'PA' && organisation_id) ? organisation_id : orgId;

    const result = await pool.query(
      `UPDATE branch 
       SET branch_name = $1, location = $2, contact_number = $3, organisation_id = $4
       WHERE branch_id = $5 RETURNING *`,
      [branch_name, location, contact_number, targetOrgId, id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update branch' });
  }
});

// DELETE a branch
router.delete('/:id', async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  const orgId = req.headers['x-org-id'];
  const { id } = req.params;

  try {
    // Security Check: Non-PAs can only delete branches in their own organization
    if (roleCode !== 'PA') {
      const check = await pool.query(`SELECT organisation_id FROM branch WHERE branch_id = $1`, [id]);
      if (check.rows.length === 0 || check.rows[0].organisation_id != orgId) {
        return res.status(403).json({ error: 'Forbidden: You can only delete branches in your own organization.' });
      }
    }

    await pool.query(`DELETE FROM branch WHERE branch_id = $1`, [id]);
    res.json({ message: 'Branch deleted successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete branch' });
  }
});

module.exports = router;