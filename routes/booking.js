const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET all bookings
router.get('/', async (req, res) => {
    try {
        // In a production environment, you would filter by date and room_id
        // For this dashboard, we return all and let the frontend filter by the selected date
        const result = await pool.query(`
            SELECT * FROM booking 
            WHERE status != 'cancelled'
            ORDER BY start_time ASC
        `);
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching bookings:', err);
        res.status(500).json({ error: 'Server error fetching bookings' });
    }
});

// POST a new booking
router.post('/', async (req, res) => {
    const { room_id, employee_id, start_time, end_time, purpose } = req.body;
    
    if (!room_id || !start_time || !end_time) {
        return res.status(400).json({ error: 'Missing required booking fields' });
    }

    try {
        // Insert new booking with default status 'confirmed'
        const result = await pool.query(
            `INSERT INTO booking (room_id, employee_id, start_time, end_time, purpose, status)
             VALUES ($1, $2, $3, $4, $5, 'confirmed') RETURNING *`,
            [room_id, employee_id || 1, start_time, end_time, purpose || 'Ad-hoc Meeting']
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Error creating booking:', err);
        res.status(500).json({ error: 'Server error creating booking' });
    }
});

module.exports = router;