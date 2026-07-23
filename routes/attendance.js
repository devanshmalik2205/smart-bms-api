const express = require("express");
const router = express.Router();
const pool = require("../db/connection");
const { syncEmployeeStatuses } = require("../services/workforceSync");

// ─── Helper: calculate hours between two "HH:MM" or "HH:MM:SS" strings ───────
const calcHoursBetween = (checkIn, checkOut) => {
  if (!checkIn || !checkOut) return 0;
  const parseMin = (t) => {
    const parts = String(t).split(":").map(Number);
    if (isNaN(parts[0])) return 0;
    return parts[0] * 60 + (isNaN(parts[1]) ? 0 : parts[1]);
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
    await syncEmployeeStatuses(pool, parseInt(employeeId, 10));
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
    const { employee_id, notes } = req.body;
    if (!employee_id || isNaN(parseInt(employee_id, 10))) {
      return res.status(400).json({ error: "Valid employee_id required" });
    }
    const empId = parseInt(employee_id, 10);

    // Verify employee exists and is not terminated or inactive
    const empCheck = await pool.query("SELECT status, department_id FROM employee WHERE employee_id = $1", [empId]);
    if (empCheck.rows.length === 0) {
      return res.status(404).json({ error: "Employee not found" });
    }
    const empStatus = String(empCheck.rows[0].status || "").toLowerCase();
    if (empStatus === 'terminated' || empStatus === 'inactive') {
      return res.status(403).json({ error: "Terminated or inactive employees cannot check in." });
    }

    // Prevent double check-in with row lock / transaction check
    const existing = await pool.query(
      `SELECT attendance_id FROM attendance
       WHERE employee_id = $1
         AND attendance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
       FOR UPDATE`,
      [empId]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({
        error: "Already checked in today",
        attendance_id: existing.rows[0].attendance_id,
      });
    }

    const safeNotes = typeof notes === 'string' ? notes.trim().slice(0, 500) : null;

    const result = await pool.query(
      `INSERT INTO attendance (employee_id, attendance_date, check_in_time, attendance_status, notes)
       VALUES (
         $1,
         (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
         (NOW() AT TIME ZONE 'Asia/Kolkata')::time,
         'present',
         $2
       )
       ON CONFLICT DO NOTHING
       RETURNING *,
         TO_CHAR(check_in_time,  'HH24:MI') AS check_in_time,
         TO_CHAR(check_out_time, 'HH24:MI') AS check_out_time,
         attendance_date::text AS attendance_date`,
      [empId, safeNotes]
    );
    if (result.rows.length === 0) {
      const reCheck = await pool.query(
        `SELECT attendance_id, attendance_date::text AS attendance_date,
           TO_CHAR(check_in_time, 'HH24:MI') AS check_in_time,
           TO_CHAR(check_out_time, 'HH24:MI') AS check_out_time,
           total_hours, attendance_status, notes
         FROM attendance WHERE employee_id = $1 AND attendance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`,
        [empId]
      );
      if (reCheck.rows.length > 0) return res.status(200).json(reCheck.rows[0]);
      return res.status(409).json({ error: "Already checked in today" });
    }
    await syncEmployeeStatuses(pool, empId);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    if (err.code === '23505') {
      return res.status(409).json({ error: "Already checked in today" });
    }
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
    const { is_half_day, notes } = req.body;

    // Fetch existing check-in time and date
    const current = await pool.query(
      "SELECT check_in_time, attendance_date, employee_id FROM attendance WHERE attendance_id = $1",
      [parseInt(id, 10)]
    );
    if (!current.rows[0]) {
      return res.status(404).json({ error: "Attendance record not found" });
    }
    if (!current.rows[0].check_in_time) {
      return res.status(400).json({ error: "Cannot check out without an existing check-in time." });
    }

    const empCheck = await pool.query("SELECT status FROM employee WHERE employee_id = $1", [current.rows[0].employee_id]);
    if (empCheck.rows.length > 0) {
      const st = String(empCheck.rows[0].status || "").toLowerCase();
      if (st === 'terminated' || st === 'inactive') {
        return res.status(403).json({ error: "Cannot modify attendance for terminated or inactive employee." });
      }
    }

    // Get current IST time and date
    const nowResult = await pool.query(
      `SELECT TO_CHAR((NOW() AT TIME ZONE 'Asia/Kolkata')::time, 'HH24:MI') AS ist_time,
              TO_CHAR((NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS ist_date_str,
              (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS ist_date`
    );
    const attDateStr = new Date(current.rows[0].attendance_date).toISOString().slice(0, 10);
    const todayDateStr = nowResult.rows[0].ist_date_str;
    
    if (attDateStr !== todayDateStr && !is_half_day) {
      return res.status(400).json({ error: "Check-out must occur on the same calendar day as check-in. Please contact HR." });
    }

    const checkOutTime = nowResult.rows[0].ist_time;
    let checkInTime = String(current.rows[0].check_in_time).slice(0, 5);
    if (!/^\d{2}:\d{2}$/.test(checkInTime)) checkInTime = "09:00";
    if (checkOutTime < checkInTime && !is_half_day) {
      return res.status(400).json({ error: "Check-out time cannot be earlier than check-in time." });
    }

    let totalHours = calcHoursBetween(checkInTime, checkOutTime);
    totalHours = Math.min(Math.max(0, totalHours), 24);
    const status = (is_half_day === true || is_half_day === "true") ? "half_day" : "present";
    const safeNotes = typeof notes === 'string' ? notes.trim().slice(0, 500) : null;

    const result = await pool.query(
      `UPDATE attendance
       SET check_out_time    = $1::time,
           total_hours       = $2,
           attendance_status = $3,
           notes             = COALESCE($5, notes)
       WHERE attendance_id = $4
       RETURNING *,
         TO_CHAR(check_in_time,  'HH24:MI') AS check_in_time,
         TO_CHAR(check_out_time, 'HH24:MI') AS check_out_time,
         attendance_date::text AS attendance_date`,
      [checkOutTime, totalHours, status, parseInt(id, 10), safeNotes]
    );
    await syncEmployeeStatuses(pool, current.rows[0].employee_id);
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

router.get("/", async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  const orgId = req.headers['x-org-id'];
  try {
    const { start_date, end_date, attendance_status, status, department_id, employee_id } = req.query;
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
    const whereClauses = [];
    if (roleCode !== 'PA' && orgId) {
      params.push(orgId);
      whereClauses.push(`(b.organisation_id = $${params.length} OR (e.department_id IS NULL AND NOT EXISTS (SELECT 1 FROM department d2 JOIN branch b2 ON d2.branch_id = b2.branch_id WHERE b2.organisation_id != $${params.length})))`);
    } else if (roleCode !== 'PA' && !orgId) {
      return res.status(403).json({ error: "Tenant organization header (x-org-id) required." });
    }

    if (start_date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(start_date).trim()) || isNaN(new Date(start_date).getTime())) {
        return res.status(400).json({ error: "Invalid start_date query filter format. Expected YYYY-MM-DD." });
      }
      params.push(String(start_date).trim());
      whereClauses.push(`a.attendance_date >= $${params.length}`);
    }
    if (end_date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(end_date).trim()) || isNaN(new Date(end_date).getTime())) {
        return res.status(400).json({ error: "Invalid end_date query filter format. Expected YYYY-MM-DD." });
      }
      params.push(String(end_date).trim());
      whereClauses.push(`a.attendance_date <= $${params.length}`);
    }
    const queryStatus = attendance_status || status;
    if (queryStatus) {
      const validStatuses = ['present', 'half_day', 'on_leave', 'absent', 'late', 'holiday'];
      const stNorm = normalizeStatus(queryStatus);
      if (!validStatuses.includes(stNorm)) {
        return res.status(400).json({ error: "Invalid attendance_status query filter value." });
      }
      params.push(stNorm);
      whereClauses.push(`a.attendance_status = $${params.length}`);
    }
    if (department_id && !isNaN(parseInt(department_id, 10))) {
      params.push(parseInt(department_id, 10));
      whereClauses.push(`e.department_id = $${params.length}`);
    }
    if (employee_id && !isNaN(parseInt(employee_id, 10))) {
      params.push(parseInt(employee_id, 10));
      whereClauses.push(`a.employee_id = $${params.length}`);
    }
    if (whereClauses.length > 0) {
      query += ` WHERE ` + whereClauses.join(' AND ');
    }
    query += ` ORDER BY a.attendance_date DESC, a.attendance_id DESC LIMIT 1000`;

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
    if (isNaN(new Date(attDate).getTime())) {
      return res.status(400).json({ error: "Invalid attendance_date format" });
    }
    const attStatus = normalizeStatus(attendance_status || status || "present");

    const empCheck = await pool.query("SELECT status FROM employee WHERE employee_id = $1", [empId]);
    if (empCheck.rows.length === 0) return res.status(404).json({ error: "Employee not found" });
    if (empCheck.rows[0].status === 'terminated') return res.status(403).json({ error: "Cannot create attendance for terminated employee" });

    let inTime = check_in_time;
    let outTime = check_out_time;
    let hrs = total_hours !== undefined && total_hours !== null && total_hours !== "" ? parseFloat(String(total_hours).replace(/[^0-9.]/g, "")) : NaN;

    if (!inTime || !outTime || isNaN(hrs)) {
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
    hrs = Math.min(Math.max(0, hrs), 24);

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
      await syncEmployeeStatuses(pool, empId);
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
    await syncEmployeeStatuses(pool, empId);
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

    const roleCode = req.headers['x-user-role'];
    const orgId = req.headers['x-org-id'];
    if (roleCode !== 'PA' && orgId) {
      const check = await pool.query(
        `SELECT a.attendance_id 
         FROM attendance a
         LEFT JOIN employee e ON a.employee_id = e.employee_id
         LEFT JOIN department d ON e.department_id = d.department_id
         LEFT JOIN branch b ON d.branch_id = b.branch_id
         WHERE a.attendance_id = $1 AND (b.organisation_id = $2 OR b.organisation_id IS NULL)`,
         [parseInt(id, 10), orgId]
      );
      if (check.rows.length === 0) {
        return res.status(403).json({ error: "Forbidden: You do not have permission to modify attendance outside your organization." });
      }
    }

    const attDate   = attendance_date || date || new Date().toISOString().slice(0, 10);
    if (isNaN(new Date(attDate).getTime())) {
      return res.status(400).json({ error: "Invalid attendance_date format" });
    }
    const attStatus = normalizeStatus(attendance_status || status || "present");
    let hrs = total_hours !== undefined && total_hours !== null && total_hours !== "" ? parseFloat(String(total_hours).replace(/[^0-9.]/g, "")) : 8;
    if (isNaN(hrs)) hrs = 8;
    hrs = Math.min(Math.max(0, hrs), 24);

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
         TO_CHAR(check_out_time, 'HH24:MI') AS check_out_time,
         attendance_date::text AS attendance_date`,
      [attDate, check_in_time || "09:00", check_out_time || "17:00", hrs, attStatus, parseInt(id, 10)]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Attendance record not found" });
    }
    await syncEmployeeStatuses(pool, result.rows[0].employee_id);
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

    const roleCode = req.headers['x-user-role'];
    const orgId = req.headers['x-org-id'];
    if (roleCode !== 'PA' && orgId) {
      const check = await pool.query(
        `SELECT a.attendance_id, a.employee_id
         FROM attendance a
         LEFT JOIN employee e ON a.employee_id = e.employee_id
         LEFT JOIN department d ON e.department_id = d.department_id
         LEFT JOIN branch b ON d.branch_id = b.branch_id
         WHERE a.attendance_id = $1 AND (b.organisation_id = $2 OR (e.department_id IS NULL AND NOT EXISTS (SELECT 1 FROM department d2 JOIN branch b2 ON d2.branch_id = b2.branch_id WHERE b2.organisation_id != $2)))`,
         [parseInt(id, 10), orgId]
      );
      if (check.rows.length === 0) {
        return res.status(403).json({ error: "Forbidden: You do not have permission to delete attendance outside your organization." });
      }
    }

    const result = await pool.query("DELETE FROM attendance WHERE attendance_id = $1 RETURNING attendance_id, employee_id", [parseInt(id, 10)]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Attendance record not found" });
    }
    if (result.rows[0].employee_id) {
      await syncEmployeeStatuses(pool, result.rows[0].employee_id);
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
