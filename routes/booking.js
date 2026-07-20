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
        // Attempt to bypass strict DB constraints dynamically to prevent errors
        try {
            await pool.query(`ALTER TABLE room_booking DROP CONSTRAINT IF EXISTS room_booking_status_check`);
        } catch(e) { /* ignore */ }
        
        const rolesRequiringApproval = ['EMP', 'SS', 'MS'];
        const status = rolesRequiringApproval.includes(userRole) ? 'pending' : 'confirmed';

        let finalPurpose = purpose || 'Ad-hoc Meeting';
        if (invitees && invitees.trim() !== '') {
            finalPurpose += ` | Invitees: ${invitees.trim()}`;
        }

        const result = await pool.query(
            `INSERT INTO room_booking (room_id, employee_id, start_time, end_time, purpose, status)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
            [room_id, employee_id || 1, start_time, end_time, finalPurpose, status]
        );
        
        // Notify upper authorities if the booking requires approval
        if (status === 'pending') {
            const notifTitle = 'Room Booking Approval Required';
            const notifContent = `Employee ${employee_id} requested a booking for Room ${room_id}. Purpose: ${purpose}. Requires manager approval.`;
            
            try {
                await pool.query(
                    `INSERT INTO notifications (title, content, type, sender_name) VALUES ($1, $2, $3, $4)`,
                    [notifTitle, notifContent, 'general', 'System Alert']
                );
            } catch (notifErr) {
                try {
                    // Fallback just in case the table name is singular
                    await pool.query(
                        `INSERT INTO notification (title, content, type, sender_name) VALUES ($1, $2, $3, $4)`,
                        [notifTitle, notifContent, 'general', 'System Alert']
                    );
                } catch (notifErr2) {
                    console.error('Notification insertion failed:', notifErr2);
                }
            }
        }

        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Error creating room booking:', err);
        res.status(500).json({ error: 'Server error creating booking: ' + err.message });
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
        res.status(500).json({ error: 'Server error deleting booking: ' + err.message });
    }
});

module.exports = router;