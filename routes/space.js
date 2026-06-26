const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// Helper to safely parse Postgres DB strings into native JavaScript floats for WebGL
const formatSpace = (s) => {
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
        health: metadata.health ?? 100, 
        metadata: {
            temp: metadata.temp || 22,
            hvac: metadata.hvac || 'optimal',
            ...metadata
        }
    };
};

// GET all spaces for a specific floor
router.get('/', async (req, res) => {
    const floorId = req.query.floorId;
    if (!floorId) return res.status(400).json({ error: 'floorId is required' });

    try {
        const result = await pool.query(`SELECT * FROM space WHERE floor_id = $1 ORDER BY space_id ASC`, [floorId]);
        res.json(result.rows.map(formatSpace));
    } catch (err) {
        console.error('Error fetching spaces:', err);
        res.status(500).json({ error: 'Server error fetching spaces' });
    }
});

// POST (Create) new space
router.post('/', async (req, res) => {
    const { floor_id, name, space_type, color, x, y, z, width, length, height, rotation } = req.body;
    try {
        const result = await pool.query(
            `INSERT INTO space (floor_id, name, space_type, color, x, y, z, width, length, height, rotation) 
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
            [floor_id, name, space_type, color || '#3B82F6', x || 0, y || 0, z || 0, width || 8, length || 8, height || 3, rotation || 0]
        );
        res.status(201).json(formatSpace(result.rows[0]));
    } catch (err) {
        console.error('Error creating space:', err);
        res.status(500).json({ error: 'Failed to create space' });
    }
});

// PUT (Update) spatial dimensions, properties, and coordinates
router.put('/:id', async (req, res) => {
    const { id } = req.params;
    const { name, space_type, color, x, y, z, width, length, height, rotation } = req.body;
    
    try {
        // Dynamically build the update query based on provided fields
        const updates = [];
        const values = [];
        let idx = 1;

        const fields = { name, space_type, color, x, y, z, width, length, height, rotation };
        for (const [key, value] of Object.entries(fields)) {
            if (value !== undefined) {
                updates.push(`${key} = $${idx}`);
                values.push(value);
                idx++;
            }
        }

        if (updates.length === 0) return res.json({});

        updates.push(`updated_at = CURRENT_TIMESTAMP`);
        values.push(id);

        const query = `UPDATE space SET ${updates.join(', ')} WHERE space_id = $${idx} RETURNING *`;
        
        const result = await pool.query(query, values);
        if (result.rows.length > 0) {
            res.json(formatSpace(result.rows[0]));
        } else {
            res.status(404).json({ error: 'Space not found' });
        }
    } catch (err) {
        console.error('Error updating space:', err);
        res.status(500).json({ error: 'Failed to update space' });
    }
});

// DELETE space
router.delete('/:id', async (req, res) => {
    const { id } = req.params;
    try {
        await pool.query(`DELETE FROM space WHERE space_id = $1`, [id]);
        res.json({ message: 'Space deleted' });
    } catch (err) {
        console.error('Error deleting space:', err);
        res.status(500).json({ error: 'Failed to delete space' });
    }
});

module.exports = router;