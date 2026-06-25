const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET building telemetry and floor structure for an organization
router.get('/telemetry', async (req, res) => {
    const roleCode = req.headers['x-user-role'];
    let orgId = req.headers['x-org-id'] || 1;

    // Platform Admins can drill down into any organization's telemetry via query param
    if (roleCode === 'PA' && req.query.orgId) {
        orgId = req.query.orgId;
    }

    try {
        // 1. Get ALL buildings for this organization
        const buildingsRes = await pool.query(`
            SELECT b.building_id, b.building_name
            FROM building b
            JOIN branch br ON b.branch_id = br.branch_id
            WHERE br.organisation_id = $1
            ORDER BY b.building_id ASC
        `, [orgId]);

        if (buildingsRes.rows.length === 0) {
            return res.json({ buildings: [] });
        }

        const buildingIds = buildingsRes.rows.map(b => b.building_id);

        // 2. Fetch floors for all these buildings, joined with facility issues
        const floorsRes = await pool.query(`
            SELECT 
                f.floor_id, 
                f.building_id,
                f.floor_number, 
                f.description,
                COUNT(i.issue_id) as active_issues
            FROM floor f
            LEFT JOIN room r ON f.floor_id = r.floor_id
            LEFT JOIN facility_issue i ON r.room_id = i.room_id AND i.status IN ('open', 'in_progress')
            WHERE f.building_id = ANY($1)
            GROUP BY f.floor_id, f.building_id, f.floor_number, f.description
            ORDER BY f.floor_number DESC
        `, [buildingIds]);

        // 3. Map floors to their respective buildings and format for UI
        const mappedBuildings = buildingsRes.rows.map(b => {
            const bFloors = floorsRes.rows
                .filter(f => f.building_id === b.building_id)
                .map(f => {
                    const issueCount = parseInt(f.active_issues);
                    const isAlert = issueCount > 0;
                    const isGround = f.floor_number === 0;

                    // Generate contextual names from DB descriptions (e.g. "Third Floor — Finance")
                    let name = isGround ? 'Lobby & Security' : `FL ${f.floor_number}`;
                    if (f.description && f.description.includes('—')) {
                        name = f.description.split('—')[1].trim();
                    }
                    
                    const fullName = isGround ? `FL 0: ${name}` : `FL ${f.floor_number}: ${name}`;

                    return {
                        id: f.floor_id,
                        floor_number: f.floor_number,
                        name: fullName,
                        short_name: isGround ? 'Basement' : `FL ${f.floor_number}`,
                        status: isAlert ? 'Alert' : (isGround ? 'Idle' : 'Optimal'),
                        occupancy: isGround ? 5 : (isAlert ? 95 : Math.floor(Math.random() * 30 + 55)), // mock live telemetry
                        hvac: isAlert ? 'Temp Dev' : (isGround ? 'Eco' : 'Nominal'),
                        issues: issueCount
                    };
                });

            return {
                buildingId: b.building_id,
                buildingName: b.building_name,
                floors: bFloors
            };
        });

        res.json({
            buildings: mappedBuildings
        });

    } catch (err) {
        console.error('Error fetching building telemetry:', err);
        res.status(500).json({ error: 'Server error fetching building data' });
    }
});

module.exports = router;