const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

// ─── Auto-migrate: add new columns & leave_type table ─────────────────────────
(async () => {
  try {
    await pool.query(`
      ALTER TABLE leave_request
        ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
        ADD COLUMN IF NOT EXISTS approved_checkout_time TIME;

      CREATE TABLE IF NOT EXISTS leave_type (
        leave_type_name VARCHAR(100) PRIMARY KEY
      );
    `);

    const check = await pool.query("SELECT COUNT(*) FROM leave_type");
    if (parseInt(check.rows[0].count, 10) === 0) {
      const defaultTypes = [
        'Annual Leave', 'Sick Leave', 'Casual Leave',
        'Half Day', 'Maternity Leave', 'Paternity Leave',
        'Work From Home', 'Unpaid Leave'
      ];
      for (const t of defaultTypes) {
        await pool.query("INSERT INTO leave_type (leave_type_name) VALUES ($1) ON CONFLICT DO NOTHING", [t]);
      }
      console.log("[leaves] Seeded default leave types.");
    } else {
      console.log("[leaves] Schema ready: leave_request columns + leave_type table");
    }
  } catch (e) {
    console.error("[leaves] Migration skipped:", e.message);
  }
})();

// ─── GET leave types ──────────────────────────────────────────────────────────
router.get("/types", async (req, res) => {
  try {
    const result = await pool.query("SELECT leave_type_name FROM leave_type ORDER BY leave_type_name ASC");
    res.json(result.rows.map(r => r.leave_type_name));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch leave types" });
  }
});

// ─── GET all (Filtered by Tenant Isolation & Employee Ownership) ──────────────
router.get("/", async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  const orgId = req.headers['x-org-id'];
  const currentUserId = req.headers['x-user-id'];
  try {
    let query = `
      SELECT lr.*,
        COALESCE(e.first_name || ' ' || e.last_name, 'Employee #' || lr.employee_id) AS employee_name
      FROM leave_request lr
      LEFT JOIN employee e ON lr.employee_id = e.employee_id
      LEFT JOIN department d ON e.department_id = d.department_id
      LEFT JOIN branch b ON d.branch_id = b.branch_id
    `;
    const params = [];
    const whereClauses = [];
    if (roleCode === 'EMP' && currentUserId) {
      params.push(currentUserId);
      whereClauses.push(`lr.employee_id = $${params.length}`);
    } else if (roleCode !== 'PA' && orgId) {
      params.push(orgId);
      whereClauses.push(`(b.organisation_id = $${params.length} OR b.organisation_id IS NULL)`);
    }
    if (whereClauses.length > 0) {
      query += ` WHERE ` + whereClauses.join(' AND ');
    }
    query += ` ORDER BY lr.leave_id DESC`;

    const result = await pool.query(query, params);
    const formatted = result.rows.map((row) => ({
      ...row,
      start_date: row.start_date ? new Date(row.start_date).toISOString().slice(0, 10) : "",
      end_date:   row.end_date   ? new Date(row.end_date).toISOString().slice(0, 10)   : "",
      approved_checkout_time: row.approved_checkout_time
        ? String(row.approved_checkout_time).slice(0, 5)   // "HH:MM"
        : null,
    }));

    res.json(formatted);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch leave requests" });
  }
});

// ─── GET approved half-day for an employee today ──────────────────────────────
// Used by AttendanceManagement to determine early checkout eligibility
router.get("/halfday-today/:employeeId", async (req, res) => {
  try {
    const { employeeId } = req.params;
    if (!employeeId || isNaN(parseInt(employeeId, 10))) {
      return res.status(400).json({ error: "Valid employeeId is required" });
    }
    const result = await pool.query(
      `SELECT *,
         CASE WHEN approved_checkout_time IS NOT NULL 
              THEN TO_CHAR(approved_checkout_time, 'HH24:MI') 
              ELSE NULL 
         END AS approved_checkout_time
       FROM leave_request
       WHERE employee_id = $1
         AND leave_type = 'Half Day'
         AND status = 'approved'
         AND start_date <= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
         AND end_date   >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
       LIMIT 1`,
      [parseInt(employeeId, 10)]
    );
    res.json(result.rows[0] || null);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to check half day status" });
  }
});

// ─── POST create ──────────────────────────────────────────────────────────────
router.post("/", async (req, res) => {
  try {
    const { employee_id, leave_type, start_date, end_date, reason, status } = req.body;
    if (!employee_id || isNaN(parseInt(employee_id, 10))) {
      return res.status(400).json({ error: "Valid employee_id is required" });
    }
    if (start_date && end_date) {
      if (isNaN(new Date(start_date)) || isNaN(new Date(end_date))) {
        return res.status(400).json({ error: "Invalid date format" });
      }
      if (new Date(start_date) > new Date(end_date)) {
        return res.status(400).json({ error: "End date cannot be earlier than start date" });
      }
      if (leave_type === "Half Day" && start_date !== end_date) {
        return res.status(400).json({ error: "Half Day leaves must have the same start and end date" });
      }
    }
    const empId = parseInt(employee_id, 10);
    const roleCode = req.headers['x-user-role'];
    const currentUserId = req.headers['x-user-id'];
    if (currentUserId && Number(currentUserId) !== empId) {
      return res.status(403).json({ error: "Forbidden: Submitting leave requests on behalf of other employees is not permitted. You may only apply for your own leave." });
    }

    const today = new Date().toISOString().slice(0, 10);
    const result = await pool.query(
      `INSERT INTO leave_request
         (employee_id, approver_id, leave_type, start_date, end_date, reason, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        empId, null,
        leave_type || "Annual Leave",
        start_date || today,
        end_date   || today,
        reason     || "",
        status     || "pending",
      ]
    );
    const row = result.rows[0];
    res.status(201).json({
      ...row,
      start_date: row.start_date ? new Date(row.start_date).toISOString().slice(0, 10) : "",
      end_date:   row.end_date   ? new Date(row.end_date).toISOString().slice(0, 10)   : "",
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create leave request: " + err.message });
  }
});

// ─── PUT update (smart merge — only updates provided fields) ──────────────────
router.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid leave ID is required" });
    }

    // Fetch existing record so we don't accidentally overwrite unchanged fields
    const existing = await pool.query(
      "SELECT * FROM leave_request WHERE leave_id = $1",
      [parseInt(id, 10)]
    );
    if (!existing.rows[0]) {
      return res.status(404).json({ error: "Leave request not found" });
    }
    const cur = existing.rows[0];
    const roleCode = req.headers['x-user-role'];
    const currentUserId = req.headers['x-user-id'];

    const isAdmin = !['EMP', 'MS', 'SS'].includes(roleCode);
    const isOwner = currentUserId && Number(currentUserId) === Number(cur.employee_id);

    if (!isAdmin) {
      if (!isOwner || cur.status !== 'pending') {
        return res.status(403).json({ error: "Forbidden: Employees can only modify their own pending leave requests." });
      }
    }

    const body = req.body;
    const leave_type             = body.leave_type             ?? cur.leave_type;
    const start_date             = (body.start_date === "" ? null : body.start_date) ?? cur.start_date;
    const end_date               = (body.end_date === "" ? null : body.end_date) ?? cur.end_date;
    const reason                 = body.reason                 ?? cur.reason;
    const status                 = body.status                 ?? cur.status;
    const rejection_reason       = "rejection_reason"       in body ? body.rejection_reason       : cur.rejection_reason;
    const approved_checkout_time = "approved_checkout_time" in body ? body.approved_checkout_time : cur.approved_checkout_time;

    if (start_date && end_date) {
      if (isNaN(new Date(start_date)) || isNaN(new Date(end_date))) {
        return res.status(400).json({ error: "Invalid date format" });
      }
      if (new Date(start_date) > new Date(end_date)) {
        return res.status(400).json({ error: "End date cannot be earlier than start date" });
      }
      if (leave_type === "Half Day" && start_date !== end_date) {
        return res.status(400).json({ error: "Half Day leaves must have the same start and end date" });
      }
    }

    const result = await pool.query(
      `UPDATE leave_request
       SET leave_type             = $1,
           start_date             = $2,
           end_date               = $3,
           reason                 = $4,
           status                 = $5,
           rejection_reason       = $6,
           approved_checkout_time = $7
       WHERE leave_id = $8
       RETURNING *`,
      [
        leave_type,
        start_date,
        end_date,
        reason,
        status,
        rejection_reason || null,
        approved_checkout_time || null,
        parseInt(id, 10),
      ]
    );

    const row = result.rows[0];
    res.json({
      ...row,
      start_date: row.start_date ? new Date(row.start_date).toISOString().slice(0, 10) : "",
      end_date:   row.end_date   ? new Date(row.end_date).toISOString().slice(0, 10)   : "",
      approved_checkout_time: row.approved_checkout_time
        ? String(row.approved_checkout_time).slice(0, 5)
        : null,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update leave request: " + err.message });
  }
});

// ─── DELETE (Secure: only requester or admin can delete) ──────────────────────
router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid leave ID is required" });
    }
    const existing = await pool.query("SELECT employee_id, status FROM leave_request WHERE leave_id = $1", [parseInt(id, 10)]);
    if (!existing.rows[0]) {
      return res.status(404).json({ error: "Leave request not found" });
    }
    
    const roleCode = req.headers['x-user-role'];
    const currentUserId = req.headers['x-user-id'];

    const isAdmin = !['EMP', 'MS', 'SS'].includes(roleCode);
    const isOwner = currentUserId && Number(currentUserId) === Number(existing.rows[0].employee_id);

    if (!isAdmin) {
      if (!isOwner || existing.rows[0].status !== 'pending') {
        return res.status(403).json({ error: "Forbidden: Employees can only delete their own pending leave requests." });
      }
    }

    await pool.query("DELETE FROM leave_request WHERE leave_id = $1", [parseInt(id, 10)]);
    res.json({ message: "Leave request deleted" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete leave request" });
  }
});

module.exports = router;
