const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

const workforcePermissionDefaults = [
  // Employee Management
  ["SA", "Employee Management", true, true],
  ["PA", "Employee Management", true, true],
  ["HR", "Employee Management", true, true],
  ["CEO", "Employee Management", true, false],
  ["BM", "Employee Management", true, false],
  ["DM", "Employee Management", true, false],
  ["MM", "Employee Management", true, false],
  ["SM", "Employee Management", true, false],
  ["IT", "Employee Management", true, false],
  ["EMP", "Employee Management", true, false],
  ["SS", "Employee Management", false, false],
  ["MS", "Employee Management", false, false],

  // RBAC
  ["SA", "Role-Based Access Control (RBAC)", true, true],
  ["PA", "Role-Based Access Control (RBAC)", true, true],
  ["IT", "Role-Based Access Control (RBAC)", true, false],
  ["HR", "Role-Based Access Control (RBAC)", false, false],
  ["CEO", "Role-Based Access Control (RBAC)", false, false],
  ["BM", "Role-Based Access Control (RBAC)", false, false],
  ["DM", "Role-Based Access Control (RBAC)", false, false],
  ["MM", "Role-Based Access Control (RBAC)", false, false],
  ["SM", "Role-Based Access Control (RBAC)", false, false],
  ["EMP", "Role-Based Access Control (RBAC)", false, false],
  ["SS", "Role-Based Access Control (RBAC)", false, false],
  ["MS", "Role-Based Access Control (RBAC)", false, false],

  // Attendance Management
  ["SA", "Attendance Management", true, true],
  ["PA", "Attendance Management", true, true],
  ["HR", "Attendance Management", true, true],
  ["BM", "Attendance Management", true, true],
  ["DM", "Attendance Management", true, true],
  ["MM", "Attendance Management", true, true],
  ["SM", "Attendance Management", true, true],
  ["EMP", "Attendance Management", true, true],
  ["SS", "Attendance Management", true, true],
  ["MS", "Attendance Management", true, true],
  ["CEO", "Attendance Management", true, false],
  ["IT", "Attendance Management", false, false],

  // Leave Management
  ["SA", "Leave Management", true, true],
  ["PA", "Leave Management", true, true],
  ["HR", "Leave Management", true, true],
  ["BM", "Leave Management", true, true],
  ["DM", "Leave Management", true, true],
  ["MM", "Leave Management", true, true],
  ["SM", "Leave Management", true, true],
  ["EMP", "Leave Management", true, true],
  ["SS", "Leave Management", true, true],
  ["MS", "Leave Management", true, true],
  ["CEO", "Leave Management", true, false],
  ["IT", "Leave Management", false, false],

  // Payroll Management
  ["SA", "Payroll Management", true, true],
  ["PA", "Payroll Management", true, true],
  ["HR", "Payroll Management", true, true],
  ["CEO", "Payroll Management", true, false],
  ["EMP", "Payroll Management", true, false],
  ["SS", "Payroll Management", true, false],
  ["MS", "Payroll Management", true, false],
  ["BM", "Payroll Management", false, false],
  ["DM", "Payroll Management", false, false],
  ["MM", "Payroll Management", false, false],
  ["SM", "Payroll Management", false, false],
  ["IT", "Payroll Management", false, false],
];

const ensureWorkforcePermissionsReady = async () => {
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

  for (const [rc, fn, cr, cw] of workforcePermissionDefaults) {
    await pool.query(
      `INSERT INTO role_workforce_permission (role_code, feature_name, can_read, can_write)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [rc, fn, cr, cw],
    );
  }
};

// ─── Auto-migrate & Seed: Role Workforce Permissions ──────────────────────────
(async () => {
  try {
    await ensureWorkforcePermissionsReady();
    console.log("[roles] Synchronized workforce permissions for all 12 roles.");
  } catch (e) {
    console.error("[roles] Migration/Seed skipped:", e.message);
  }
})();

const RBAC_FEATURE = "Role-Based Access Control (RBAC)";
const PROTECTED_SYSTEM_ROLES = ['SA', 'PA', 'CEO', 'HR', 'BM', 'DM', 'MM', 'SM', 'IT', 'EMP', 'SS', 'MS'];

const normalizeRoleCode = (value) =>
  String(value || "")
    .trim()
    .toUpperCase();

// ─── Security Middleware: DB-backed RBAC Write Check ─────────────────────────
const checkRbacWritePermission = async (req, res, next) => {
  try {
    await ensureWorkforcePermissionsReady();
    const roleCode = normalizeRoleCode(req.headers["x-user-role"]);
    if (!roleCode) {
      return res
        .status(403)
        .json({ error: "Forbidden: Missing user role header." });
    }

    const result = await pool.query(
      `SELECT can_write
         FROM role_workforce_permission
        WHERE UPPER(role_code) = $1 AND feature_name = $2
        LIMIT 1`,
      [roleCode, RBAC_FEATURE],
    );

    if (!result.rows.length || !result.rows[0].can_write) {
      return res
        .status(403)
        .json({ error: "Forbidden: You do not have RBAC write access." });
    }

    next();
  } catch (err) {
    return res
      .status(500)
      .json({ error: "Failed to verify RBAC permission: " + err.message });
  }
};

// GET all workforce permissions
router.get("/permissions", async (req, res) => {
  try {
    await ensureWorkforcePermissionsReady();
    const result = await pool.query(
      "SELECT * FROM role_workforce_permission ORDER BY role_code, feature_name",
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch workforce permissions" });
  }
});

// PUT update or create workforce permission for a role
router.put("/permissions", checkRbacWritePermission, async (req, res) => {
  try {
    await ensureWorkforcePermissionsReady();
    const { role_code, feature_name, can_read, can_write } = req.body;
    const normalizedRoleCode = normalizeRoleCode(role_code);
    if (!normalizedRoleCode || !feature_name) {
      return res
        .status(400)
        .json({ error: "role_code and feature_name are required" });
    }
    if (PROTECTED_SYSTEM_ROLES.includes(normalizedRoleCode)) {
      return res.status(403).json({ error: "Modifying permissions for core system roles is disabled. Please contact the DB engineers." });
    }
    const result = await pool.query(
      `INSERT INTO role_workforce_permission (role_code, feature_name, can_read, can_write)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (role_code, feature_name)
       DO UPDATE SET can_read = EXCLUDED.can_read, can_write = EXCLUDED.can_write
       RETURNING *`,
      [normalizedRoleCode, feature_name, !!can_read, !!can_write],
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res
      .status(500)
      .json({ error: "Failed to update permission: " + err.message });
  }
});
router.get("/", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM role ORDER BY role_id ASC");
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch roles" });
  }
});

router.post("/", checkRbacWritePermission, async (req, res) => {
  try {
    const { role_name, name, description, role_code } = req.body;
    const finalName = role_name || name;
    const finalCode = String(role_code || "").trim().toUpperCase();
    if (!finalName || !finalCode) {
      return res
        .status(400)
        .json({ error: "Role name and role code are required" });
    }
    const result = await pool.query(
      "INSERT INTO role (role_name, description, role_code) VALUES ($1, $2, $3) RETURNING *",
      [finalName, description || "", finalCode],
    );

    // Auto-seed default permissions for this newly created role code
    const features = [
      "Employee Management",
      "Role-Based Access Control (RBAC)",
      "Attendance Management",
      "Leave Management",
      "Payroll Management",
      "Visitor Management",
    ];
    for (const fn of features) {
      await pool.query(
        `INSERT INTO role_workforce_permission (role_code, feature_name, can_read, can_write)
         VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [finalCode, fn, true, false],
      );
    }

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create data" });
  }
});

router.put("/:id", checkRbacWritePermission, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid role ID is required" });
    }
    const { role_name, name, description, role_code } = req.body;
    const finalName = role_name || name;
    const finalCode = role_code;
    if (!finalName || !finalCode) {
      return res
        .status(400)
        .json({ error: "Role name and role code are required" });
    }
    const roleCheck = await pool.query("SELECT role_code FROM role WHERE role_id = $1", [parseInt(id, 10)]);
    if (roleCheck.rows.length > 0 && PROTECTED_SYSTEM_ROLES.includes(roleCheck.rows[0].role_code)) {
      return res.status(403).json({ error: "Modifying core system roles is disabled. Please contact the DB engineers." });
    }
    const result = await pool.query(
      "UPDATE role SET role_name = $1, description = $2, role_code = $3 WHERE role_id = $4 RETURNING *",
      [finalName, description || "", finalCode, parseInt(id, 10)],
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Role not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update data: " + err.message });
  }
});

router.delete("/:id", checkRbacWritePermission, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid role ID is required" });
    }
    const roleCheck = await pool.query("SELECT role_code FROM role WHERE role_id = $1", [parseInt(id, 10)]);
    if (roleCheck.rows.length > 0 && PROTECTED_SYSTEM_ROLES.includes(roleCheck.rows[0].role_code)) {
      return res.status(403).json({ error: "Deleting protected roles is disabled from here. Please contact the DB engineers." });
    }
    const result = await pool.query(
      "DELETE FROM role WHERE role_id = $1 RETURNING role_id",
      [parseInt(id, 10)],
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Role not found" });
    }
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    console.error(err);
    if (err.code === '23503') {
      return res.status(409).json({ error: "Cannot delete role because it is currently assigned to employees or permissions. Please contact the DB engineers." });
    }
    res.status(500).json({ error: "Failed to delete data: " + err.message });
  }
});

module.exports = router;
