const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET all buildings for an organization
router.get('/', async (req, res) => {
    const roleCode = req.headers['x-user-role'];
    let orgId = req.headers['x-org-id'] || 1;

    // Platform Admins can drill down into any organization's telemetry via query param
    if (roleCode === 'PA' && req.query.orgId) {
        orgId = req.query.orgId;
    }

    try {
        // Get ALL buildings attached to the requested organization
        // FIX: Added b.branch_id to the SELECT clause so the frontend can filter by branch
        const buildingsRes = await pool.query(`
            SELECT b.building_id, b.building_name, b.branch_id, b.address, b.floors_count, b.total_area, b.status
            FROM building b
            JOIN branch br ON b.branch_id = br.branch_id
            WHERE br.organisation_id = $1
            ORDER BY b.building_id ASC
        `, [orgId]);

        res.json(buildingsRes.rows);
    } catch (err) {
        console.error('Error fetching buildings:', err);
        res.status(500).json({ error: 'Server error fetching building data' });
    }
});

module.exports = router;