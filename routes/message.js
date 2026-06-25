const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET organization members for the chat directory
router.get('/members', async (req, res) => {
    const orgId = req.headers['x-org-id'];
    const currentUserId = req.headers['x-user-id'];

    if (!orgId) return res.status(400).json({ error: 'Organization ID is required' });

    try {
        // Fetch all employees, grouping by their department/role. 
        // Using department_name as 'role' since it's readily joined and reliable.
        const query = `
          SELECT 
            e.employee_id as id, 
            CONCAT(e.first_name, ' ', e.last_name) as name, 
            e.email,
            d.department_name as role
          FROM employee e
          JOIN department d ON e.department_id = d.department_id
          JOIN branch b ON d.branch_id = b.branch_id
          WHERE b.organisation_id = $1 AND e.employee_id != $2
          ORDER BY d.department_name ASC, e.first_name ASC
        `;
        // Explicitly parse to integers to prevent PostgreSQL type mismatch errors
        const result = await pool.query(query, [parseInt(orgId) || 0, parseInt(currentUserId) || 0]);
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching members:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// GET chat history with a specific user
router.get('/', async (req, res) => {
    const currentUserId = req.headers['x-user-id'];
    const chatWithId = req.query.chatWith;

    if (!currentUserId || !chatWithId) {
        return res.status(400).json({ error: 'Missing user parameters' });
    }

    try {
        const query = `
          SELECT message_id, sender_id, receiver_id, message_text as content, sent_at as timestamp
          FROM message
          WHERE (sender_id = $1 AND receiver_id = $2)
             OR (sender_id = $2 AND receiver_id = $1)
          ORDER BY sent_at ASC
        `;
        // Explicitly parse to integers to prevent PostgreSQL type mismatch errors
        const result = await pool.query(query, [parseInt(currentUserId, 10), parseInt(chatWithId, 10)]);
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching messages:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// POST send a message
router.post('/send', async (req, res) => {
    const { senderId, recipientId, content } = req.body;

    if (!senderId || !recipientId || !content) {
        return res.status(400).json({ error: 'Missing required fields' });
    }

    try {
        const result = await pool.query(
            `INSERT INTO message (sender_id, receiver_id, message_text) 
             VALUES ($1, $2, $3) RETURNING message_id, sender_id, receiver_id, message_text as content, sent_at as timestamp`,
            [parseInt(senderId, 10), parseInt(recipientId, 10), content]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Error sending message:', err);
        res.status(500).json({ error: 'Failed to send message' });
    }
});

module.exports = router;