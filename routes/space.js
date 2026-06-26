const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET all spaces for a specific floor
router.get('/', async (req, res) => {
    const floorId = req.query.floorId;
    if (!floorId) return res.status(400).json({ error: 'floorId is required' });

    try {
        const result = await pool.query(`SELECT * FROM space WHERE floor_id = $1 ORDER BY space_id ASC`, [floorId]);
        
        // Parse Postgres numerics from strings to floats natively to safeguard the WebGL UI
        const spaces = result.rows.map(s => {
            const metadata = typeof s.metadata === 'string' ? JSON.parse(s.metadata) : (s.metadata || {});
            return {
                ...s,
                x: parseFloat(s.x) || 0,
                y: parseFloat(s.y) || 0,
                z: parseFloat(s.z) || 0,
                width: parseFloat(s.width) || 8,
                length: parseFloat(s.length) || 8,
                height: parseFloat(s.height) || 3,
                rotation: parseFloat(s.rotation) || 0,
                occupancy: parseInt(s.occupancy) || 0,
                health: metadata.health ?? 100, // Derived from nested jsonb
                metadata: {
                    temp: metadata.temp || 22,
                    hvac: metadata.hvac || 'optimal',
                    ...metadata
                }
            };
        });
        
        res.json(spaces);
    } catch (err) {
        console.error('Error fetching spaces:', err);
        res.status(500).json({ error: 'Server error fetching spaces' });
    }
});

// PUT (Update) spatial dimensions and coordinates
router.put('/:id', async (req, res) => {
    const { id } = req.params;
    const { x, y, z, width, length, height, rotation } = req.body;
    
    try {
        const result = await pool.query(
            `UPDATE space 
             SET x = $1, y = $2, z = $3, width = $4, length = $5, height = $6, rotation = $7, updated_at = CURRENT_TIMESTAMP
             WHERE space_id = $8 RETURNING *`,
            [x, y, z, width, length, height, rotation, id]
        );
        res.json(result.rows[0]);
    } catch (err) {
        console.error('Error updating space geometry:', err);
        res.status(500).json({ error: 'Failed to update space' });
    }
});

module.exports = router;