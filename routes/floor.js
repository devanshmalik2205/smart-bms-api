const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET floor telemetry and structure for the active organization
router.get('/telemetry', async (req, res) => {
    const orgId = req.headers['x-org-id'] || 1;

    try {
        // 1. Get the primary building for this organization
        const buildingRes = await pool.query(`
            SELECT b.building_id, b.building_name
            FROM building b
            JOIN branch br ON b.branch_id = br.branch_id
            WHERE br.organisation_id = $1
            ORDER BY b.building_id ASC
            LIMIT 1
        `, [orgId]);

        if (buildingRes.rows.length === 0) {
            return res.json({ buildingName: 'No Building Found', floors: [] });
        }

        const buildingId = buildingRes.rows[0].building_id;
        const buildingName = buildingRes.rows[0].building_name;

        // 2. Fetch floors, join with rooms and active issues to determine status
        const floorsRes = await pool.query(`
            SELECT 
                f.floor_id, 
                f.floor_number, 
                f.description,
                COUNT(i.issue_id) as active_issues
            FROM floor f
            LEFT JOIN room r ON f.floor_id = r.floor_id
            LEFT JOIN facility_issue i ON r.room_id = i.room_id AND i.status IN ('open', 'in_progress')
            WHERE f.building_id = $1
            GROUP BY f.floor_id, f.floor_number, f.description
            ORDER BY f.floor_number DESC
        `, [buildingId]);

        // 3. Map DB data to UI telemetry format
        const floors = floorsRes.rows.map(f => {
            const issueCount = parseInt(f.active_issues);
            const isAlert = issueCount > 0;
            const isGround = f.floor_number === 0;

            // Generate contextual names and mock live telemetry based on floor role
            let name = isGround ? 'Basement / Lobby' : `FL ${f.floor_number}`;
            if (f.description && f.description.includes('—')) {
                name = `FL ${f.floor_number}: ${f.description.split('—')[1].trim()}`;
            }

            return {
                id: f.floor_id,
                floor_number: f.floor_number,
                name: name,
                short_name: isGround ? 'Basement' : `FL ${f.floor_number}`,
                status: isAlert ? 'Alert' : (isGround ? 'Idle' : 'Optimal'),
                occupancy: isGround ? 5 : (isAlert ? 95 : Math.floor(Math.random() * 30 + 55)), // e.g. 55-85%
                hvac: isAlert ? 'Temp Dev' : (isGround ? 'Eco' : 'Nominal'),
                issues: issueCount
            };
        });

        res.json({
            buildingName,
            floors
        });

    } catch (err) {
        console.error('Error fetching floor telemetry:', err);
        res.status(500).json({ error: 'Server error fetching floor data' });
    }
});

module.exports = router;