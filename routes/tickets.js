const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET all tickets with related info (reporter, assignee, issue details)
router.get('/', async (req, res) => {
    try {
        const query = `
            SELECT 
                t.ticket_id, t.title, t.description, t.priority, t.status, t.created_at,
                t.employee_id as reporter_id, t.assigned_employee_id,
                rep.first_name as reporter_first, rep.last_name as reporter_last,
                assign.first_name as assignee_first, assign.last_name as assignee_last,
                fi.issue_type, r.room_name
            FROM ticket t
            LEFT JOIN employee rep ON t.employee_id = rep.employee_id
            LEFT JOIN employee assign ON t.assigned_employee_id = assign.employee_id
            LEFT JOIN facility_issue fi ON t.ticket_id = fi.ticket_id
            LEFT JOIN room r ON fi.room_id = r.room_id
            ORDER BY t.created_at DESC
        `;
        const result = await pool.query(query);
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching tickets:', err);
        res.status(500).json({ error: 'Server error fetching tickets' });
    }
});

// GET employees for the assignment dropdown
router.get('/employees', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT employee_id, first_name || ' ' || last_name as full_name, designation
            FROM employee 
            WHERE status = 'active'
            ORDER BY first_name
        `);
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching employees:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// GET comments for a specific ticket
router.get('/:id/comments', async (req, res) => {
    try {
        const { id } = req.params;
        const query = `
            SELECT tc.*, e.first_name, e.last_name, e.designation
            FROM ticket_comment tc
            JOIN employee e ON tc.employee_id = e.employee_id
            WHERE tc.ticket_id = $1
            ORDER BY tc.created_at ASC
        `;
        const result = await pool.query(query, [id]);
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching comments:', err);
        res.status(500).json({ error: 'Server error fetching comments' });
    }
});

// POST a new comment
router.post('/:id/comments', async (req, res) => {
    try {
        const { id } = req.params;
        const { employee_id, comment } = req.body;
        
        const query = `
            INSERT INTO ticket_comment (ticket_id, employee_id, comment, created_at)
            VALUES ($1, $2, $3, NOW())
            RETURNING *
        `;
        const result = await pool.query(query, [id, employee_id, comment]);
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Error adding comment:', err);
        res.status(500).json({ error: 'Server error adding comment' });
    }
});

// PATCH to update ticket status and assignment
router.patch('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { status, assigned_employee_id } = req.body;
        
        const query = `
            UPDATE ticket 
            SET status = COALESCE($1, status),
                assigned_employee_id = COALESCE($2, assigned_employee_id),
                resolved_at = CASE WHEN $1 = 'resolved' THEN NOW() ELSE resolved_at END
            WHERE ticket_id = $3
            RETURNING *
        `;
        const result = await pool.query(query, [status, assigned_employee_id, id]);
        res.json(result.rows[0]);
    } catch (err) {
        console.error('Error updating ticket:', err);
        res.status(500).json({ error: 'Server error updating ticket' });
    }
});

// POST to create a new ticket
router.post('/', async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { department_id, employee_id, title, description, priority, issue_type, room_id } = req.body;
        
        // 1. Insert Ticket
        const ticketQuery = `
            INSERT INTO ticket (department_id, employee_id, title, description, priority, status, created_at)
            VALUES ($1, $2, $3, $4, $5, 'open', NOW())
            RETURNING ticket_id
        `;
        const ticketRes = await client.query(ticketQuery, [department_id, employee_id, title, description, priority || 'medium']);
        const newTicketId = ticketRes.rows[0].ticket_id;

        // 2. If facility issue details provided, map them
        if (issue_type || room_id) {
            const issueQuery = `
                INSERT INTO facility_issue (ticket_id, room_id, issue_type, severity, status, reported_at)
                VALUES ($1, $2, $3, $4, 'open', NOW())
            `;
            await client.query(issueQuery, [newTicketId, room_id || null, issue_type || 'General', priority || 'medium']);
        }

        await client.query('COMMIT');
        res.status(201).json({ message: 'Ticket created successfully', ticket_id: newTicketId });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error creating ticket:', err);
        res.status(500).json({ error: 'Failed to create ticket' });
    } finally {
        client.release();
    }
});

module.exports = router;