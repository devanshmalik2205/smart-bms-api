const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

// ─── Helper: calculate hours between two "HH:MM" or "HH:MM:SS" strings ───────
const calcHoursBetween = (checkIn, checkOut) => {
  if (!checkIn || !checkOut) return 0;
  const parseMin = (t) => {
    const parts = String(t).split(":").map(Number);
    return parts[0] * 60 + (parts[1] || 0);
  };
  const diff = parseMin(checkOut) - parseMin(checkIn);
  return Math.max(0, parseFloat((diff / 60).toFixed(2)));
};

// ─── Helper: normalize attendance status for DB check constraint ─────────────
const normalizeStatus = (s) => {
  if (!s) return "present";
  const lower = String(s).trim().toLowerCase();
  if (lower === "half day" || lower === "half_day") return "half_day";
  if (lower === "on leave" || lower === "on_leave") return "on_leave";
  if (lower === "absent") return "absent";
  return "present";
};

// ─── GET today's attendance for one employee (IST date) ──────────────────────
// Must be defined before GET /:id so 'today' isn't treated as an ID
router.get("/today/:employeeId", async (req, res) => {
  try {
    const { employeeId } = req.params;
    const result = await pool.query(
      `SELECT a.*,
         COALESCE(e.first_name || ' ' || e.last_name, 'Employee #' || a.employee_id) AS employee_name,
         TO_CHAR(a.check_in_time,  'HH24:MI') AS check_in_time,
         TO_CHAR(a.check_out_time, 'HH24:MI') AS check_out_time,
         a.attendance_date::text AS attendance_date
       FROM attendance a
       LEFT JOIN employee e ON a.employee_id = e.employee_id
       WHERE a.employee_id = $1
         AND a.attendance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`,
      [employeeId]
    );
    res.json(result.rows[0] || null);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch today's attendance" });
  }
});

// ─── POST check-in ────────────────────────────────────────────────────────────
router.post("/checkin", async (req, res) => {
  try {
    const { employee_id } = req.body;
    if (!employee_id) return res.status(400).json({ error: "employee_id required" });

    // Prevent double check-in
    const existing = await pool.query(
      `SELECT attendance_id FROM attendance
       WHERE employee_id = $1
         AND attendance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`,
      [employee_id]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({
        error: "Already checked in today",
        attendance_id: existing.rows[0].attendance_id,
      });
    }

    const result = await pool.query(
      `INSERT INTO attendance (employee_id, attendance_date, check_in_time, attendance_status)
       VALUES (
         $1,
         (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
         (NOW() AT TIME ZONE 'Asia/Kolkata')::time,
         'present'
       )
       RETURNING *,
         TO_CHAR(check_in_time,  'HH24:MI') AS check_in_time,
         TO_CHAR(check_out_time, 'HH24:MI') AS check_out_time,
         attendance_date::text AS attendance_date`,
      [employee_id]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to check in: " + err.message });
  }
});

// ─── PUT check-out ────────────────────────────────────────────────────────────
router.put("/checkout/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { is_half_day } = req.body;

    // Fetch existing check-in time
    const current = await pool.query(
      "SELECT check_in_time FROM attendance WHERE attendance_id = $1",
      [id]
    );
    if (!current.rows[0]) {
      return res.status(404).json({ error: "Attendance record not found" });
    }

    // Get current IST time as "HH:MM"
    const nowResult = await pool.query(
      `SELECT TO_CHAR((NOW() AT TIME ZONE 'Asia/Kolkata')::time, 'HH24:MI') AS ist_time`
    );
    const checkOutTime = nowResult.rows[0].ist_time;
    const checkInTime = String(current.rows[0].check_in_time).slice(0, 5);
    const totalHours = calcHoursBetween(checkInTime, checkOutTime);
    const status = is_half_day ? "half_day" : "present";

    const result = await pool.query(
      `UPDATE attendance
       SET check_out_time    = $1::time,
           total_hours       = $2,
           attendance_status = $3
       WHERE attendance_id = $4
       RETURNING *,
         TO_CHAR(check_in_time,  'HH24:MI') AS check_in_time,
         TO_CHAR(check_out_time, 'HH24:MI') AS check_out_time,
         attendance_date::text AS attendance_date`,
      [checkOutTime, totalHours, status, id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to check out: " + err.message });
  }
});

// ─── GET all (admin/manager view) ─────────────────────────────────────────────
router.get("/", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT a.*,
        COALESCE(e.first_name || ' ' || e.last_name, 'Employee #' || a.employee_id) AS employee_name,
        TO_CHAR(a.check_in_time,  'HH24:MI') AS check_in_time,
        TO_CHAR(a.check_out_time, 'HH24:MI') AS check_out_time,
        a.attendance_date::text AS attendance_date
      FROM attendance a
      LEFT JOIN employee e ON a.employee_id = e.employee_id
      ORDER BY a.attendance_date DESC, a.attendance_id DESC
    `);

    const formatted = result.rows.map((row) => ({
      ...row,
      date: row.attendance_date,
      total_hours: row.total_hours ? `${Number(row.total_hours)} hrs` : "—",
    }));
    res.json(formatted);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch attendance records" });
  }
});

// ─── POST create (admin/manager manual entry) ─────────────────────────────────
router.post("/", async (req, res) => {
  try {
    const {
      employee_id, attendance_date, date,
      attendance_status, status,
      check_in_time, check_out_time, total_hours,
    } = req.body;
    const empId   = parseInt(employee_id || 1, 10);
    const attDate = attendance_date || date || new Date().toISOString().slice(0, 10);
    const attStatus = normalizeStatus(attendance_status || status);
    let hrs = parseFloat(String(total_hours || "8").replace(/[^0-9.]/g, ""));
    if (isNaN(hrs)) hrs = 8;

    const result = await pool.query(
      `INSERT INTO attendance
         (employee_id, attendance_date, check_in_time, check_out_time, total_hours, attendance_status)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [empId, attDate, check_in_time || "09:00", check_out_time || "17:00", hrs, attStatus]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create attendance record: " + err.message });
  }
});

// ─── PUT update (admin/manager manual edit) ───────────────────────────────────
router.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const {
      attendance_date, date,
      attendance_status, status,
      check_in_time, check_out_time, total_hours,
    } = req.body;
    const attDate   = attendance_date || date || new Date().toISOString().slice(0, 10);
    const attStatus = normalizeStatus(attendance_status || status);
    let hrs = parseFloat(String(total_hours || "8").replace(/[^0-9.]/g, ""));
    if (isNaN(hrs)) hrs = 8;

    const result = await pool.query(
      `UPDATE attendance
       SET attendance_date    = $1,
           check_in_time      = $2,
           check_out_time     = $3,
           total_hours        = $4,
           attendance_status  = $5
       WHERE attendance_id = $6
       RETURNING *`,
      [attDate, check_in_time || "09:00", check_out_time || "17:00", hrs, attStatus, id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update attendance record: " + err.message });
  }
});

// ─── DELETE ───────────────────────────────────────────────────────────────────
router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query("DELETE FROM attendance WHERE attendance_id = $1", [id]);
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete attendance record" });
  }
});

module.exports = router;
