const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

// GET /api/utility-consumption/dashboard
router.get('/dashboard', async (req, res) => {
    try {
        const { orgId, buildingId } = req.query;
        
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

        // Fetch available buildings for the dropdown filters and add-form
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
        const orgsRes = await pool.query(`SELECT organisation_id, organisation_name FROM organisation`);

        res.json({
            consumption: utilityRes.rows,
            buildings: availableBuildingsRes.rows,
            organizations: orgsRes.rows
        });
    } catch (err) {
        console.error('Error fetching utility data:', err);
        res.status(500).json({ error: 'Server error fetching utility data' });
    }
});

// POST /api/utility-consumption - Add new consumption data
router.post('/', async (req, res) => {
    try {
        const { 
            building_id, month, electricity_kwh, water_kl, gas_m3, 
            total_cost, peak_demand_kw, renewable_energy_kwh, co2_emission 
        } = req.body;

        // Auto-distribute cost if exact breakdown isn't provided (for UX simplicity)
        const eCost = Number(total_cost) * 0.70;
        const wCost = Number(total_cost) * 0.15;
        const gCost = Number(total_cost) * 0.15;

        const insertQuery = `
            INSERT INTO utility_consumption (
                building_id, month, electricity_kwh, water_kl, gas_m3, 
                cost, total_cost, electricity_cost, water_cost, gas_cost,
                peak_demand_kw, renewable_energy_kwh, co2_emission, occupancy_avg
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
            RETURNING *
        `;

        const result = await pool.query(insertQuery, [
            building_id, `${month}-01`, electricity_kwh || 0, water_kl || 0, gas_m3 || 0, 
            total_cost || 0, total_cost || 0, eCost, wCost, gCost,
            peak_demand_kw || 0, renewable_energy_kwh || 0, co2_emission || 0, 500
        ]);

        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Error adding utility data:', err);
        if (err.code === '23505') {
            return res.status(409).json({ error: 'Data for this month and building already exists.' });
        }
        res.status(500).json({ error: 'Failed to add utility consumption data.' });
    }
});

module.exports = router;