const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

// ─── Auto-migrate & Seed: Role Workforce Permissions ──────────────────────────
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS role_workforce_permission (
        permission_id SERIAL PRIMARY KEY,
        role_code VARCHAR(50) NOT NULL,
        feature_name VARCHAR(100) NOT NULL,
        can_read BOOLEAN DEFAULT true,
        can_write BOOLEAN DEFAULT false,
        UNIQUE(role_code, feature_name)
      );
    `);

    // Check if empty, seed defaults
    const check = await pool.query("SELECT COUNT(*) FROM role_workforce_permission");
    if (parseInt(check.rows[0].count, 10) === 0) {
      const defaults = [
        // Employee Management
        ['SA', 'Employee Management', true, true],
        ['PA', 'Employee Management', true, true],
        ['HR', 'Employee Management', true, true],
        ['CEO', 'Employee Management', true, false],
        ['BM', 'Employee Management', true, false],
        ['DM', 'Employee Management', true, false],
        ['EMP', 'Employee Management', true, false],

        // RBAC
        ['SA', 'Role-Based Access Control (RBAC)', true, true],
        ['PA', 'Role-Based Access Control (RBAC)', true, true],

        // Attendance Management
        ['SA', 'Attendance Management', true, true],
        ['PA', 'Attendance Management', true, true],
        ['HR', 'Attendance Management', true, true],
        ['BM', 'Attendance Management', true, true],
        ['DM', 'Attendance Management', true, true],
        ['EMP', 'Attendance Management', true, true],

        // Leave Management
        ['SA', 'Leave Management', true, true],
        ['PA', 'Leave Management', true, true],
        ['HR', 'Leave Management', true, true],
        ['BM', 'Leave Management', true, true],
        ['DM', 'Leave Management', true, true],
        ['EMP', 'Leave Management', true, true],

        // Payroll Management
        ['SA', 'Payroll Management', true, true],
        ['PA', 'Payroll Management', true, true],
        ['HR', 'Payroll Management', true, true],
        ['CEO', 'Payroll Management', true, false],
        ['EMP', 'Payroll Management', true, false]
      ];

      for (const [rc, fn, cr, cw] of defaults) {
        await pool.query(
          `INSERT INTO role_workforce_permission (role_code, feature_name, can_read, can_write)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
          [rc, fn, cr, cw]
        );
      }
      console.log("[roles] Seeded default workforce permissions.");
    } else {
      console.log("[roles] Workforce permissions table ready.");
    }
  } catch (e) {
    console.error("[roles] Migration/Seed skipped:", e.message);
  }
})();

// GET all workforce permissions
router.get("/permissions", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM role_workforce_permission ORDER BY role_code, feature_name");
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch workforce permissions" });
  }
});

router.get("/", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM role ORDER BY role_id ASC");
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch data" });
  }
});

router.post("/", async (req, res) => {
  try {
    const { role_name, name, description, role_code } = req.body;
    const finalName = role_name || name || "Custom Role";
    const finalCode = role_code || "CUST";
    const result = await pool.query(
      "INSERT INTO role (role_name, description, role_code) VALUES ($1, $2, $3) RETURNING *",
      [finalName, description || "", finalCode]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create data" });
  }
});

router.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { role_name, name, description, role_code } = req.body;
    const finalName = role_name || name || "Custom Role";
    const finalCode = role_code || "CUST";
    const result = await pool.query(
      "UPDATE role SET role_name = $1, description = $2, role_code = $3 WHERE role_id = $4 RETURNING *",
      [finalName, description || "", finalCode, id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update data" });
  }
});

router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query("DELETE FROM role WHERE role_id = $1", [id]);
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete data" });
  }
});

module.exports = router;
