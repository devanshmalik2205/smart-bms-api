const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// Ensure notification schema supports private targeting
(async () => {
    try {
        await pool.query(`ALTER TABLE notification ADD COLUMN IF NOT EXISTS target_employee_id INT`);
    } catch(e) {
        console.error("Warning: Could not alter notification table:", e.message);
    }
})();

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
        // Prevent booking collisions
        const collisionCheck = await pool.query(
            `SELECT booking_id FROM room_booking 
             WHERE room_id = $1 AND status IN ('confirmed', 'pending')
             AND start_time < $2 AND end_time > $3`,
            [room_id, end_time, start_time]
        );
        if (collisionCheck.rowCount > 0) {
            return res.status(409).json({ error: 'Time collision: Room is already booked or requested for this slot.' });
        }

        try { await pool.query(`ALTER TABLE room_booking DROP CONSTRAINT IF EXISTS room_booking_status_check`); } catch(e) {}
        
        const rolesRequiringApproval = ['EMP', 'SS', 'MS'];
        const status = rolesRequiringApproval.includes(userRole) ? 'pending' : 'confirmed';

        let finalPurpose = purpose || 'Ad-hoc Meeting';
        if (invitees && invitees.trim() !== '') finalPurpose += ` | Invitees: ${invitees.trim()}`;

        const result = await pool.query(
            `INSERT INTO room_booking (room_id, employee_id, start_time, end_time, purpose, status)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
            [room_id, employee_id || 1, start_time, end_time, finalPurpose, status]
        );
        
        // Notify upper authorities privately if approval is required
        if (status === 'pending') {
            const notifTitle = 'Room Booking Approval Required';
            const notifContent = JSON.stringify({
                text: `Employee #${employee_id || 1} requested a booking for Room #${room_id}. Purpose: ${purpose}. Please approve or decline.`,
                booking_id: result.rows[0].booking_id,
                action: 'booking_request'
            });
            
            try {
                const admins = await pool.query(`SELECT e.employee_id FROM employee e JOIN role r ON e.role_id = r.role_id WHERE r.role_code IN ('SA', 'PA', 'BM', 'CEO')`);
                for (let admin of admins.rows) {
                    await pool.query(
                        `INSERT INTO notification (employee_id, target_employee_id, title, content, type, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, NOW())`,
                        [employee_id || 1, admin.employee_id, notifTitle, notifContent, 'general']
                    );
                }
            } catch (notifErr) { console.error('Notification insertion failed:', notifErr.message); }
        }

        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Error creating room booking:', err);
        res.status(500).json({ error: 'Server error creating booking: ' + err.message });
    }
});

// PATCH update booking status
router.patch('/:id/status', async (req, res) => {
    const { status } = req.body;
    const userRole = req.headers['x-user-role'] || 'EMP';
    const adminRoles = ['SA', 'PA', 'BM', 'CEO'];

    if (!adminRoles.includes(userRole)) {
        return res.status(403).json({ error: 'Unauthorized' });
    }

    try {
        const bkRes = await pool.query('SELECT * FROM room_booking WHERE booking_id = $1', [req.params.id]);
        if(bkRes.rowCount === 0) return res.status(404).json({ error: 'Booking not found' });
        
        if (bkRes.rows[0].status !== 'pending') {
            return res.status(409).json({ error: 'Booking already processed.' });
        }
        
        const booking = bkRes.rows[0];
        await pool.query('UPDATE room_booking SET status = $1 WHERE booking_id = $2', [status, req.params.id]);

        // 1. Update the existing notifications for ALL admins so they know it was handled
        const resolvedContent = JSON.stringify({
            text: `This booking request was ${status === 'confirmed' ? 'approved' : 'declined'} by another administrator.`,
            booking_id: booking.booking_id,
            action: 'resolved'
        });

        await pool.query(`
            UPDATE notification 
            SET content = $1, is_read = true
            WHERE content LIKE $2 AND content LIKE '%"action":"booking_request"%'
        `, [resolvedContent, `%"booking_id":${booking.booking_id}%`]);

        // 2. Notify the employee of the final result
        const notifTitle = status === 'confirmed' ? 'Room Access Permitted' : 'Room Access Denied';
        const notifContent = JSON.stringify({
            text: `Your request for Room #${booking.room_id} has been ${status === 'confirmed' ? 'approved' : 'declined'}.`,
            booking_id: booking.booking_id,
            action: 'booking_response'
        });

        await pool.query(
            `INSERT INTO notification (employee_id, target_employee_id, title, content, type, is_read, created_at) VALUES ($1, $2, $3, $4, 'general', false, NOW())`,
            [req.headers['x-user-id'] || 1, booking.employee_id, notifTitle, notifContent]
        );

        res.json({ success: true });
    } catch (err) {
        console.error('Error updating booking:', err);
        res.status(500).json({ error: 'Server error' });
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