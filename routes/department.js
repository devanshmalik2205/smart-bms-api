const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET departments for a specific floor
router.get('/', async (req, res) => {
    const floorId = req.query.floorId;

    if (!floorId) {
        return res.status(400).json({ error: 'floorId query parameter is required' });
    }

    try {
        const result = await pool.query(
            `SELECT * FROM department WHERE floor_id = $1 ORDER BY department_id ASC`,
            [floorId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching departments:', err);
        res.status(500).json({ error: 'Server error fetching departments' });
    }
});

module.exports = router;