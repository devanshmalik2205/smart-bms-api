const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// ─── Auto-migrate: add geofence + attendance time columns if missing ──────────
(async () => {
  try {
    await pool.query(`
      ALTER TABLE branch
        ADD COLUMN IF NOT EXISTS latitude NUMERIC DEFAULT 28.198169,
        ADD COLUMN IF NOT EXISTS longitude NUMERIC DEFAULT 76.637184,
        ADD COLUMN IF NOT EXISTS radius_meters NUMERIC DEFAULT 1000,
        ADD COLUMN IF NOT EXISTS check_in_hour INT DEFAULT 9,
        ADD COLUMN IF NOT EXISTS check_in_minute INT DEFAULT 15,
        ADD COLUMN IF NOT EXISTS check_out_hour INT DEFAULT 17,
        ADD COLUMN IF NOT EXISTS check_out_minute INT DEFAULT 0
    `);
    console.log("[branch] Schema ready: geofence + attendance time columns");
  } catch (e) {
    console.error("[branch] Migration skipped:", e.message);
  }
})();

// Helper to format numeric/time fields correctly
const formatBranch = (row) => ({
  ...row,
  latitude:          row.latitude          != null ? Number(row.latitude)          : 28.198169,
  longitude:         row.longitude         != null ? Number(row.longitude)         : 76.637184,
  radius_meters:     row.radius_meters     != null ? Number(row.radius_meters)     : 1000,
  check_in_hour:     row.check_in_hour     != null ? Number(row.check_in_hour)     : 9,
  check_in_minute:   row.check_in_minute   != null ? Number(row.check_in_minute)   : 15,
  check_out_hour:    row.check_out_hour    != null ? Number(row.check_out_hour)    : 17,
  check_out_minute:  row.check_out_minute  != null ? Number(row.check_out_minute)  : 0,
});

// GET branches by orgId parameter (e.g. GET /api/branches/1)
router.get('/:orgId', async (req, res) => {
  const { orgId } = req.params;
  try {
    if (orgId && orgId !== 'all' && isNaN(Number(orgId))) {
      return res.status(404).json({ error: 'No branches found for this organization' });
    }

    let query = `
      SELECT b.*, o.organisation_name 
      FROM branch b
      LEFT JOIN organisation o ON b.organisation_id = o.organisation_id
    `;
    const params = [];
    if (orgId && orgId !== 'all') {
      query += ` WHERE b.organisation_id = $1`;
      params.push(Number(orgId));
    }
    query += ` ORDER BY b.branch_id ASC`;
    const result = await pool.query(query, params);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No branches found for this organization' });
    }

    res.json(result.rows.map(formatBranch));
  } catch (err) {
    console.error('Error fetching org branches:', err);
    res.status(500).json({ error: 'Server error fetching branches' });
  }
});

// GET all branches (Tenant Isolated via headers)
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
    if (roleCode !== 'PA' && orgId) {
      query += ` WHERE b.organisation_id = $1`;
      params.push(orgId);
    }
    
    query += ` ORDER BY b.branch_id ASC`;

    const result = await pool.query(query, params);
    res.json(result.rows.map(formatBranch));
  } catch (err) {
    console.error('Error fetching branches:', err);
    res.status(500).json({ error: 'Server error fetching branches' });
  }
});

// POST a new branch
router.post('/', async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  let orgId = req.headers['x-org-id'];
  const {
    branch_name, location, contact_number, organisation_id,
    latitude, longitude, radius_meters,
    check_in_hour, check_in_minute, check_out_hour, check_out_minute,
  } = req.body;

  if (roleCode === 'PA' && organisation_id) {
    orgId = organisation_id;
  }

  if (!orgId) {
    return res.status(400).json({ error: 'Organization ID is required' });
  }

  try {
    const lat  = latitude          != null ? Number(latitude)          : 28.198169;
    const lon  = longitude         != null ? Number(longitude)         : 76.637184;
    const rad  = radius_meters     != null ? Number(radius_meters)     : 1000;
    const cih  = check_in_hour     != null ? Number(check_in_hour)     : 9;
    const cim  = check_in_minute   != null ? Number(check_in_minute)   : 15;
    const coh  = check_out_hour    != null ? Number(check_out_hour)    : 17;
    const com_ = check_out_minute  != null ? Number(check_out_minute)  : 0;

    const result = await pool.query(
      `INSERT INTO branch
         (organisation_id, branch_name, location, contact_number,
          latitude, longitude, radius_meters,
          check_in_hour, check_in_minute, check_out_hour, check_out_minute)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING *`,
      [orgId, branch_name, location, contact_number, lat, lon, rad, cih, cim, coh, com_]
    );
    res.status(201).json(formatBranch(result.rows[0]));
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
  const {
    branch_name, location, contact_number, organisation_id,
    latitude, longitude, radius_meters,
    check_in_hour, check_in_minute, check_out_hour, check_out_minute,
  } = req.body;

  try {
    if (roleCode !== 'PA' && orgId) {
      const check = await pool.query(`SELECT organisation_id FROM branch WHERE branch_id = $1`, [id]);
      if (check.rows.length === 0 || check.rows[0].organisation_id != orgId) {
        return res.status(403).json({ error: 'Forbidden: You can only edit branches in your own organization.' });
      }
    }

    let targetOrgId = (roleCode === 'PA' && organisation_id) ? organisation_id : orgId;

    // Fetch existing row so we can fall back on current values
    const existing = await pool.query(`SELECT * FROM branch WHERE branch_id = $1`, [id]);
    const cur = existing.rows[0] || {};

    const lat  = latitude          != null ? Number(latitude)          : Number(cur.latitude)          || 28.198169;
    const lon  = longitude         != null ? Number(longitude)         : Number(cur.longitude)         || 76.637184;
    const rad  = radius_meters     != null ? Number(radius_meters)     : Number(cur.radius_meters)     || 1000;
    const cih  = check_in_hour     != null ? Number(check_in_hour)     : Number(cur.check_in_hour)     ?? 9;
    const cim  = check_in_minute   != null ? Number(check_in_minute)   : Number(cur.check_in_minute)   ?? 15;
    const coh  = check_out_hour    != null ? Number(check_out_hour)    : Number(cur.check_out_hour)    ?? 17;
    const com_ = check_out_minute  != null ? Number(check_out_minute)  : Number(cur.check_out_minute)  ?? 0;

    const result = await pool.query(
      `UPDATE branch
       SET branch_name = $1, location = $2, contact_number = $3, organisation_id = $4,
           latitude = $5, longitude = $6, radius_meters = $7,
           check_in_hour = $8, check_in_minute = $9, check_out_hour = $10, check_out_minute = $11
       WHERE branch_id = $12
       RETURNING *`,
      [branch_name, location, contact_number, targetOrgId, lat, lon, rad, cih, cim, coh, com_, id]
    );
    res.json(formatBranch(result.rows[0]));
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
    if (roleCode !== 'PA' && orgId) {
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