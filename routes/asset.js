const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET /api/assets/dashboard - Fetch comprehensive asset analytics and reference lists
router.get('/dashboard', async (req, res) => {
    try {
        // 1. Fetch all assets with joined location and assignee data
        const assetsQuery = `
            SELECT a.asset_id, a.asset_type, a.asset_name, a.purchase_date, a.serial_number, a.status,
                   a.assigned_employee_id, a.room_id,
                   e.first_name || ' ' || e.last_name as assigned_to,
                   r.room_name
            FROM asset a
            LEFT JOIN employee e ON a.assigned_employee_id = e.employee_id
            LEFT JOIN room r ON a.room_id = r.room_id
            ORDER BY a.asset_id DESC
        `;
        const assetsRes = await pool.query(assetsQuery);
        const assets = assetsRes.rows;

        // 2. Fetch recent lifecycle activity
        const activityQuery = `
            SELECT al.lifecycle_id, al.stage as action, al.date, al.remarks, 
                   a.asset_name as item, a.asset_type
            FROM asset_lifecycle al
            JOIN asset a ON al.asset_id = a.asset_id
            ORDER BY al.date DESC, al.lifecycle_id DESC
            LIMIT 8
        `;
        const activityRes = await pool.query(activityQuery);

        // 3. Fetch Employees for Assignment Dropdown
        const employeesRes = await pool.query(`SELECT employee_id, first_name || ' ' || last_name as full_name FROM employee ORDER BY first_name`);
        
        // 4. Fetch Rooms for Location Dropdown
        const roomsRes = await pool.query(`SELECT room_id, room_name FROM room ORDER BY room_name`);

        // 5. Calculate Analytics
        const stats = {
            total: assets.length,
            active: assets.filter(a => a.status === 'active').length,
            maintenance: assets.filter(a => a.status === 'under_maintenance').length,
            inactive: assets.filter(a => a.status === 'inactive' || a.status === 'disposed').length,
            categories: [...new Set(assets.map(a => a.asset_type))].length,
            assigned: assets.filter(a => a.assigned_to).length
        };

        const distribution = [
            { name: 'Active', value: stats.active, percent: Math.round((stats.active / stats.total) * 100) || 0, color: '#68d391' },
            { name: 'Maintenance', value: stats.maintenance, percent: Math.round((stats.maintenance / stats.total) * 100) || 0, color: '#f6ad55' },
            { name: 'Inactive/Disposed', value: stats.inactive, percent: Math.round((stats.inactive / stats.total) * 100) || 0, color: '#fc8181' }
        ];

        const categoryCount = assets.reduce((acc, curr) => {
            acc[curr.asset_type] = (acc[curr.asset_type] || 0) + 1;
            return acc;
        }, {});
        
        const categories = Object.keys(categoryCount).map(key => ({
            name: key,
            count: categoryCount[key],
            assigned: assets.filter(a => a.asset_type === key && a.assigned_to).length
        }));

        res.json({
            assets: assets,
            activity: activityRes.rows,
            stats: stats,
            distribution: distribution,
            categories: categories,
            employees: employeesRes.rows,
            rooms: roomsRes.rows
        });
    } catch (err) {
        console.error('Error fetching asset dashboard data:', err);
        res.status(500).json({ error: 'Server error fetching asset data' });
    }
});

// POST /api/assets - Add a new asset and its barcode
router.post('/', async (req, res) => {
    const client = await pool.connect();
    try {
        const { asset_name, asset_type, serial_number, status, assigned_employee_id, room_id, purchase_date } = req.body;
        const senderId = req.headers['x-user-id'] ? parseInt(req.headers['x-user-id']) : 1;

        await client.query('BEGIN');

        // Insert into Asset table
        const insertAssetQuery = `
            INSERT INTO asset (asset_name, asset_type, serial_number, status, assigned_employee_id, room_id, purchase_date)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING asset_id
        `;
        
        const empId = assigned_employee_id ? parseInt(assigned_employee_id) : null;
        const rmId = room_id ? parseInt(room_id) : null;
        const pDate = purchase_date || new Date().toISOString().split('T')[0];

        const assetRes = await client.query(insertAssetQuery, [
            asset_name, asset_type, serial_number, status || 'active', empId, rmId, pDate
        ]);
        
        const newAssetId = assetRes.rows[0].asset_id;

        // Insert initial lifecycle record
        const insertLifecycleQuery = `
            INSERT INTO asset_lifecycle (asset_id, stage, date, remarks)
            VALUES ($1, 'Purchased/Added', NOW(), 'Asset formally registered into the system with barcode mapping.')
        `;
        await client.query(insertLifecycleQuery, [newAssetId]);

        // Trigger Assignment Notifications if an employee was assigned right away
        if (empId) {
            // 1. Notify the Employee creatively
            const empContent = JSON.stringify({
                text: `You have been officially allocated a new ${asset_type}.`,
                action: 'asset_assigned',
                asset_type: asset_type,
                asset_name: asset_name
            });
            
            const notifEmpRes = await client.query(
                `INSERT INTO notification (employee_id, target_employee_id, title, content, type, is_read, created_at)
                 VALUES ($1, $2, $3, $4, 'it', false, NOW()) RETURNING *`,
                [senderId, empId, 'New Asset Assigned', empContent]
            );

            // 2. Notify Admins (IT, SA, PA) silently via system alert
            const adminsRes = await client.query(`
                SELECT e.employee_id FROM employee e
                JOIN role r ON e.role_id = r.role_id
                WHERE r.role_code IN ('SA', 'PA', 'IT') AND e.employee_id != $1
            `, [empId]);

            const adminContent = JSON.stringify({
                text: `Hardware Allocation Triggered`,
                action: 'admin_asset_alert',
                asset_type: asset_type,
                asset_name: asset_name,
                emp_id: empId
            });

            for (const admin of adminsRes.rows) {
                await client.query(
                    `INSERT INTO notification (employee_id, target_employee_id, title, content, type, is_read, created_at)
                     VALUES ($1, $2, $3, $4, 'it', false, NOW())`,
                    [senderId, admin.employee_id, 'Asset Allocation Log', adminContent]
                );
            }

            // Real-time Socket Emits
            const io = req.app.get('socketio');
            if (io) {
                io.emit('new_notification', notifEmpRes.rows[0]);
            }
        }

        await client.query('COMMIT');
        res.status(201).json({ message: 'Asset created successfully', asset_id: newAssetId, barcode: serial_number });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error creating asset:', err);
        res.status(500).json({ error: 'Failed to create asset' });
    } finally {
        client.release();
    }
});

// PUT /api/assets/:id - Update an existing asset
router.put('/:id', async (req, res) => {
    const client = await pool.connect();
    try {
        const { id } = req.params;
        const { asset_name, asset_type, status, assigned_employee_id, room_id } = req.body;
        const senderId = req.headers['x-user-id'] ? parseInt(req.headers['x-user-id']) : 1;

        await client.query('BEGIN');

        // Check original assignment state to detect changes
        const prevAssetRes = await client.query('SELECT assigned_employee_id FROM asset WHERE asset_id = $1', [id]);
        const oldEmpId = prevAssetRes.rows[0]?.assigned_employee_id;

        const empId = assigned_employee_id ? parseInt(assigned_employee_id) : null;
        const rmId = room_id ? parseInt(room_id) : null;

        const updateQuery = `
            UPDATE asset 
            SET asset_name = $1, asset_type = $2, status = $3, assigned_employee_id = $4, room_id = $5
            WHERE asset_id = $6
            RETURNING *
        `;

        const result = await client.query(updateQuery, [
            asset_name, asset_type, status, empId, rmId, id
        ]);

        if (result.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Asset not found' });
        }

        const insertLifecycleQuery = `
            INSERT INTO asset_lifecycle (asset_id, stage, date, remarks)
            VALUES ($1, 'Update', NOW(), 'Asset details or assignment modified by system administrator.')
        `;
        await client.query(insertLifecycleQuery, [id]);

        // Trigger Assignment Notifications if assignment changed to a new employee
        if (empId && empId !== oldEmpId) {
            // 1. Notify the newly assigned Employee
            const empContent = JSON.stringify({
                text: `You have been officially allocated a ${asset_type}.`,
                action: 'asset_assigned',
                asset_type: asset_type,
                asset_name: asset_name
            });
            
            const notifEmpRes = await client.query(
                `INSERT INTO notification (employee_id, target_employee_id, title, content, type, is_read, created_at)
                 VALUES ($1, $2, $3, $4, 'it', false, NOW()) RETURNING *`,
                [senderId, empId, 'Asset Assigned', empContent]
            );

            // 2. Notify Admins
            const adminsRes = await client.query(`
                SELECT e.employee_id FROM employee e
                JOIN role r ON e.role_id = r.role_id
                WHERE r.role_code IN ('SA', 'PA', 'IT') AND e.employee_id != $1
            `, [empId]);

            const adminContent = JSON.stringify({
                text: `Hardware Re-Allocation Triggered`,
                action: 'admin_asset_alert',
                asset_type: asset_type,
                asset_name: asset_name,
                emp_id: empId
            });

            for (const admin of adminsRes.rows) {
                await client.query(
                    `INSERT INTO notification (employee_id, target_employee_id, title, content, type, is_read, created_at)
                     VALUES ($1, $2, $3, $4, 'it', false, NOW())`,
                    [senderId, admin.employee_id, 'Asset Re-Allocation Log', adminContent]
                );
            }

            const io = req.app.get('socketio');
            if (io) {
                io.emit('new_notification', notifEmpRes.rows[0]);
            }
        }

        await client.query('COMMIT');
        res.status(200).json({ message: 'Asset updated successfully', asset: result.rows[0] });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error updating asset:', err);
        res.status(500).json({ error: 'Failed to update asset' });
    } finally {
        client.release();
    }
});

// PATCH /api/assets/:id/status - Update only the status of an asset (Used for Ticket Sync)
router.patch('/:id/status', async (req, res) => {
    const client = await pool.connect();
    try {
        const { id } = req.params;
        const { status } = req.body;

        await client.query('BEGIN');

        const updateQuery = `
            UPDATE asset 
            SET status = $1
            WHERE asset_id = $2
            RETURNING *
        `;

        const result = await client.query(updateQuery, [status, id]);

        if (result.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Asset not found' });
        }

        const insertLifecycleQuery = `
            INSERT INTO asset_lifecycle (asset_id, stage, date, remarks)
            VALUES ($1, 'Status Sync', NOW(), $2)
        `;
        await client.query(insertLifecycleQuery, [id, `Asset status automatically synced to ${status.replace('_', ' ')} via Ticket module.`]);

        await client.query('COMMIT');
        res.status(200).json({ message: 'Asset status synced successfully', asset: result.rows[0] });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error syncing asset status:', err);
        res.status(500).json({ error: 'Failed to sync asset status' });
    } finally {
        client.release();
    }
});

// DELETE /api/assets/:id - Delete an asset and its lifecycle history
router.delete('/:id', async (req, res) => {
    const client = await pool.connect();
    try {
        const { id } = req.params;

        await client.query('BEGIN');

        // Delete associated lifecycle records first to satisfy foreign key constraints
        await client.query('DELETE FROM asset_lifecycle WHERE asset_id = $1', [id]);

        // Delete the actual asset
        const result = await client.query('DELETE FROM asset WHERE asset_id = $1 RETURNING asset_id', [id]);

        if (result.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Asset not found' });
        }

        await client.query('COMMIT');
        res.status(200).json({ message: 'Asset deleted successfully' });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error deleting asset:', err);
        res.status(500).json({ error: 'Failed to delete asset' });
    } finally {
        client.release();
    }
});

module.exports = router;