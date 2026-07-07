const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET /api/utility-consumption/dashboard - Fetch analytics for the dashboard
router.get('/dashboard', async (req, res) => {
    try {
        const { orgId, buildingId } = req.query;
        let utilityQuery = `
            SELECT 
                u.utility_id, u.building_id, u.month, 
                u.electricity_usage, u.water_usage, u.gas_usage, u.cost,
                b.building_name, br.organisation_id
            FROM utility_consumption u
            JOIN building b ON u.building_id = b.building_id
            JOIN branch br ON b.branch_id = br.branch_id
            WHERE 1=1
        `;
        let queryParams = [];

        if (orgId) {
            queryParams.push(orgId);
            utilityQuery += ` AND br.organisation_id = $${queryParams.length}`;
        }
        
        if (buildingId && buildingId !== 'all') {
            queryParams.push(buildingId);
            utilityQuery += ` AND u.building_id = $${queryParams.length}`;
        }

        utilityQuery += ` ORDER BY u.month ASC`;

        const utilityRes = await pool.query(utilityQuery, queryParams);

        // Fetch top energy-consuming assets (mocking energy correlation)
        // If we want to be highly accurate, we'd join asset -> room -> floor -> building -> branch
        let equipmentQuery = `
            SELECT a.asset_id, a.asset_name as name, a.asset_type, a.serial_number
            FROM asset a
            JOIN room r ON a.room_id = r.room_id
            JOIN floor f ON r.floor_id = f.floor_id
            JOIN building b ON f.building_id = b.building_id
            JOIN branch br ON b.branch_id = br.branch_id
            WHERE a.status = 'active'
        `;
        let eqParams = [];

        if (orgId) {
            eqParams.push(orgId);
            equipmentQuery += ` AND br.organisation_id = $${eqParams.length}`;
        }

        if (buildingId && buildingId !== 'all') {
             eqParams.push(buildingId);
             equipmentQuery += ` AND b.building_id = $${eqParams.length}`;
        }

        equipmentQuery += ` LIMIT 5`;
        const equipmentRes = await pool.query(equipmentQuery, eqParams);

        res.json({
            consumption: utilityRes.rows,
            equipment: equipmentRes.rows
        });
    } catch (err) {
        console.error('Error fetching utility data:', err);
        res.status(500).json({ error: 'Server error fetching utility data' });
    }
});

module.exports = router;