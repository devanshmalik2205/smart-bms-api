const express = require("express");
const router = express.Router();
const pool = require("../db/connection");
const { syncEmployeeStatuses } = require("../services/workforceSync");

// ─── Security Middleware: Admin / HR / Manager Check ──────────────────────────
const checkAdminOrHR = (req, res, next) => {
  const roleCode = req.headers['x-user-role'];
  if (!roleCode || ['EMP', 'MS', 'SS'].includes(roleCode)) {
    return res.status(403).json({ error: 'Forbidden: You do not have permission to modify employee records.' });
  }
  next();
};

// GET all employees with full profile data (Filtered by Tenant Isolation)
router.get("/", async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  const orgId = req.headers['x-org-id'];
  try {
    await syncEmployeeStatuses(pool);
    let query = `
      SELECT 
        e.*,
        r.role_name,
        r.role_code,
        d.department_name,
        b.branch_name,
        b.branch_id,
        b.organisation_id as organization_id,
        o.organisation_name as organization_name,
        bldg.building_name,
        f.floor_name
      FROM employee e
      LEFT JOIN role r ON e.role_id = r.role_id
      LEFT JOIN department d ON e.department_id = d.department_id
      LEFT JOIN branch b ON d.branch_id = b.branch_id
      LEFT JOIN organisation o ON b.organisation_id = o.organisation_id
      LEFT JOIN floor f ON d.floor_id = f.floor_id
      LEFT JOIN building bldg ON f.building_id = bldg.building_id
    `;
    const params = [];
    if (roleCode !== 'PA' && orgId) {
      query += ` WHERE (b.organisation_id = $1 OR b.organisation_id IS NULL)`;
      params.push(orgId);
    }
    query += ` ORDER BY e.employee_id ASC`;

    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch employees" });
  }
});

// GET all departments
router.get("/departments", async (req, res) => {
  const orgId = req.headers['x-org-id'];
  const roleCode = req.headers['x-user-role'];
  try {
    let query = `
      SELECT d.department_id, d.department_name, d.branch_id 
      FROM department d
      LEFT JOIN branch b ON d.branch_id = b.branch_id
    `;
    const params = [];
    if (roleCode !== 'PA' && orgId) {
      query += ` WHERE (b.organisation_id = $1 OR b.organisation_id IS NULL)`;
      params.push(orgId);
    }
    query += ` ORDER BY d.department_name ASC`;
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch departments" });
  }
});

// GET single employee
router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid employee ID is required" });
    }
    const roleCode = req.headers['x-user-role'];
    const orgId = req.headers['x-org-id'];

    let query = `SELECT 
        e.*, 
        r.role_name, 
        r.role_code,
        d.department_name,
        b.branch_name,
        b.branch_id,
        b.organisation_id as organization_id,
        o.organisation_name as organization_name,
        bldg.building_name,
        f.floor_name
       FROM employee e 
       LEFT JOIN role r ON e.role_id = r.role_id 
       LEFT JOIN department d ON e.department_id = d.department_id
       LEFT JOIN branch b ON d.branch_id = b.branch_id
       LEFT JOIN organisation o ON b.organisation_id = o.organisation_id
       LEFT JOIN floor f ON d.floor_id = f.floor_id
       LEFT JOIN building bldg ON f.building_id = bldg.building_id
       WHERE e.employee_id = $1`;
    const params = [parseInt(id, 10)];
    if (roleCode !== 'PA' && orgId) {
      query += ` AND (b.organisation_id = $2 OR (e.department_id IS NULL AND NOT EXISTS (SELECT 1 FROM department d2 JOIN branch b2 ON d2.branch_id = b2.branch_id WHERE b2.organisation_id != $2)))`;
      params.push(orgId);
    } else if (roleCode !== 'PA' && !orgId) {
      return res.status(403).json({ error: "Tenant organization header (x-org-id) required for non-platform admin profile queries." });
    }

    const result = await pool.query(query, params);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Employee not found or access denied" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch employee" });
  }
});

// Helper for validating FKs
const validateFKs = async (department_id, role_id, manager_id, current_employee_id = null) => {
  if (department_id && !isNaN(parseInt(department_id, 10))) {
    const dCheck = await pool.query("SELECT department_id FROM department WHERE department_id = $1", [parseInt(department_id, 10)]);
    if (dCheck.rows.length === 0) throw new Error("Invalid department_id: department does not exist.");
  }
  if (role_id && !isNaN(parseInt(role_id, 10))) {
    const rCheck = await pool.query("SELECT role_id FROM role WHERE role_id = $1", [parseInt(role_id, 10)]);
    if (rCheck.rows.length === 0) throw new Error("Invalid role_id: role does not exist.");
  }
  if (manager_id && !isNaN(parseInt(manager_id, 10))) {
    if (current_employee_id && parseInt(manager_id, 10) === parseInt(current_employee_id, 10)) {
      throw new Error("Employee cannot be their own manager.");
    }
    const mCheck = await pool.query("SELECT employee_id FROM employee WHERE employee_id = $1", [parseInt(manager_id, 10)]);
    if (mCheck.rows.length === 0) throw new Error("Invalid manager_id: manager does not exist.");
  }
};

// POST create new employee
router.post("/", checkAdminOrHR, async (req, res) => {
  try {
    const {
      first_name,
      last_name,
      email,
      phone,
      designation,
      salary,
      joining_date,
      status,
      department_id,
      role_id,
      manager_id
    } = req.body;

    if (!first_name || typeof first_name !== 'string' || !first_name.trim()) {
      return res.status(400).json({ error: "Valid first name is required" });
    }
    if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ error: "Valid email address format is required" });
    }
    if (phone !== undefined && phone !== null && phone !== "") {
      const phoneStr = String(phone).trim();
      if (phoneStr.length > 50) {
        return res.status(400).json({ error: "Phone number is too long (maximum 50 characters)" });
      }
    }
    let finalSalary = 0;
    if (salary !== undefined && salary !== null && salary !== "") {
      finalSalary = Number(salary);
      if (isNaN(finalSalary) || !isFinite(finalSalary) || finalSalary < 0 || finalSalary > 1000000000) {
        return res.status(400).json({ error: "Salary must be a valid non-negative number within reasonable range" });
      }
    }
    const jDateStr = String(joining_date || new Date().toISOString().slice(0, 10)).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(jDateStr) || isNaN(new Date(jDateStr).getTime())) {
      return res.status(400).json({ error: "Invalid joining date format. Expected YYYY-MM-DD." });
    }
    const jYear = new Date(jDateStr).getFullYear();
    if (jYear < 1950 || jYear > new Date().getFullYear() + 2) {
      return res.status(400).json({ error: "Joining date is outside reasonable threshold (1950 to 2 years in future)." });
    }

    try {
      await validateFKs(department_id, role_id, manager_id);
    } catch (fkErr) {
      return res.status(400).json({ error: fkErr.message });
    }

    await pool.query(
      `SELECT setval(
         COALESCE(pg_get_serial_sequence('employee', 'employee_id'), 'employee_employee_id_seq'),
         GREATEST(COALESCE((SELECT MAX(employee_id) FROM employee), 0) + 1, 1),
         false
       );`
    ).catch(e => console.warn("Sequence sync note:", e.message));

    const result = await pool.query(
      `INSERT INTO employee 
        (first_name, last_name, email, phone, designation, salary, joining_date, status, department_id, role_id, manager_id, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING employee_id, first_name, last_name, email, phone, designation, salary, joining_date, status, department_id, role_id`,
      [
        first_name.trim(),
        (last_name || "").trim(),
        email.trim().toLowerCase(),
        phone ? String(phone).trim() : "",
        (designation || "").trim(),
        finalSalary,
        jDateStr,
        status || "active",
        parseInt(department_id) || null,
        parseInt(role_id) || null,
        parseInt(manager_id) || null,
        "$2b$10$placeholder"
      ]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    if (err.code === '23505') {
      return res.status(400).json({ error: "An employee with this email already exists." });
    }
    if (err.code === '23503') {
      return res.status(400).json({ error: "Foreign key constraint violation: referenced department, role, or manager does not exist." });
    }
    res.status(500).json({ error: "Failed to create employee: " + err.message });
  }
});

// PUT update existing employee
router.put("/:id", checkAdminOrHR, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid employee ID is required" });
    }
    const {
      first_name,
      last_name,
      email,
      phone,
      designation,
      salary,
      joining_date,
      status,
      department_id,
      role_id,
      manager_id
    } = req.body;

    if (!first_name || typeof first_name !== 'string' || !first_name.trim()) {
      return res.status(400).json({ error: "Valid first name is required" });
    }
    if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ error: "Valid email address format is required" });
    }
    if (phone !== undefined && phone !== null && phone !== "") {
      const phoneStr = String(phone).trim();
      if (phoneStr.length > 50) {
        return res.status(400).json({ error: "Phone number is too long (maximum 50 characters)" });
      }
    }
    let finalSalary = 0;
    if (salary !== undefined && salary !== null && salary !== "") {
      finalSalary = Number(salary);
      if (isNaN(finalSalary) || !isFinite(finalSalary) || finalSalary < 0 || finalSalary > 1000000000) {
        return res.status(400).json({ error: "Salary must be a valid non-negative number within reasonable range" });
      }
    }
    const jDateStr = String(joining_date || new Date().toISOString().slice(0, 10)).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(jDateStr) || isNaN(new Date(jDateStr).getTime())) {
      return res.status(400).json({ error: "Invalid joining date format. Expected YYYY-MM-DD." });
    }
    const jYear = new Date(jDateStr).getFullYear();
    if (jYear < 1950 || jYear > new Date().getFullYear() + 2) {
      return res.status(400).json({ error: "Joining date is outside reasonable threshold (1950 to 2 years in future)." });
    }

    try {
      await validateFKs(department_id, role_id, manager_id, id);
    } catch (fkErr) {
      return res.status(400).json({ error: fkErr.message });
    }

    const roleCode = req.headers['x-user-role'];
    const orgId = req.headers['x-org-id'];
    if (roleCode !== 'PA' && orgId) {
      const check = await pool.query(
        `SELECT e.employee_id 
         FROM employee e 
         LEFT JOIN department d ON e.department_id = d.department_id
         LEFT JOIN branch b ON d.branch_id = b.branch_id
         WHERE e.employee_id = $1 AND (b.organisation_id = $2 OR (e.department_id IS NULL AND NOT EXISTS (SELECT 1 FROM department d2 JOIN branch b2 ON d2.branch_id = b2.branch_id WHERE b2.organisation_id != $2)))`,
         [parseInt(id, 10), orgId]
      );
      if (check.rows.length === 0) {
        return res.status(403).json({ error: "Forbidden: You do not have permission to modify an employee outside your organization." });
      }
    }

    // Check if terminating, deactivating, or changing role of the last active HR/Admin/Super Admin account
    if (roleCode !== 'PA') {
      const targetEmp = await pool.query(
        `SELECT e.status, r.role_code, b.organisation_id 
         FROM employee e 
         JOIN role r ON e.role_id = r.role_id 
         LEFT JOIN department d ON e.department_id = d.department_id 
         LEFT JOIN branch b ON d.branch_id = b.branch_id 
         WHERE e.employee_id = $1`,
        [parseInt(id, 10)]
      );
      if (targetEmp.rows.length > 0) {
        const curr = targetEmp.rows[0];
        const isCurrentlyAdminOrHR = ['HR', 'SA', 'PA'].includes(String(curr.role_code || '').toUpperCase());
        const willBeDeactivated = status === 'terminated' || status === 'inactive';
        let willChangeRoleFromAdmin = false;
        if (role_id && !isNaN(parseInt(role_id, 10))) {
          const newRoleRes = await pool.query("SELECT role_code FROM role WHERE role_id = $1", [parseInt(role_id, 10)]);
          if (newRoleRes.rows.length > 0 && !['HR', 'SA', 'PA'].includes(String(newRoleRes.rows[0].role_code || '').toUpperCase())) {
            willChangeRoleFromAdmin = true;
          }
        }
        if (curr.status === 'active' && isCurrentlyAdminOrHR && (willBeDeactivated || willChangeRoleFromAdmin)) {
          const checkOrg = curr.organisation_id || orgId;
          const hrCheck = await pool.query(
            `SELECT e.employee_id
             FROM employee e
             JOIN role r ON e.role_id = r.role_id
             LEFT JOIN department d ON e.department_id = d.department_id
             LEFT JOIN branch b ON d.branch_id = b.branch_id
             WHERE e.status = 'active' AND r.role_code IN ('HR', 'SA', 'PA') AND (b.organisation_id = $1 OR b.organisation_id IS NULL) AND e.employee_id != $2`,
             [checkOrg, parseInt(id, 10)]
          );
          if (hrCheck.rows.length === 0) {
            return res.status(400).json({ error: "Cannot deactivate, terminate, or demote the last remaining HR/Admin account in your organization." });
          }
        }
      }
    }

    const result = await pool.query(
      `UPDATE employee SET
        first_name = $1,
        last_name = $2,
        email = $3,
        phone = $4,
        designation = $5,
        salary = $6,
        joining_date = $7,
        status = $8,
        department_id = $9,
        role_id = $10,
        manager_id = $11
       WHERE employee_id = $12
       RETURNING employee_id, first_name, last_name, email, phone, designation, salary, joining_date, status, department_id, role_id`,
      [
        first_name.trim(),
        (last_name || "").trim(),
        email.trim().toLowerCase(),
        phone ? String(phone).trim() : "",
        (designation || "").trim(),
        finalSalary,
        jDateStr,
        status || "active",
        parseInt(department_id) || null,
        parseInt(role_id) || null,
        parseInt(manager_id) || null,
        parseInt(id, 10)
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Employee not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    if (err.code === '23505') {
      return res.status(400).json({ error: "An employee with this email already exists." });
    }
    if (err.code === '23503') {
      return res.status(400).json({ error: "Foreign key constraint violation: referenced department, role, or manager does not exist." });
    }
    res.status(500).json({ error: "Failed to update employee: " + err.message });
  }
});

// DELETE employee
router.delete("/:id", checkAdminOrHR, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid employee ID is required" });
    }

    const roleCode = req.headers['x-user-role'];
    const orgId = req.headers['x-org-id'];
    if (roleCode !== 'PA' && orgId) {
      const check = await pool.query(
        `SELECT e.employee_id, e.status, r.role_code, b.organisation_id
         FROM employee e 
         LEFT JOIN role r ON e.role_id = r.role_id
         LEFT JOIN department d ON e.department_id = d.department_id
         LEFT JOIN branch b ON d.branch_id = b.branch_id
         WHERE e.employee_id = $1 AND (b.organisation_id = $2 OR (e.department_id IS NULL AND NOT EXISTS (SELECT 1 FROM department d2 JOIN branch b2 ON d2.branch_id = b2.branch_id WHERE b2.organisation_id != $2)))`,
         [parseInt(id, 10), orgId]
      );
      if (check.rows.length === 0) {
        return res.status(403).json({ error: "Forbidden: You do not have permission to delete an employee outside your organization." });
      }

      // Prevent deleting last active HR/SA/Admin
      const targetEmp = check.rows[0];
      if (targetEmp.status === 'active' && ['HR', 'SA', 'PA'].includes(String(targetEmp.role_code || '').toUpperCase())) {
        const hrCheck = await pool.query(
          `SELECT e.employee_id
           FROM employee e
           JOIN role r ON e.role_id = r.role_id
           LEFT JOIN department d ON e.department_id = d.department_id
           LEFT JOIN branch b ON d.branch_id = b.branch_id
           WHERE e.status = 'active' AND r.role_code IN ('HR', 'SA', 'PA') AND (b.organisation_id = $1 OR b.organisation_id IS NULL) AND e.employee_id != $2`,
           [orgId, parseInt(id, 10)]
        );
        if (hrCheck.rows.length === 0) {
          return res.status(400).json({ error: "Cannot delete the last remaining HR/Admin account in your organization." });
        }
      }
    }
    const result = await pool.query("DELETE FROM employee WHERE employee_id = $1 RETURNING employee_id", [parseInt(id, 10)]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Employee not found" });
    }
    res.json({ message: "Employee deleted successfully" });
  } catch (err) {
    console.error(err);
    if (err.code === '23503') {
      return res.status(400).json({ error: "Cannot delete employee: active attendance, leaves, or payroll records reference this employee." });
    }
    res.status(500).json({ error: "Failed to delete employee: " + err.message });
  }
});

module.exports = router;