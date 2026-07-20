const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// Role codes allowed to SEND notifications
const SENDER_ROLES = ['PA', 'SA', 'CEO', 'BM', 'DM', 'MM', 'HR', 'IT', 'MS'];

// Ensure schema supports private notifications
(async () => {
    try {
        await pool.query(`ALTER TABLE notification ADD COLUMN IF NOT EXISTS target_employee_id INT`);
    } catch(e) {}
})();

// GET all notifications for current employee (with read status)
router.get('/', async (req, res) => {
    const employeeId = req.headers['x-user-id'];
    const orgId = req.headers['x-org-id'] || 1;

    if (!employeeId) return res.status(400).json({ error: 'Missing employee id' });

    try {
        const result = await pool.query(
            `SELECT
                n.notification_id,
                n.title,
                n.content,
                n.type,
                n.created_at,
                n.employee_id AS sender_id,
                CONCAT(e.first_name, ' ', e.last_name) AS sender_name,
                r.role_name AS sender_role,
                CASE WHEN nr.id IS NOT NULL THEN true ELSE false END AS is_read
            FROM notification n
            LEFT JOIN employee e ON e.employee_id = n.employee_id
            LEFT JOIN role r ON e.role_id = r.role_id
            LEFT JOIN notification_read nr
                ON nr.notification_id = n.notification_id
                AND nr.employee_id = $1
            WHERE (n.target_employee_id IS NULL OR n.target_employee_id = $1)
            AND EXISTS (
                SELECT 1 FROM employee emp
                JOIN department d ON emp.department_id = d.department_id
                JOIN branch b ON d.branch_id = b.branch_id
                WHERE emp.employee_id = $1 AND b.organisation_id = (
                    SELECT b2.organisation_id FROM employee emp2
                    JOIN department d2 ON emp2.department_id = d2.department_id
                    JOIN branch b2 ON d2.branch_id = b2.branch_id
                    WHERE emp2.employee_id = n.employee_id
                )
            )
            ORDER BY n.created_at DESC
            LIMIT 50`,
            [parseInt(employeeId)]
        );

        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching notifications:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// GET unread notification count
router.get('/unread-count', async (req, res) => {
    const employeeId = req.headers['x-user-id'];

    if (!employeeId) return res.status(400).json({ error: 'Missing employee id' });

    try {
        const result = await pool.query(
            `SELECT COUNT(*)::int AS count
            FROM notification n
            WHERE (n.target_employee_id IS NULL OR n.target_employee_id = $1)
            AND NOT EXISTS (
                SELECT 1 FROM notification_read nr
                WHERE nr.notification_id = n.notification_id
                AND nr.employee_id = $1
            )
            AND EXISTS (
                SELECT 1 FROM employee emp
                JOIN department d ON emp.department_id = d.department_id
                JOIN branch b ON d.branch_id = b.branch_id
                WHERE emp.employee_id = $1 AND b.organisation_id = (
                    SELECT b2.organisation_id FROM employee emp2
                    JOIN department d2 ON emp2.department_id = d2.department_id
                    JOIN branch b2 ON d2.branch_id = b2.branch_id
                    WHERE emp2.employee_id = n.employee_id
                )
            )`,
            [parseInt(employeeId)]
        );

        res.json({ count: result.rows[0].count });
    } catch (err) {
        console.error('Error fetching unread count:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// POST send a new notification (HR, IT, MS, CEO, BM, DM, MM, PA, SA only)
router.post('/send', async (req, res) => {
    const senderId = req.headers['x-user-id'];
    const { title, content, type } = req.body;

    if (!senderId || !title || !content) {
        return res.status(400).json({ error: 'Missing required fields: title, content' });
    }

    try {
        // Check sender role
        const senderResult = await pool.query(
            `SELECT r.role_code FROM employee e
             JOIN role r ON e.role_id = r.role_id
             WHERE e.employee_id = $1`,
            [parseInt(senderId)]
        );

        if (senderResult.rows.length === 0) {
            return res.status(404).json({ error: 'Sender not found' });
        }

        const senderRole = senderResult.rows[0].role_code;

        if (!SENDER_ROLES.includes(senderRole)) {
            return res.status(403).json({ error: 'You do not have permission to send notifications' });
        }

        const result = await pool.query(
            `INSERT INTO notification (employee_id, title, content, type, is_read, created_at)
             VALUES ($1, $2, $3, $4, false, NOW())
             RETURNING notification_id, title, content, type, created_at`,
            [parseInt(senderId), title, content, type || 'general']
        );

        const newNotification = result.rows[0];

        // Push real-time to all connected users via Socket.IO
        const io = req.app.get('socketio');
        if (io) {
            io.emit('new_notification', {
                ...newNotification,
                sender_id: parseInt(senderId)
            });
        }

        res.status(201).json(newNotification);
    } catch (err) {
        console.error('Error sending notification:', err);
        res.status(500).json({ error: 'Failed to send notification' });
    }
});

// PATCH mark a single notification as read
router.patch('/read/:notificationId', async (req, res) => {
    const employeeId = req.headers['x-user-id'];
    const { notificationId } = req.params;

    if (!employeeId) return res.status(400).json({ error: 'Missing employee id' });

    try {
        await pool.query(
            `INSERT INTO notification_read (notification_id, employee_id, read_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (notification_id, employee_id) DO NOTHING`,
            [parseInt(notificationId), parseInt(employeeId)]
        );

        res.json({ success: true });
    } catch (err) {
        console.error('Error marking notification as read:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// PATCH mark ALL notifications as read
router.patch('/read-all', async (req, res) => {
    const employeeId = req.headers['x-user-id'];

    if (!employeeId) return res.status(400).json({ error: 'Missing employee id' });

    try {
        await pool.query(
            `INSERT INTO notification_read (notification_id, employee_id, read_at)
             SELECT n.notification_id, $1, NOW()
             FROM notification n
             WHERE NOT EXISTS (
                 SELECT 1 FROM notification_read nr
                 WHERE nr.notification_id = n.notification_id
                 AND nr.employee_id = $1
             )
             ON CONFLICT (notification_id, employee_id) DO NOTHING`,
            [parseInt(employeeId)]
        );

        res.json({ success: true });
    } catch (err) {
        console.error('Error marking all as read:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

module.exports = router;