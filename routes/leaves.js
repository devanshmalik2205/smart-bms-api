const express = require("express");
const router = express.Router();
const pool = require("../db/connection");
const { syncEmployeeStatuses } = require("../services/workforceSync");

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
    await syncEmployeeStatuses(pool);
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
    const limit = Math.min(parseInt(req.query.limit || 500, 10), 1000);
    const offset = Math.max(parseInt(req.query.offset || 0, 10), 0);
    query += ` ORDER BY lr.leave_id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);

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
         AND status IN ('pending', 'approved')
         AND start_date <= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
         AND end_date   >= (NOW() AT TIME ZONE 'Asia/Kolkata')::date
       ORDER BY (status = 'approved') DESC, leave_id DESC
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
    // FIX: Properly destructure all fields from req.body
    const { employee_id, leave_type, start_date, end_date, reason, status } = req.body;

    const safeReason = typeof reason === 'string' ? reason.trim().slice(0, 1000) : "";
    const empId = parseInt(employee_id, 10);
    const currentUserId = req.headers['x-user-id'];
    const roleCode = req.headers['x-user-role'];

    if (!employee_id || isNaN(empId)) {
      return res.status(400).json({ error: "Valid employee_id is required" });
    }

    // Only unprivileged EMP accounts are restricted to applying for themselves.
    // Managers/HR/admins are expected to submit leave on behalf of their team via the Employee dropdown.
    if (roleCode === 'EMP' && currentUserId && Number(currentUserId) !== empId) {
      return res.status(403).json({ error: "Forbidden: You may only apply for your own leave." });
    }

    const empCheck = await pool.query("SELECT status FROM employee WHERE employee_id = $1", [empId]);
    if (empCheck.rows.length === 0) {
      return res.status(404).json({ error: "Employee not found" });
    }
    const empStatus = String(empCheck.rows[0].status || "").toLowerCase();
    if (empStatus === 'terminated' || empStatus === 'inactive') {
      return res.status(403).json({ error: "Cannot submit a leave request for a terminated or inactive employee." });
    }

    const today = new Date().toISOString().slice(0, 10);
    const startDateStr = start_date || today;
    const endDateStr   = end_date   || today;

    if (isNaN(new Date(startDateStr).getTime()) || isNaN(new Date(endDateStr).getTime())) {
      return res.status(400).json({ error: "Invalid date format" });
    }
    if (new Date(startDateStr) > new Date(endDateStr)) {
      return res.status(400).json({ error: "End date cannot be earlier than start date" });
    }

    // Past-date guard: employees cannot apply for leave on dates before today (IST)
    const todayResult = await pool.query(
      `SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS ist_today`
    );
    const istToday = todayResult.rows[0].ist_today; // YYYY-MM-DD string from PG
    if (startDateStr < String(istToday).slice(0, 10)) {
      return res.status(400).json({ error: "Cannot apply for leave on a past date. Please select today or a future date." });
    }

    const isHalf = typeof leave_type === 'string' && leave_type.toLowerCase().replace(/[^a-z]/g, '') === 'halfday';
    if (isHalf && startDateStr !== endDateStr) {
      return res.status(400).json({ error: "Half Day leaves must have the same start and end date" });
    }

    // Bug #21: Date overlap detection against existing pending/approved leaves
    const overlapCheck = await pool.query(
      `SELECT leave_id, status FROM leave_request
       WHERE employee_id = $1
         AND status IN ('pending', 'approved')
         AND start_date <= $3
         AND end_date >= $2`,
      [empId, startDateStr, endDateStr]
    );
    if (overlapCheck.rows.length > 0) {
      return res.status(409).json({ error: "Date overlap: Employee already has a pending or approved leave overlapping this date range." });
    }

    const result = await pool.query(
      `INSERT INTO leave_request
         (employee_id, approver_id, leave_type, start_date, end_date, reason, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        empId,
        null,
        leave_type || "Annual Leave",
        startDateStr,
        endDateStr,
        safeReason,
        status || "pending",
      ]
    );
    const row = result.rows[0];
    await syncEmployeeStatuses(pool, row.employee_id);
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
// ─── Shared update/status handler ─────────────────────────────────────────────
const handleLeaveUpdate = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid leave ID is required" });
    }

    const existing = await pool.query(
      "SELECT * FROM leave_request WHERE leave_id = $1",
      [parseInt(id, 10)]
    );
    if (!existing.rows[0]) {
      return res.status(404).json({ error: "Leave request not found" });
    }
    const cur = existing.rows[0];
    const roleCode = req.headers['x-user-role'];
    const orgId = req.headers['x-org-id'];
    const currentUserId = req.headers['x-user-id'];

    // Tenant isolation verification
    if (roleCode !== 'PA' && orgId) {
      const tenantCheck = await pool.query(
        `SELECT e.employee_id FROM employee e
         LEFT JOIN department d ON e.department_id = d.department_id
         LEFT JOIN branch b ON d.branch_id = b.branch_id
         WHERE e.employee_id = $1 AND (b.organisation_id = $2 OR (e.department_id IS NULL AND NOT EXISTS (SELECT 1 FROM department d2 JOIN branch b2 ON d2.branch_id = b2.branch_id WHERE b2.organisation_id != $2)))`,
        [cur.employee_id, orgId]
      );
      if (tenantCheck.rows.length === 0) {
        return res.status(403).json({ error: "Forbidden: You do not have permission to modify leave requests outside your organization." });
      }
    }

    const isAdmin = !['EMP', 'MS', 'SS'].includes(roleCode);
    const isOwner = currentUserId && Number(currentUserId) === Number(cur.employee_id);

    if (!isAdmin) {
      if (!isOwner || cur.status !== 'pending') {
        return res.status(403).json({ error: "Forbidden: Employees can only modify their own pending leave requests." });
      }
    }

    // FIX: Properly destructure all fields from req.body for update
    const body = req.body;
    const leave_type             = body.leave_type             ?? cur.leave_type;
    const start_date             = (body.start_date === "" ? null : body.start_date) ?? cur.start_date;
    const end_date               = (body.end_date === "" ? null : body.end_date) ?? cur.end_date;
    const reason                 = typeof body.reason === 'string' ? body.reason.trim().slice(0, 1000) : cur.reason;
    const status                 = body.status                 ?? cur.status;
    let rejection_reason         = "rejection_reason"       in body ? body.rejection_reason       : cur.rejection_reason;
    const approved_checkout_time = "approved_checkout_time" in body ? body.approved_checkout_time : cur.approved_checkout_time;

    // Bug #23 & Bug #24: Role check & prevent self-approval/rejection when changing status
    if (status && status !== cur.status && status !== 'cancelled') {
      if (!isAdmin) {
        return res.status(403).json({ error: "Forbidden: You do not have permission to approve or reject leave requests." });
      }
      if (currentUserId && Number(currentUserId) === Number(cur.employee_id)) {
        return res.status(403).json({ error: "Forbidden: You cannot approve or reject your own leave request." });
      }
    }

    // Bug #29: Rejection note check and persistence
    if (status === 'rejected') {
      if (!rejection_reason || String(rejection_reason).trim() === "") {
        return res.status(400).json({ error: "Rejection reason is required when rejecting a leave request." });
      }
      rejection_reason = String(rejection_reason).trim().slice(0, 1000);
    }

    if (start_date && end_date) {
      if (isNaN(new Date(start_date).getTime()) || isNaN(new Date(end_date).getTime())) {
        return res.status(400).json({ error: "Invalid date format" });
      }
      if (new Date(start_date) > new Date(end_date)) {
        return res.status(400).json({ error: "End date cannot be earlier than start date" });
      }

      // Past-date guard on edit: only enforce when an employee (non-admin) is editing dates
      if (!isAdmin) {
        const todayResult = await pool.query(
          `SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS ist_today`
        );
        const istToday = String(todayResult.rows[0].ist_today).slice(0, 10);
        if (start_date < istToday) {
          return res.status(400).json({ error: "Cannot set a leave start date in the past." });
        }
      }

      const isHalf = typeof leave_type === 'string' && leave_type.toLowerCase().replace(/[^a-z]/g, '') === 'halfday';
      if (isHalf && start_date !== end_date) {
        return res.status(400).json({ error: "Half Day leaves must have the same start and end date" });
      }
    }

    // Date-overlap guard: prevents an edit (date change or approval) from creating a duplicate/
    // overlapping leave for this employee, excluding this record's own (unchanged) rows.
    if (start_date && end_date && (status === 'pending' || status === 'approved')) {
      const overlapCheck = await pool.query(
        `SELECT leave_id FROM leave_request
         WHERE employee_id = $1
           AND leave_id != $2
           AND status IN ('pending', 'approved')
           AND start_date <= $4
           AND end_date >= $3`,
        [cur.employee_id, parseInt(id, 10), start_date, end_date]
      );
      if (overlapCheck.rows.length > 0) {
        return res.status(409).json({ error: "Date overlap: This employee already has another pending or approved leave overlapping this date range." });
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
    await syncEmployeeStatuses(pool, row.employee_id);

    // Bug #26: Roll back attendance record if an approved leave is now cancelled/rejected
    if (cur.status === 'approved' && ['cancelled', 'rejected'].includes(row.status)) {
      await pool.query(
        `DELETE FROM attendance
         WHERE employee_id = $1
           AND attendance_date >= $2
           AND attendance_date <= $3
           AND attendance_status = 'on_leave'`,
        [row.employee_id, row.start_date, row.end_date]
      );
      await syncEmployeeStatuses(pool, row.employee_id);
    }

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
};

router.put("/:id", handleLeaveUpdate);
router.put("/:id/status", handleLeaveUpdate);

// ─── DELETE (Secure: only requester or admin can delete) ──────────────────────
router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid leave ID is required" });
    }
    const existing = await pool.query("SELECT employee_id, status, start_date, end_date FROM leave_request WHERE leave_id = $1", [parseInt(id, 10)]);
    if (!existing.rows[0]) {
      return res.status(404).json({ error: "Leave request not found" });
    }
    const cur = existing.rows[0];
    const roleCode = req.headers['x-user-role'];
    const orgId = req.headers['x-org-id'];
    const currentUserId = req.headers['x-user-id'];

    // Bug #30: Tenant check on deletion
    if (roleCode !== 'PA' && orgId) {
      const tenantCheck = await pool.query(
        `SELECT e.employee_id FROM employee e
         LEFT JOIN department d ON e.department_id = d.department_id
         LEFT JOIN branch b ON d.branch_id = b.branch_id
         WHERE e.employee_id = $1 AND (b.organisation_id = $2 OR (e.department_id IS NULL AND NOT EXISTS (SELECT 1 FROM department d2 JOIN branch b2 ON d2.branch_id = b2.branch_id WHERE b2.organisation_id != $2)))`,
        [cur.employee_id, orgId]
      );
      if (tenantCheck.rows.length === 0) {
        return res.status(403).json({ error: "Forbidden: You do not have permission to delete leave requests outside your organization." });
      }
    }

    const isAdmin = !['EMP', 'MS', 'SS'].includes(roleCode);
    const isOwner = currentUserId && Number(currentUserId) === Number(cur.employee_id);

    if (!isAdmin) {
      if (!isOwner || cur.status !== 'pending') {
        return res.status(403).json({ error: "Forbidden: Employees can only delete their own pending leave requests." });
      }
    }

    await pool.query("DELETE FROM leave_request WHERE leave_id = $1", [parseInt(id, 10)]);

    if (cur.status === 'approved') {
      await pool.query(
        `DELETE FROM attendance
         WHERE employee_id = $1
           AND attendance_date >= $2
           AND attendance_date <= $3
           AND attendance_status = 'on_leave'`,
        [cur.employee_id, cur.start_date, cur.end_date]
      );
    }
    await syncEmployeeStatuses(pool, cur.employee_id);

    res.json({ message: "Leave request deleted" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete leave request" });
  }
});

module.exports = router;