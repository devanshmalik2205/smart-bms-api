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

// ─── GET all ──────────────────────────────────────────────────────────────────
router.get("/", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT lr.*,
        COALESCE(e.first_name || ' ' || e.last_name, 'Employee #' || lr.employee_id) AS employee_name
      FROM leave_request lr
      LEFT JOIN employee e ON lr.employee_id = e.employee_id
      ORDER BY lr.leave_id DESC
    `);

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
      [employeeId]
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
    const empId = parseInt(employee_id || 1, 10);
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

    // Fetch existing record so we don't accidentally overwrite unchanged fields
    const existing = await pool.query(
      "SELECT * FROM leave_request WHERE leave_id = $1",
      [id]
    );
    if (!existing.rows[0]) {
      return res.status(404).json({ error: "Leave request not found" });
    }
    const cur = existing.rows[0];
    const body = req.body;

    const leave_type             = body.leave_type             ?? cur.leave_type;
    const start_date             = body.start_date             ?? cur.start_date;
    const end_date               = body.end_date               ?? cur.end_date;
    const reason                 = body.reason                 ?? cur.reason;
    const status                 = body.status                 ?? cur.status;
    const rejection_reason       = "rejection_reason"       in body ? body.rejection_reason       : cur.rejection_reason;
    const approved_checkout_time = "approved_checkout_time" in body ? body.approved_checkout_time : cur.approved_checkout_time;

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
        id,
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

// ─── DELETE (frontend enforces: only the requester can call this) ─────────────
router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query("DELETE FROM leave_request WHERE leave_id = $1", [id]);
    res.json({ message: "Leave request deleted" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete leave request" });
  }
});

module.exports = router;
