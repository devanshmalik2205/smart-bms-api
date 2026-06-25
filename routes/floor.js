const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET floors for a specific building, including active issues
router.get('/building/:buildingId', async (req, res) => {
    const { buildingId } = req.params;

    try {
        // LEFT JOIN ensures we fetch all floors even if they have no rooms/issues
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
            WHERE f.building_id = $1
            GROUP BY f.floor_id, f.building_id, f.floor_number, f.description
            ORDER BY f.floor_number DESC
        `, [buildingId]);

        const floors = floorsRes.rows.map(f => {
            const issueCount = parseInt(f.active_issues);
            const isAlert = issueCount > 0;
            
            // Map the exact description provided from the database
            const desc = f.description || `FL ${f.floor_number}`;

            return {
                id: f.floor_id,
                floor_number: f.floor_number,
                name: desc,
                short_name: `FL ${f.floor_number}`,
                status: isAlert ? 'Alert' : 'Optimal',
                occupancy: 'N/A', // Removed mock random data, reflects true db state
                hvac: isAlert ? 'Check' : 'Nominal',
                issues: issueCount
            };
        });

        res.json(floors);
    } catch (err) {
        console.error('Error fetching floors:', err);
        res.status(500).json({ error: 'Server error fetching floors' });
    }
});

module.exports = router;