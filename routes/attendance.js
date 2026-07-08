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

// ─── Helper: normalize status string for DB check constraint ──────────────────
const normalizeStatus = (val) => {
  if (!val) return "present";
  const st = String(val).trim().toLowerCase();
  if (st === "present" || st === "absent" || st === "late" || st === "holiday") {
    return st;
  }
  if (st === "halfday" || st === "half day" || st === "half_day" || st === "half") {
    return "half_day";
  }
  if (st === "onleave" || st === "on leave" || st === "on_leave" || st === "leave") {
    return "on_leave";
  }
  return st;
};

// ─── GET today's attendance for one employee (IST date) ──────────────────────
// Must be defined before GET /:id so 'today' isn't treated as an ID
router.get("/today/:employeeId", async (req, res) => {
  try {
    const { employeeId } = req.params;
    if (!employeeId || isNaN(parseInt(employeeId, 10))) {
      return res.status(400).json({ error: "Valid employee_id is required" });
    }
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
      [parseInt(employeeId, 10)]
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
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid attendance ID is required" });
    }
    const { is_half_day } = req.body;

    // Fetch existing check-in time and date
    const current = await pool.query(
      "SELECT check_in_time, attendance_date FROM attendance WHERE attendance_id = $1",
      [parseInt(id, 10)]
    );
    if (!current.rows[0]) {
      return res.status(404).json({ error: "Attendance record not found" });
    }

    // Get current IST time and date
    const nowResult = await pool.query(
      `SELECT TO_CHAR((NOW() AT TIME ZONE 'Asia/Kolkata')::time, 'HH24:MI') AS ist_time,
              (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS ist_date`
    );
    const attDateStr = new Date(current.rows[0].attendance_date).toISOString().slice(0, 10);
    const todayDateStr = new Date(nowResult.rows[0].ist_date).toISOString().slice(0, 10);
    
    if (attDateStr !== todayDateStr) {
      return res.status(400).json({ error: "Check-out must occur on the same calendar day as check-in. Please contact HR." });
    }

    const checkOutTime = nowResult.rows[0].ist_time;
    const checkInTime = String(current.rows[0].check_in_time).slice(0, 5);
    const totalHours = calcHoursBetween(checkInTime, checkOutTime);
    const status = (is_half_day === true || is_half_day === "true") ? "half_day" : "present";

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
      [checkOutTime, totalHours, status, parseInt(id, 10)]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to check out: " + err.message });
  }
});

// ─── Security Middleware: Attendance Write Check ──────────────────────────────
const checkAttendanceWrite = (req, res, next) => {
  const roleCode = req.headers['x-user-role'];
  if (!roleCode || ['EMP', 'MS', 'SS'].includes(roleCode)) {
    return res.status(403).json({ error: 'Forbidden: You do not have permission to modify attendance records.' });
  }
  next();
};

// ─── GET all (admin/manager view - Filtered by Tenant Isolation) ──────────────
router.get("/", async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  const orgId = req.headers['x-org-id'];
  try {
    let query = `
      SELECT a.*,
        COALESCE(e.first_name || ' ' || e.last_name, 'Employee #' || a.employee_id) AS employee_name,
        TO_CHAR(a.check_in_time,  'HH24:MI') AS check_in_time,
        TO_CHAR(a.check_out_time, 'HH24:MI') AS check_out_time,
        a.attendance_date::text AS attendance_date
      FROM attendance a
      LEFT JOIN employee e ON a.employee_id = e.employee_id
      LEFT JOIN department d ON e.department_id = d.department_id
      LEFT JOIN branch b ON d.branch_id = b.branch_id
    `;
    const params = [];
    if (roleCode !== 'PA' && orgId) {
      query += ` WHERE (b.organisation_id = $1 OR b.organisation_id IS NULL)`;
      params.push(orgId);
    }
    query += ` ORDER BY a.attendance_date DESC, a.attendance_id DESC`;

    const result = await pool.query(query, params);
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
router.post("/", checkAttendanceWrite, async (req, res) => {
  try {
    const {
      employee_id, attendance_date, date,
      attendance_status, status,
      check_in_time, check_out_time, total_hours,
    } = req.body;
    if (!employee_id || isNaN(parseInt(employee_id, 10))) {
      return res.status(400).json({ error: "Valid employee_id is required" });
    }
    const empId = parseInt(employee_id, 10);
    const attDate = attendance_date || date || new Date().toISOString().slice(0, 10);
    const attStatus = normalizeStatus(attendance_status || status || "present");

    let inTime = check_in_time;
    let outTime = check_out_time;
    let hrs = total_hours !== undefined && total_hours !== null && total_hours !== "" ? parseFloat(String(total_hours).replace(/[^0-9.]/g, "")) : NaN;

    if (!inTime || !outTime || isNaN(hrs)) {
      // Query employee's branch shift configuration
      const branchRes = await pool.query(
        `SELECT b.check_in_hour, b.check_in_minute, b.check_out_hour, b.check_out_minute
         FROM employee e
         LEFT JOIN department d ON e.department_id = d.department_id
         LEFT JOIN branch b ON d.branch_id = b.branch_id
         WHERE e.employee_id = $1`,
        [empId]
      );
      if (branchRes.rows.length > 0 && branchRes.rows[0].check_in_hour != null) {
        const br = branchRes.rows[0];
        const pad = (n) => String(n || 0).padStart(2, '0');
        if (!inTime) inTime = `${pad(br.check_in_hour)}:${pad(br.check_in_minute)}`;
        if (!outTime) outTime = `${pad(br.check_out_hour)}:${pad(br.check_out_minute)}`;
        if (isNaN(hrs)) {
          const startMin = (br.check_in_hour * 60) + (br.check_in_minute || 0);
          const endMin = (br.check_out_hour * 60) + (br.check_out_minute || 0);
          hrs = Math.max(0, parseFloat(((endMin - startMin) / 60).toFixed(2)));
        }
      } else {
        if (!inTime) inTime = "09:00";
        if (!outTime) outTime = "17:00";
        if (isNaN(hrs)) hrs = 8;
      }
    }

    const existing = await pool.query("SELECT attendance_id FROM attendance WHERE employee_id = $1 AND attendance_date = $2", [empId, attDate]);
    if (existing.rows.length > 0) {
      const attId = existing.rows[0].attendance_id;
      const result = await pool.query(
        `UPDATE attendance
         SET check_in_time      = $1::time,
             check_out_time     = $2::time,
             total_hours        = $3,
             attendance_status  = $4
         WHERE attendance_id = $5
         RETURNING *,
           TO_CHAR(check_in_time,  'HH24:MI') AS check_in_time,
           TO_CHAR(check_out_time, 'HH24:MI') AS check_out_time,
           attendance_date::text AS attendance_date`,
        [inTime, outTime, hrs, attStatus, attId]
      );
      return res.status(200).json(result.rows[0]);
    }

    const result = await pool.query(
      `INSERT INTO attendance
         (employee_id, attendance_date, check_in_time, check_out_time, total_hours, attendance_status)
       VALUES ($1, $2, $3::time, $4::time, $5, $6)
       RETURNING *,
         TO_CHAR(check_in_time,  'HH24:MI') AS check_in_time,
         TO_CHAR(check_out_time,  'HH24:MI') AS check_out_time,
         attendance_date::text AS attendance_date`,
      [empId, attDate, inTime, outTime, hrs, attStatus]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create attendance record: " + err.message });
  }
});

// ─── PUT update (admin/manager manual edit) ───────────────────────────────────
router.put("/:id", checkAttendanceWrite, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid attendance ID is required" });
    }
    const {
      attendance_date, date,
      attendance_status, status,
      check_in_time, check_out_time, total_hours,
    } = req.body;
    const attDate   = attendance_date || date || new Date().toISOString().slice(0, 10);
    const attStatus = normalizeStatus(attendance_status || status || "present");
    let hrs = total_hours !== undefined && total_hours !== null && total_hours !== "" ? parseFloat(String(total_hours).replace(/[^0-9.]/g, "")) : 8;
    if (isNaN(hrs)) hrs = 8;

    const result = await pool.query(
      `UPDATE attendance
       SET attendance_date    = $1,
           check_in_time      = $2::time,
           check_out_time     = $3::time,
           total_hours        = $4,
           attendance_status  = $5
       WHERE attendance_id = $6
       RETURNING *,
         TO_CHAR(check_in_time,  'HH24:MI') AS check_in_time,
         TO_CHAR(check_out_time,  'HH24:MI') AS check_out_time,
         attendance_date::text AS attendance_date`,
      [attDate, check_in_time || "09:00", check_out_time || "17:00", hrs, attStatus, parseInt(id, 10)]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Attendance record not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update attendance record: " + err.message });
  }
});

// ─── DELETE ───────────────────────────────────────────────────────────────────
router.delete("/:id", checkAttendanceWrite, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid attendance ID is required" });
    }
    const result = await pool.query("DELETE FROM attendance WHERE attendance_id = $1 RETURNING attendance_id", [parseInt(id, 10)]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Attendance record not found" });
    }
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete attendance record: " + err.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
//  BIOMETRIC FINGERPRINT SCANNER INTEGRATION
// ═══════════════════════════════════════════════════════════════════════════════
const biometricService = require("../services/biometricService");

// ─── GET biometric scanner hardware status ────────────────────────────────────
router.get("/biometric/status", async (req, res) => {
  try {
    const status = await biometricService.getScannerStatus();
    res.json(status);
  } catch (err) {
    console.error("Biometric status check failed:", err);
    res.status(500).json({
      connected: false,
      error: "Failed to query biometric scanner status: " + err.message,
      fallbackMode: "GPS_ONLY",
    });
  }
});

// ─── POST enroll fingerprint for an employee ──────────────────────────────────
router.post("/biometric/enroll", async (req, res) => {
  try {
    const { employee_id, finger_position } = req.body;
    if (!employee_id) {
      return res.status(400).json({ error: "employee_id is required" });
    }

    const result = await biometricService.enrollFingerprint(
      parseInt(employee_id, 10),
      finger_position || "RIGHT_INDEX"
    );

    if (!result.success) {
      return res.status(503).json(result);
    }
    res.status(201).json(result);
  } catch (err) {
    console.error("Biometric enrollment failed:", err);
    res.status(500).json({
      success: false,
      error: "ENROLLMENT_ERROR",
      message: "Internal error during fingerprint enrollment: " + err.message,
    });
  }
});

// ─── POST verify fingerprint for check-in ─────────────────────────────────────
router.post("/biometric/verify", async (req, res) => {
  try {
    const { employee_id } = req.body;
    if (!employee_id) {
      return res.status(400).json({ error: "employee_id is required" });
    }

    const result = await biometricService.verifyFingerprint(parseInt(employee_id, 10));

    if (result.error === "SCANNER_NOT_CONNECTED") {
      // Return 200 with fallback info (scanner offline is expected in GPS-only mode)
      return res.json(result);
    }
    if (!result.success) {
      return res.status(400).json(result);
    }
    res.json(result);
  } catch (err) {
    console.error("Biometric verification failed:", err);
    res.status(500).json({
      success: false,
      verified: false,
      error: "VERIFICATION_ERROR",
      message: "Internal error during fingerprint verification: " + err.message,
    });
  }
});

// ─── GET enrollment status for an employee ────────────────────────────────────
router.get("/biometric/enrollment/:employeeId", async (req, res) => {
  try {
    const { employeeId } = req.params;
    if (!employeeId || isNaN(parseInt(employeeId, 10))) {
      return res.status(400).json({ error: "Valid employee_id is required" });
    }

    const result = await biometricService.getEnrollmentStatus(parseInt(employeeId, 10));
    res.json(result);
  } catch (err) {
    console.error("Enrollment status check failed:", err);
    res.status(500).json({
      enrolled: false,
      error: "Failed to fetch enrollment status: " + err.message,
    });
  }
});

module.exports = router;
