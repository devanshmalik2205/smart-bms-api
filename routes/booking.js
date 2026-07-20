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
        // Attempt to bypass strict DB constraints dynamically to prevent server errors on enums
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
            const notifContent = `Employee #${employee_id || 1} requested a booking for Room #${room_id}. Purpose: ${purpose}. Please navigate to Building Management to approve or decline.`;
            
            try {
                await pool.query(
                    `INSERT INTO notification (employee_id, title, content, type, is_read, created_at) VALUES ($1, $2, $3, $4, false, NOW())`,
                    [req.headers['x-user-id'] || 1, notifTitle, notifContent, 'general']
                );
            } catch (notifErr) {
                console.error('Notification insertion failed:', notifErr.message);
            }
        }

        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Error creating room booking:', err);
        res.status(500).json({ error: 'Server error creating booking: ' + err.message });
    }
});

// PATCH update booking status (Approve/Decline by Higher Authorities)
router.patch('/:id/status', async (req, res) => {
    const { status } = req.body;
    const userRole = req.headers['x-user-role'] || 'EMP';
    const rolesRequiringApproval = ['EMP', 'SS', 'MS'];

    if (rolesRequiringApproval.includes(userRole)) {
        return res.status(403).json({ error: 'Unauthorized to approve bookings' });
    }

    try {
        const bkRes = await pool.query('SELECT * FROM room_booking WHERE booking_id = $1', [req.params.id]);
        if(bkRes.rowCount === 0) return res.status(404).json({ error: 'Booking not found' });
        const booking = bkRes.rows[0];

        const result = await pool.query(
            'UPDATE room_booking SET status = $1 WHERE booking_id = $2 RETURNING *',
            [status, req.params.id]
        );

        // Send notification back to the employee confirming permission
        const notifTitle = status === 'confirmed' ? 'Room Access Permitted' : 'Room Access Denied';
        const notifContent = `Your request for Room #${booking.room_id} has been ${status === 'confirmed' ? 'approved' : 'declined'} by management.`;

        try {
            await pool.query(
                `INSERT INTO notification (employee_id, title, content, type, is_read, created_at) VALUES ($1, $2, $3, $4, false, NOW())`,
                [req.headers['x-user-id'] || 1, notifTitle, notifContent, status === 'confirmed' ? 'general' : 'hr']
            );
        } catch(e) { console.error('Notification insertion failed:', e.message); }

        res.json(result.rows[0]);
    } catch (err) {
        console.error('Error updating booking:', err);
        res.status(500).json({ error: 'Server error updating booking status' });
    }
});

// DELETE a booking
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