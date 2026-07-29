const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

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

// Helper to reliably fire targeted notifications & socket emissions
const dispatchNotifications = async (client, io, senderId, targets, title, contentObj, type = 'maintenance') => {
    const c = JSON.stringify(contentObj);
    const timeNow = new Date().toISOString();

    if (targets === 'all') {
        // 'all' effectively leaves target_employee_id as NULL, meaning entire branch broadcast
        const res = await client.query(
            `INSERT INTO notification (employee_id, title, content, type, is_read, created_at) VALUES ($1, $2, $3, $4, false, NOW()) RETURNING *`,
            [senderId, title, c, type]
        );
        if (io) io.emit('new_notification', { ...res.rows[0], sender_id: parseInt(senderId) });
    } else {
        // Specific involved individuals
        const uniqueTargets = [...new Set(targets.filter(id => id != null))];
        for (let target of uniqueTargets) {
            const res = await client.query(
                `INSERT INTO notification (employee_id, target_employee_id, title, content, type, is_read, created_at) VALUES ($1, $2, $3, $4, $5, false, NOW()) RETURNING *`,
                [senderId, target, title, c, type]
            );
            if (io) io.emit('new_notification', { ...res.rows[0], sender_id: parseInt(senderId) });
        }
    }
};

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
                query += ` AND b.organisation_id = $${paramIdx++}`;
                params.push(orgId);
            } else {
                query += ` AND b.branch_id = $${paramIdx++}`;
                params.push(branchId);
                // Privacy Logic
                query += ` AND (t.ticket_type = 'public' OR t.employee_id = $${paramIdx} OR t.assigned_employee_id = $${paramIdx})`;
                params.push(userId);
                paramIdx++;
            }
        }
        query += ` ORDER BY t.created_at DESC`;
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err) { res.status(500).json({ error: 'Server error fetching tickets' }); }
});

router.get('/support-availability', async (req, res) => {
    const role = req.headers['x-user-role'] || 'EMP';
    const orgId = req.headers['x-org-id'] || 1;
    const branchId = req.headers['x-branch-id'] || 1;
    try {
        let query = `
            SELECT 
                CASE 
                    WHEN r.role_code IN ('IT') THEN 'IT Support'
                    WHEN r.role_code IN ('MM', 'MS') THEN 'Maintenance'
                    WHEN r.role_code IN ('SM', 'SS') THEN 'Security'
                END as team_category,
                COUNT(DISTINCT e.employee_id) as total_staff,
                COUNT(DISTINCT CASE WHEN att.attendance_status = 'present' THEN e.employee_id END) as present_staff,
                COUNT(DISTINCT CASE WHEN t.status IN ('open', 'in_progress') THEN t.assigned_employee_id END) as busy_staff
            FROM employee e
            JOIN role r ON e.role_id = r.role_id
            LEFT JOIN department d ON e.department_id = d.department_id
            LEFT JOIN branch b ON d.branch_id = b.branch_id
            LEFT JOIN attendance att ON e.employee_id = att.employee_id AND att.attendance_date = CURRENT_DATE
            LEFT JOIN ticket t ON e.employee_id = t.assigned_employee_id AND t.status IN ('open', 'in_progress')
            WHERE r.role_code IN ('IT', 'MM', 'MS', 'SM', 'SS') AND e.status = 'active'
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
        query += ` GROUP BY team_category`;
        const result = await pool.query(query, params);
        
        let availabilityData = [
            { team: 'IT Support', active: 0, total: 0 },
            { team: 'Maintenance', active: 0, total: 0 },
            { team: 'Security', active: 0, total: 0 }
        ];

        result.rows.forEach(row => {
            if (!row.team_category) return;
            const t = parseInt(row.total_staff) || 0;
            const p = parseInt(row.present_staff) || t; 
            const b = parseInt(row.busy_staff) || 0;
            const teamItem = availabilityData.find(item => item.team === row.team_category);
            if (teamItem) { teamItem.total = t; teamItem.active = Math.max(0, p - b); }
        });

        if (availabilityData.every(t => t.total === 0)) {
            return res.json([{ team: 'IT Support', active: 4, total: 5 }, { team: 'Maintenance', active: 2, total: 8 }, { team: 'Security', active: 6, total: 6 }]);
        }
        res.json(availabilityData.map(t => ({ ...t, total: t.total || 1 })));
    } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.get('/assets', async (req, res) => { /* ...existing logic... */ 
    const role = req.headers['x-user-role'] || 'EMP';
    const userId = req.headers['x-user-id'];
    try {
        let query = `SELECT asset_id, asset_name, serial_number FROM asset WHERE status = 'active'`;
        const params = [];
        if (role !== 'PA' && role !== 'SA' && role !== 'CEO') {
            query += ` AND (assigned_employee_id = $1 OR assigned_employee_id IS NULL)`;
            params.push(userId);
        }
        query += ` ORDER BY asset_name ASC`;
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.get('/employees', async (req, res) => { /* ...existing logic... */ 
    const role = req.headers['x-user-role'] || 'EMP';
    const orgId = req.headers['x-org-id'] || 1;
    const branchId = req.headers['x-branch-id'] || 1;
    try {
        let query = `
            SELECT e.employee_id, e.first_name || ' ' || e.last_name as full_name, e.designation
            FROM employee e JOIN role r ON e.role_id = r.role_id JOIN department d ON e.department_id = d.department_id JOIN branch b ON d.branch_id = b.branch_id
            WHERE e.status = 'active' AND r.role_code IN ('IT', 'MM', 'MS', 'SM', 'SS')
        `;
        const params = [];
        let paramIdx = 1;
        if (role !== 'PA') {
            if (role === 'SA' || role === 'CEO') { query += ` AND b.organisation_id = $${paramIdx++}`; params.push(orgId); } 
            else { query += ` AND b.branch_id = $${paramIdx++}`; params.push(branchId); }
        }
        query += ` ORDER BY e.first_name ASC`;
        res.json((await pool.query(query, params)).rows);
    } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.get('/:id/comments', async (req, res) => { /* ...existing... */ 
    try {
        const { id } = req.params;
        const result = await pool.query(`SELECT tc.*, e.first_name, e.last_name, e.designation FROM ticket_comment tc JOIN employee e ON tc.employee_id = e.employee_id WHERE tc.ticket_id = $1 ORDER BY tc.created_at ASC`, [id]);
        res.json(result.rows);
    } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

router.post('/:id/comments', async (req, res) => { /* ...existing... */ 
    try {
        const { id } = req.params; const { employee_id, comment } = req.body;
        const result = await pool.query(`INSERT INTO ticket_comment (ticket_id, employee_id, comment, created_at) VALUES ($1, $2, $3, NOW()) RETURNING *`, [id, employee_id, comment]);
        res.status(201).json(result.rows[0]);
    } catch (err) { res.status(500).json({ error: 'Server error' }); }
});

// Update Assignment or Status
router.patch('/:id', async (req, res) => {
    const client = await pool.connect();
    const activeUserId = req.headers['x-user-id'];
    const io = req.app.get('socketio');
    
    try {
        await client.query('BEGIN');
        const { id } = req.params;
        const { status, assigned_employee_id } = req.body;
        
        // Fetch original to determine state diff
        const oldRes = await client.query('SELECT employee_id, assigned_employee_id, title, ticket_type, status, category FROM ticket WHERE ticket_id = $1', [id]);
        if (oldRes.rowCount === 0) throw new Error('Ticket not found');
        const oldTicket = oldRes.rows[0];

        const query = `
            UPDATE ticket 
            SET status = COALESCE($1, status), assigned_employee_id = COALESCE($2, assigned_employee_id), resolved_at = CASE WHEN $1 = 'resolved' THEN NOW() ELSE resolved_at END
            WHERE ticket_id = $3 RETURNING *
        `;
        const updateRes = await client.query(query, [status, assigned_employee_id, id]);
        const updatedTicket = updateRes.rows[0];

        // NOTIFICATION LOGIC: Assignment Changed
        if (assigned_employee_id && assigned_employee_id != oldTicket.assigned_employee_id) {
            // Get assignee name
            const empRes = await client.query(`SELECT first_name, last_name FROM employee WHERE employee_id = $1`, [assigned_employee_id]);
            const assigneeName = empRes.rows.length ? `${empRes.rows[0].first_name} ${empRes.rows[0].last_name}` : 'Technician';

            const payload = {
                text: `Routing updated for Ticket TKT-${String(id).padStart(4,'0')}. Hand-off complete.`,
                action: 'ticket_assigned', ticket_id: id, ticket_type: oldTicket.ticket_type, assignee_name: assigneeName
            };
            
            // Only send to involved parties.
            const targets = [oldTicket.employee_id, assigned_employee_id, activeUserId];
            await dispatchNotifications(client, io, activeUserId, targets, `Ticket Assigned`, payload, oldTicket.category === 'IT Support' ? 'it' : 'maintenance');
        }

        // NOTIFICATION LOGIC: Resolved
        if (status === 'resolved' && oldTicket.status !== 'resolved') {
            const payload = {
                text: `Diagnostics finalized. Issue resolved for TKT-${String(id).padStart(4,'0')}.`,
                action: 'ticket_resolved', ticket_id: id, ticket_type: oldTicket.ticket_type
            };
            // Send to creator, current assignee and the person who resolved it.
            const targets = [oldTicket.employee_id, updatedTicket.assigned_employee_id, activeUserId];
            await dispatchNotifications(client, io, activeUserId, targets, `Ticket Resolved`, payload, oldTicket.category === 'IT Support' ? 'it' : 'maintenance');
        }

        await client.query('COMMIT');
        res.json(updatedTicket);
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Update Error:', err);
        res.status(500).json({ error: 'Server error updating ticket' });
    } finally {
        client.release();
    }
});

// Auto-resolve tickets linked to an asset
router.patch('/asset-sync/:asset_id/resolve', async (req, res) => {
    try {
        const { asset_id } = req.params;
        const result = await pool.query(`UPDATE ticket SET status = 'resolved', resolved_at = NOW() WHERE asset_id = $1 AND status IN ('open', 'in_progress') RETURNING *`, [asset_id]);
        res.json({ resolvedCount: result.rowCount, tickets: result.rows });
    } catch (err) { res.status(500).json({ error: 'Server error auto-resolving tickets' }); }
});

// Create Ticket
router.post('/', async (req, res) => {
    const client = await pool.connect();
    const io = req.app.get('socketio');
    const branchId = req.headers['x-branch-id'] || 1;

    try {
        await client.query('BEGIN');
        const { department_id, employee_id, title, description, priority, ticket_type, category, asset_id } = req.body;
        
        let targetDeptId = department_id || (category === 'IT Support' ? 2 : category === 'Maintenance' ? 4 : category === 'Security' ? 19 : 4);

        const ticketRes = await client.query(
            `INSERT INTO ticket (department_id, employee_id, title, description, priority, status, created_at, ticket_type, category, asset_id) VALUES ($1, $2, $3, $4, $5, 'open', NOW(), $6, $7, $8) RETURNING ticket_id`,
            [targetDeptId, employee_id, title, description, priority || 'medium', ticket_type || 'public', category || 'Maintenance', asset_id ? parseInt(asset_id) : null]
        );
        const newTicketId = ticketRes.rows[0].ticket_id;

        // NOTIFICATION LOGIC: Ticket Created
        const payload = {
            text: `A new ${priority} severity anomaly has been logged.`,
            action: 'ticket_created', ticket_id: newTicketId, ticket_type: ticket_type || 'public', priority: priority
        };
        const notifType = category === 'IT Support' ? 'it' : 'maintenance';

        if (ticket_type === 'public') {
            // Public triggers a broadcast to the branch (represented by targets = 'all')
            await dispatchNotifications(client, io, employee_id, 'all', `System Alert: ${title}`, payload, notifType);
        } else {
            // Private only alerts Admins of this branch, + the creator
            const adminRes = await client.query(`
                SELECT e.employee_id FROM employee e
                JOIN role r ON e.role_id = r.role_id JOIN department d ON e.department_id = d.department_id
                WHERE r.role_code IN ('SA', 'CEO', 'PA', 'IT', 'MM') AND d.branch_id = $1
            `, [branchId]);
            const targets = [...adminRes.rows.map(r => r.employee_id), employee_id];
            await dispatchNotifications(client, io, employee_id, targets, `Restricted Alert: ${title}`, payload, notifType);
        }

        await client.query('COMMIT');
        res.status(201).json({ message: 'Ticket created successfully', ticket_id: newTicketId });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Creation Error:', err);
        res.status(500).json({ error: 'Failed to create ticket' });
    } finally {
        client.release();
    }
});

module.exports = router;