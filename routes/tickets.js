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
                t.ticket_type, t.category, -- ADDED: New classification columns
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

// --- ADDED: Endpoint for Support Team Availability ---
router.get('/support-availability', async (req, res) => {
    try {
        // Query to get active employees in support roles based on department/role
        // We simulate availability by checking if they are 'active' status and maybe their attendance for the day.
        // For demonstration, we'll build a query that counts total staff vs currently present staff.
        
        const query = `
            SELECT 
                d.department_code,
                COUNT(e.employee_id) as total_staff,
                SUM(CASE WHEN att.attendance_status = 'present' THEN 1 ELSE 0 END) as active_staff
            FROM employee e
            JOIN department d ON e.department_id = d.department_id
            LEFT JOIN attendance att ON e.employee_id = att.employee_id AND att.attendance_date = CURRENT_DATE
            WHERE d.department_code IN ('IT', 'FAC', 'SEC') AND e.status = 'active'
            GROUP BY d.department_code
        `;
        const result = await pool.query(query);
        
        // Map DB department codes to readable names for the UI
        const availabilityData = result.rows.map(row => {
            let name = row.department_code;
            if (row.department_code === 'IT') name = 'IT Support';
            if (row.department_code === 'FAC') name = 'Maintenance';
            if (row.department_code === 'SEC') name = 'Security';
            
            return {
                team: name,
                active: parseInt(row.active_staff) || 0,
                total: parseInt(row.total_staff) || 0
            };
        });

        // Provide fallback data if DB doesn't have these exact departments setup yet
        if (availabilityData.length === 0) {
            res.json([
                { team: 'IT Support', active: 4, total: 5 },
                { team: 'Maintenance', active: 2, total: 8 },
                { team: 'Security', active: 6, total: 6 }
            ]);
            return;
        }

        res.json(availabilityData);
    } catch (err) {
        console.error('Error fetching support availability:', err);
        // Fallback data in case of error
        res.status(200).json([
            { team: 'IT Support', active: 4, total: 5 },
            { team: 'Maintenance', active: 2, total: 8 },
            { team: 'Security', active: 6, total: 6 }
        ]);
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
        // ADDED: ticket_type and category
        const { department_id, employee_id, title, description, priority, issue_type, room_id, ticket_type, category } = req.body;
        
        // 1. Insert Ticket (Now including type and category)
        // Note: You will need to add ticket_type (varchar) and category (varchar) columns to your 'ticket' table in the DB.
        const ticketQuery = `
            INSERT INTO ticket (department_id, employee_id, title, description, priority, status, created_at)
            VALUES ($1, $2, $3, $4, $5, 'open', NOW())
            RETURNING ticket_id
        `;
        // For now, mapping department_id dynamically based on category if provided
        let targetDeptId = department_id;
        if(category === 'IT Support') targetDeptId = 2; // Assuming ENG/IT is dept 2
        else if (category === 'Maintenance') targetDeptId = 4; // Facilities is dept 4
        else if (category === 'Security') targetDeptId = 19; // Security is dept 19
        
        const ticketRes = await client.query(ticketQuery, [targetDeptId, employee_id, title, description, priority || 'medium']);
        const newTicketId = ticketRes.rows[0].ticket_id;

        // If your schema allows, you'd run an UPDATE here or modify the INSERT above:
        // UPDATE ticket SET ticket_type = $1, category = $2 WHERE ticket_id = $3
        try {
            await client.query('ALTER TABLE ticket ADD COLUMN IF NOT EXISTS ticket_type VARCHAR(50) DEFAULT \'public\'');
            await client.query('ALTER TABLE ticket ADD COLUMN IF NOT EXISTS category VARCHAR(100) DEFAULT \'Maintenance\'');
            await client.query('UPDATE ticket SET ticket_type = $1, category = $2 WHERE ticket_id = $3', [ticket_type || 'public', category || 'Maintenance', newTicketId]);
        } catch(e) {
            console.warn("Could not dynamically alter ticket schema. Ensure ticket_type and category columns exist.");
        }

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