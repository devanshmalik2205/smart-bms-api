const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET organization members for the chat directory
router.get('/members', async (req, res) => {
    const orgId = req.headers['x-org-id'] || 1;
    const currentUserId = req.headers['x-user-id'] || 0;

    try {
        // Updated Query: Pulls the exact timestamp of the MOST RECENT message between the current user 
        // and each contact. This ensures the directory sorts perfectly by recent activity on initial load.
        const query = `
            SELECT
                e.employee_id as id,
                CONCAT(e.first_name, ' ', e.last_name) as name,
                e.email,
                d.department_name as role,
                (
                    SELECT MAX(sent_at) 
                    FROM message m 
                    WHERE (m.sender_id = e.employee_id AND m.receiver_id = $2) 
                       OR (m.sender_id = $2 AND m.receiver_id = e.employee_id)
                ) as "lastMessageAt"
            FROM employee e
                     JOIN department d ON e.department_id = d.department_id
                     JOIN branch b ON d.branch_id = b.branch_id
            WHERE b.organisation_id = $1 AND e.employee_id != $2
            ORDER BY "lastMessageAt" DESC NULLS LAST, e.first_name ASC
        `;
        const result = await pool.query(query, [parseInt(orgId), parseInt(currentUserId)]);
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
        const result = await pool.query(query, [currentUserId, chatWithId]);
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching messages:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// GET unread message counts grouped by sender
router.get('/unread', async (req, res) => {
    const currentUserId = req.headers['x-user-id'];

    if (!currentUserId) {
        return res.status(400).json({ error: 'Missing user id' });
    }

    try {
        const result = await pool.query(
            `SELECT sender_id, COUNT(*)::int as count
             FROM message
             WHERE receiver_id = $1 AND is_read = false
             GROUP BY sender_id`,
            [parseInt(currentUserId)]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching unread counts:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// PATCH mark all messages from a sender as read
router.patch('/read', async (req, res) => {
    const currentUserId = req.headers['x-user-id'] || req.body.currentUserId;
    const { senderId } = req.body;

    if (!currentUserId || !senderId) {
        return res.status(400).json({ error: 'Missing currentUserId or senderId mapping arrays' });
    }

    try {
        await pool.query(
            `UPDATE message
             SET is_read = true
             WHERE receiver_id = $1 AND sender_id = $2 AND is_read = false`,
            [parseInt(currentUserId), parseInt(senderId)]
        );
        res.json({ success: true });
    } catch (err) {
        console.error('Error marking messages as read:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// POST send a message (With Socket distribution functionality embedded)
router.post('/send', async (req, res) => {
    const { senderId, recipientId, content } = req.body;

    if (!senderId || !recipientId || !content) {
        return res.status(400).json({ error: 'Missing required fields' });
    }

    try {
        const result = await pool.query(
            `INSERT INTO message (sender_id, receiver_id, message_text, is_read)
             VALUES ($1, $2, $3, false)
                 RETURNING message_id, sender_id, receiver_id, message_text as content, sent_at as timestamp`,
            [senderId, recipientId, content]
        );

        const newMessage = result.rows[0];

        // Access the Socket.io variables bound inside server.js
        const io = req.app.get('socketio');
        const connectedUsers = req.app.get('connectedUsers');

        // Locate whether recipient target is online right now
        const recipientSocketId = connectedUsers.get(String(recipientId));
        if (recipientSocketId && io) {
            // Push message directly to recipient stream line
            io.to(recipientSocketId).emit('receive_message', newMessage);
        }

        res.status(201).json(newMessage);
    } catch (err) {
        console.error('Error sending message:', err);
        res.status(500).json({ error: 'Failed to send message' });
    }
});

module.exports = router;