const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET /api/assets/dashboard - Fetch comprehensive asset analytics and lists
router.get('/dashboard', async (req, res) => {
    try {
        // 1. Fetch all assets with joined location and assignee data
        const assetsQuery = `
            SELECT a.asset_id, a.asset_type, a.asset_name, a.purchase_date, a.serial_number, a.status,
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

        // 3. Calculate Analytics
        const stats = {
            total: assets.length,
            active: assets.filter(a => a.status === 'active').length,
            maintenance: assets.filter(a => a.status === 'under_maintenance').length,
            inactive: assets.filter(a => a.status === 'inactive' || a.status === 'disposed').length,
            categories: [...new Set(assets.map(a => a.asset_type))].length,
            assigned: assets.filter(a => a.assigned_to).length
        };

        // 4. Calculate Distribution for Pie Chart
        const distribution = [
            { name: 'Active', value: stats.active, percent: Math.round((stats.active / stats.total) * 100) || 0, color: '#68d391' },
            { name: 'Maintenance', value: stats.maintenance, percent: Math.round((stats.maintenance / stats.total) * 100) || 0, color: '#f6ad55' },
            { name: 'Inactive/Disposed', value: stats.inactive, percent: Math.round((stats.inactive / stats.total) * 100) || 0, color: '#fc8181' }
        ];

        // 5. Aggregate categories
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
            categories: categories
        });
    } catch (err) {
        console.error('Error fetching asset dashboard data:', err);
        res.status(500).json({ error: 'Server error fetching asset data' });
    }
});

module.exports = router;