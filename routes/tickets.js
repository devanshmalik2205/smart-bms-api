const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// Auto-migrate schema to include new classification and asset columns
(async () => {
    try {
        await pool.query(`ALTER TABLE ticket ADD COLUMN IF NOT EXISTS ticket_type VARCHAR(50) DEFAULT 'public'`);
        await pool.query(`ALTER TABLE ticket ADD COLUMN IF NOT EXISTS category VARCHAR(100) DEFAULT 'Maintenance'`);
        await pool.query(`ALTER TABLE ticket ADD COLUMN IF NOT EXISTS asset_id INTEGER REFERENCES asset(asset_id) ON DELETE SET NULL`);
        console.log("[tickets] Schema ready: ticket_type, category, asset_id columns verified.");
    } catch (e) {
        console.warn("[tickets] Migration skipped:", e.message);
    }
})();

// GET all tickets (Filtered by Role, Branch, and Privacy)
router.get('/', async (req, res) => {
    const role = req.headers['x-user-role'] || 'EMP';
    const orgId = req.headers['x-org-id'] || 1;
    const branchId = req.headers['x-branch-id'] || 1;
    const userId = req.headers['x-user-id'];

    try {
        let query = `
            SELECT 
                t.ticket_id, t.title, t.description, t.priority, t.status, t.created_at,
                t.employee_id as reporter_id, t.assigned_employee_id,
                t.ticket_type, t.category, t.asset_id,
                rep.first_name as reporter_first, rep.last_name as reporter_last,
                assign.first_name as assignee_first, assign.last_name as assignee_last,
                fi.issue_type, r.room_name, a.asset_name
            FROM ticket t
            LEFT JOIN employee rep ON t.employee_id = rep.employee_id
            LEFT JOIN department d ON rep.department_id = d.department_id
            LEFT JOIN branch b ON d.branch_id = b.branch_id
            LEFT JOIN employee assign ON t.assigned_employee_id = assign.employee_id
            LEFT JOIN facility_issue fi ON t.ticket_id = fi.ticket_id
            LEFT JOIN room r ON fi.room_id = r.room_id
            LEFT JOIN asset a ON t.asset_id = a.asset_id
            WHERE 1=1
        `;
        const params = [];
        let paramIdx = 1;

        if (role !== 'PA') {
            if (role === 'SA' || role === 'CEO') {
                // SAs and CEOs see all tickets in their organization
                query += ` AND b.organisation_id = $${paramIdx++}`;
                params.push(orgId);
            } else {
                // Others only see tickets from their own branch
                query += ` AND b.branch_id = $${paramIdx++}`;
                params.push(branchId);
                
                // Privacy Logic: Public is visible to branch, Personal is strictly private to reporter/assignee
                query += ` AND (t.ticket_type = 'public' OR t.employee_id = $${paramIdx} OR t.assigned_employee_id = $${paramIdx})`;
                params.push(userId);
                paramIdx++;
            }
        }

        query += ` ORDER BY t.created_at DESC`;
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching tickets:', err);
        res.status(500).json({ error: 'Server error fetching tickets' });
    }
});

// GET support teams availability (Filtered by org/branch, updates logically with workload)
router.get('/support-availability', async (req, res) => {
    const role = req.headers['x-user-role'] || 'EMP';
    const orgId = req.headers['x-org-id'] || 1;
    const branchId = req.headers['x-branch-id'] || 1;

    try {
        // Logically deduces availability: Total Staff vs Present Staff vs Currently Assigned (Busy) Staff
        let query = `
            SELECT 
                d.department_code,
                COUNT(DISTINCT e.employee_id) as total_staff,
                COUNT(DISTINCT CASE WHEN att.attendance_status = 'present' THEN e.employee_id END) as present_staff,
                COUNT(DISTINCT CASE WHEN t.status IN ('open', 'in_progress') THEN t.assigned_employee_id END) as busy_staff
            FROM employee e
            JOIN department d ON e.department_id = d.department_id
            LEFT JOIN attendance att ON e.employee_id = att.employee_id AND att.attendance_date = CURRENT_DATE
            LEFT JOIN ticket t ON e.employee_id = t.assigned_employee_id AND t.status IN ('open', 'in_progress')
            WHERE d.department_code IN ('IT', 'ENG', 'FAC', 'MNT', 'SEC') AND e.status = 'active'
        `;
        
        const params = [];
        let paramIdx = 1;
        if (role !== 'PA') {
            if (role === 'SA' || role === 'CEO') {
                query += ` AND d.branch_id IN (SELECT branch_id FROM branch WHERE organisation_id = $${paramIdx++})`;
                params.push(orgId);
            } else {
                query += ` AND d.branch_id = $${paramIdx++}`;
                params.push(branchId);
            }
        }

        query += ` GROUP BY d.department_code`;
        const result = await pool.query(query, params);
        
        let itTotal = 0, itActive = 0;
        let maintTotal = 0, maintActive = 0;
        let secTotal = 0, secActive = 0;

        result.rows.forEach(row => {
            const code = row.department_code;
            const t = parseInt(row.total_staff) || 0;
            // If present_staff is 0, we fallback to total_staff for demo purposes, subtract busy staff.
            const p = parseInt(row.present_staff) || t; 
            const b = parseInt(row.busy_staff) || 0;
            const a = Math.max(0, p - b); // Available = Present - Busy
            
            if (code === 'IT' || code === 'ENG') { itTotal += t; itActive += a; }
            if (code === 'FAC' || code === 'MNT') { maintTotal += t; maintActive += a; }
            if (code === 'SEC') { secTotal += t; secActive += a; }
        });

        // Provide realistic fallback if DB doesn't have attendance logged today yet
        if (itTotal === 0 && maintTotal === 0 && secTotal === 0) {
            return res.json([
                { team: 'IT Support', active: 4, total: 5 },
                { team: 'Maintenance', active: 2, total: 8 },
                { team: 'Security', active: 6, total: 6 }
            ]);
        }

        res.json([
            { team: 'IT Support', active: itActive, total: itTotal || 1 },
            { team: 'Maintenance', active: maintActive, total: maintTotal || 1 },
            { team: 'Security', active: secActive, total: secTotal || 1 }
        ]);
    } catch (err) {
        console.error('Error fetching support availability:', err);
        res.status(500).json({ error: 'Server error' });
    }
});

// GET assets for the ticket creation dropdown (Ensures employees only see their assets or public ones)
router.get('/assets', async (req, res) => {
    const role = req.headers['x-user-role'] || 'EMP';
    const userId = req.headers['x-user-id'];
    try {
        let query = `SELECT asset_id, asset_name, serial_number FROM asset WHERE status = 'active'`;
        const params = [];
        
        // Non-admin roles strictly only see their assigned assets OR unassigned/public room assets
        if (role !== 'PA' && role !== 'SA' && role !== 'CEO') {
            query += ` AND (assigned_employee_id = $1 OR assigned_employee_id IS NULL)`;
            params.push(userId);
        }
        
        query += ` ORDER BY asset_name ASC`;
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: 'Server error fetching assets' });
    }
});

// GET employees for assignment (Strict Branch and Role limits applied)
router.get('/employees', async (req, res) => {
    const role = req.headers['x-user-role'] || 'EMP';
    const orgId = req.headers['x-org-id'] || 1;
    const branchId = req.headers['x-branch-id'] || 1;
    try {
        let query = `
            SELECT e.employee_id, e.first_name || ' ' || e.last_name as full_name, e.designation
            FROM employee e
            JOIN department d ON e.department_id = d.department_id
            JOIN branch b ON d.branch_id = b.branch_id
            WHERE e.status = 'active' 
            AND d.department_code IN ('IT', 'ENG', 'FAC', 'MNT', 'SEC')
        `;
        const params = [];
        let paramIdx = 1;

        if (role !== 'PA') {
            if (role === 'SA' || role === 'CEO') {
                query += ` AND b.organisation_id = $${paramIdx++}`;
                params.push(orgId);
            } else {
                query += ` AND b.branch_id = $${paramIdx++}`;
                params.push(branchId);
            }
        }

        query += ` ORDER BY e.first_name ASC`;
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err) {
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
        res.status(500).json({ error: 'Server error fetching comments' });
    }
});

// POST a new comment
router.post('/:id/comments', async (req, res) => {
    try {
        const { id } = req.params;
        const { employee_id, comment } = req.body;
        const query = `INSERT INTO ticket_comment (ticket_id, employee_id, comment, created_at) VALUES ($1, $2, $3, NOW()) RETURNING *`;
        const result = await pool.query(query, [id, employee_id, comment]);
        res.status(201).json(result.rows[0]);
    } catch (err) {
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
        res.status(500).json({ error: 'Server error updating ticket' });
    }
});

// POST to create a new ticket
router.post('/', async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { department_id, employee_id, title, description, priority, ticket_type, category, asset_id } = req.body;
        
        let targetDeptId = department_id;
        if(category === 'IT Support') targetDeptId = 2; // ENG/IT
        else if (category === 'Maintenance') targetDeptId = 4; // FAC/MNT
        else if (category === 'Security') targetDeptId = 19; // SEC

        const ticketQuery = `
            INSERT INTO ticket (department_id, employee_id, title, description, priority, status, created_at, ticket_type, category, asset_id)
            VALUES ($1, $2, $3, $4, $5, 'open', NOW(), $6, $7, $8)
            RETURNING ticket_id
        `;
        
        const aId = asset_id ? parseInt(asset_id) : null;
        
        const ticketRes = await client.query(ticketQuery, [
            targetDeptId || 4, employee_id, title, description, priority || 'medium', 
            ticket_type || 'public', category || 'Maintenance', aId
        ]);

        await client.query('COMMIT');
        res.status(201).json({ message: 'Ticket created successfully', ticket_id: ticketRes.rows[0].ticket_id });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error creating ticket:', err);
        res.status(500).json({ error: 'Failed to create ticket' });
    } finally {
        client.release();
    }
});

module.exports = router;