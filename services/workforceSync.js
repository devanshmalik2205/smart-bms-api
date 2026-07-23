const pool = require('../db/connection');

/**
 * Synchronizes employee profile statuses automatically based on date, approved leave requests, and attendance records.
 * 1. If an active employee has an approved full-day leave spanning today -> status = 'on_leave', and syncs attendance table.
 * 2. If an active employee has an approved half-day leave spanning today, OR their attendance today is 'half_day' -> status = 'half_day', and syncs attendance table.
 * 3. If an employee's status is 'on_leave' or 'half_day' but today they have NO active leave or half-day -> auto-reset to 'active'.
 */
async function syncEmployeeStatuses(dbPool = pool, employeeId = null) {
  try {
    const p = dbPool || pool;
    const whereEmp = employeeId ? `AND e.employee_id = ${parseInt(employeeId, 10)}` : '';
    
    // Auto-migrate constraints & columns to safely allow on_leave, half_day, etc.
    try {
      await p.query("ALTER TABLE attendance ADD COLUMN IF NOT EXISTS notes TEXT;");
      await p.query("ALTER TABLE employee DROP CONSTRAINT IF EXISTS employee_status_check;");
      await p.query("ALTER TABLE attendance DROP CONSTRAINT IF EXISTS attendance_attendance_status_check;");
      await p.query("ALTER TABLE attendance ADD CONSTRAINT attendance_attendance_status_check CHECK (attendance_status IN ('present', 'absent', 'half_day', 'on_leave', 'late', 'holiday', 'remote', 'wfh'));");
    } catch { /* silent */ }

    // Step 1: Update e.status to 'on_leave' for employees currently on approved full-day leave today
    await p.query(`
      UPDATE employee e
      SET status = 'on_leave'
      WHERE e.status NOT IN ('terminated', 'inactive')
        ${whereEmp}
        AND EXISTS (
          SELECT 1 FROM leave_request lr
          WHERE lr.employee_id = e.employee_id
            AND lr.status = 'approved'
            AND lr.leave_type != 'Half Day'
            AND (NOW() AT TIME ZONE 'Asia/Kolkata')::date BETWEEN lr.start_date AND lr.end_date
        )
        AND e.status != 'on_leave'
    `);

    // Step 1b: Ensure today's attendance record for full-day on_leave employees exists and is marked 'on_leave'
    await p.query(`
      INSERT INTO attendance (employee_id, attendance_date, attendance_status, notes)
      SELECT lr.employee_id, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'on_leave', 'Approved Leave: ' || lr.leave_type
      FROM leave_request lr
      JOIN employee e ON lr.employee_id = e.employee_id
      WHERE lr.status = 'approved'
        AND lr.leave_type != 'Half Day'
        AND (NOW() AT TIME ZONE 'Asia/Kolkata')::date BETWEEN lr.start_date AND lr.end_date
        AND e.status NOT IN ('terminated', 'inactive')
        ${employeeId ? `AND lr.employee_id = ${parseInt(employeeId, 10)}` : ''}
      ON CONFLICT (employee_id, attendance_date) DO UPDATE
      SET attendance_status = 'on_leave',
          notes = CASE 
            WHEN attendance.notes IS NULL OR attendance.notes = '' THEN EXCLUDED.notes
            WHEN attendance.notes NOT LIKE '%Approved Leave%' THEN attendance.notes || ' | ' || EXCLUDED.notes
            ELSE attendance.notes
          END
    `);

    // Step 2: Update e.status to 'half_day' for employees currently on approved half-day today OR whose attendance status today is 'half_day'
    await p.query(`
      UPDATE employee e
      SET status = 'half_day'
      WHERE e.status NOT IN ('terminated', 'inactive')
        ${whereEmp}
        AND (
          EXISTS (
            SELECT 1 FROM leave_request lr
            WHERE lr.employee_id = e.employee_id
              AND lr.status = 'approved'
              AND lr.leave_type = 'Half Day'
              AND (NOW() AT TIME ZONE 'Asia/Kolkata')::date BETWEEN lr.start_date AND lr.end_date
          )
          OR EXISTS (
            SELECT 1 FROM attendance a
            WHERE a.employee_id = e.employee_id
              AND a.attendance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
              AND a.attendance_status = 'half_day'
          )
        )
        AND e.status != 'half_day'
    `);

    // Step 2b: Ensure today's attendance record for approved half-day leaves exists and is marked 'half_day'
    await p.query(`
      INSERT INTO attendance (employee_id, attendance_date, attendance_status, check_in_time, notes)
      SELECT lr.employee_id, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'half_day', (NOW() AT TIME ZONE 'Asia/Kolkata')::time, 'Approved Half-Day Leave (Checkout allowed after ' || COALESCE(TO_CHAR(lr.approved_checkout_time, 'HH24:MI'), '13:00') || ')'
      FROM leave_request lr
      JOIN employee e ON lr.employee_id = e.employee_id
      WHERE lr.status = 'approved'
        AND lr.leave_type = 'Half Day'
        AND (NOW() AT TIME ZONE 'Asia/Kolkata')::date BETWEEN lr.start_date AND lr.end_date
        AND e.status NOT IN ('terminated', 'inactive')
        ${employeeId ? `AND lr.employee_id = ${parseInt(employeeId, 10)}` : ''}
      ON CONFLICT (employee_id, attendance_date) DO UPDATE
      SET attendance_status = 'half_day',
          notes = CASE 
            WHEN attendance.notes IS NULL OR attendance.notes = '' THEN EXCLUDED.notes
            WHEN attendance.notes NOT LIKE '%Approved Half-Day%' THEN attendance.notes || ' | ' || EXCLUDED.notes
            ELSE attendance.notes
          END
    `);

    // Step 3: Auto-reset to 'active' next day or when leave expires
    // If e.status is 'on_leave' or 'half_day', BUT today they have NO active approved leave AND no half_day attendance -> reset to 'active'
    await p.query(`
      UPDATE employee e
      SET status = 'active'
      WHERE e.status IN ('on_leave', 'half_day')
        ${whereEmp}
        AND NOT EXISTS (
          SELECT 1 FROM leave_request lr
          WHERE lr.employee_id = e.employee_id
            AND lr.status = 'approved'
            AND (NOW() AT TIME ZONE 'Asia/Kolkata')::date BETWEEN lr.start_date AND lr.end_date
        )
        AND NOT EXISTS (
          SELECT 1 FROM attendance a
          WHERE a.employee_id = e.employee_id
            AND a.attendance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
            AND a.attendance_status = 'half_day'
        )
    `);

  } catch (err) {
    console.error('[syncEmployeeStatuses] Error during synchronization:', err.message);
  }
}

module.exports = { syncEmployeeStatuses };
