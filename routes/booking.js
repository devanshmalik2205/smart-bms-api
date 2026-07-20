const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET all bookings from the room_booking table
router.get('/', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT * FROM room_booking 
            WHERE status != 'cancelled'
            ORDER BY start_time ASC
        `);
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching room bookings:', err);
        res.status(500).json({ error: 'Server error fetching bookings' });
    }
});

// POST a new room booking
router.post('/', async (req, res) => {
    const { room_id, employee_id, start_time, end_time, purpose, invitees } = req.body;
    const userRole = req.headers['x-user-role'] || 'EMP';
    
    if (!room_id || !start_time || !end_time) {
        return res.status(400).json({ error: 'Missing required booking fields' });
    }

    try {
        // Lower positions require approval. Higher tiers bypass the pending state.
        const rolesRequiringApproval = ['EMP', 'SS', 'MS'];
        const status = rolesRequiringApproval.includes(userRole) ? 'pending' : 'confirmed';

        // Seamlessly inject invitees into the purpose string to avoid DB schema errors
        let finalPurpose = purpose || 'Ad-hoc Meeting';
        if (invitees && invitees.trim() !== '') {
            finalPurpose += ` | Invitees: ${invitees.trim()}`;
        }

        const result = await pool.query(
            `INSERT INTO room_booking (room_id, employee_id, start_time, end_time, purpose, status)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
            [room_id, employee_id || 1, start_time, end_time, finalPurpose, status]
        );
        
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Error creating room booking:', err);
        res.status(500).json({ error: 'Server error creating booking' });
    }
});

// DELETE a booking (Required for Remove Booking functionality)
router.delete('/:id', async (req, res) => {
    try {
        const result = await pool.query('DELETE FROM room_booking WHERE booking_id = $1 RETURNING *', [req.params.id]);
        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'Booking not found' });
        }
        res.json({ message: 'Booking deleted successfully', booking: result.rows[0] });
    } catch (err) {
        console.error('Error deleting booking:', err);
        res.status(500).json({ error: 'Server error deleting booking' });
    }
});

module.exports = router;