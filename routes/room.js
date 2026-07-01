const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET all rooms, optionally filtered by floor
router.get('/', async (req, res) => {
    const floorId = req.query.floorId;
    
    try {
        let query = 'SELECT * FROM room';
        const params = [];
        
        // Ensure we only fetch rooms for the actively selected floor
        if (floorId) {
            query += ' WHERE floor_id = $1';
            params.push(floorId);
        }
        
        query += ' ORDER BY room_id ASC';
        
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching rooms:', err);
        res.status(500).json({ error: 'Server error fetching rooms' });
    }
});

module.exports = router;