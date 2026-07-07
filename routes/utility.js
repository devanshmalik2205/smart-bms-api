const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET /api/utility-consumption/dashboard - Fetch analytics for the dashboard
router.get('/dashboard', async (req, res) => {
    try {
        const { orgId, buildingId } = req.query;
        
        // Select updated schema columns
        let utilityQuery = `
            SELECT 
                u.utility_id, u.building_id, u.month, 
                u.electricity_kwh, u.water_kl, u.gas_m3, 
                u.cost, u.electricity_cost, u.water_cost, u.gas_cost, u.total_cost,
                u.peak_demand_kw, u.renewable_energy_kwh, u.co2_emission, u.occupancy_avg,
                b.building_name, br.organisation_id, o.organisation_name
            FROM utility_consumption u
            JOIN building b ON u.building_id = b.building_id
            JOIN branch br ON b.branch_id = br.branch_id
            JOIN organisation o ON br.organisation_id = o.organisation_id
            WHERE 1=1
        `;
        let queryParams = [];

        if (orgId && orgId !== 'all') {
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

        if (orgId && orgId !== 'all') {
            eqParams.push(orgId);
            equipmentQuery += ` AND br.organisation_id = $${eqParams.length}`;
        }

        if (buildingId && buildingId !== 'all') {
             eqParams.push(buildingId);
             equipmentQuery += ` AND b.building_id = $${eqParams.length}`;
        }

        equipmentQuery += ` LIMIT 5`;
        const equipmentRes = await pool.query(equipmentQuery, eqParams);

        // Fetch available buildings for the dropdown filters
        let buildingsQuery = `
            SELECT b.building_id, b.building_name, br.organisation_id, o.organisation_name
            FROM building b
            JOIN branch br ON b.branch_id = br.branch_id
            JOIN organisation o ON br.organisation_id = o.organisation_id
        `;
        let bldgParams = [];
        if (orgId && orgId !== 'all') {
            bldgParams.push(orgId);
            buildingsQuery += ` WHERE br.organisation_id = $${bldgParams.length}`;
        }
        const availableBuildingsRes = await pool.query(buildingsQuery, bldgParams);

        // Fetch organizations for PA role filtering
        const orgsRes = await pool.query(`SELECT organisation_id, organisation_name FROM organisation`);

        res.json({
            consumption: utilityRes.rows,
            equipment: equipmentRes.rows,
            buildings: availableBuildingsRes.rows,
            organizations: orgsRes.rows
        });
    } catch (err) {
        console.error('Error fetching utility data:', err);
        res.status(500).json({ error: 'Server error fetching utility data' });
    }
});

module.exports = router;