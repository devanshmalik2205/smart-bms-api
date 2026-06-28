const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

router.get("/", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT a.*, COALESCE(e.first_name || ' ' || e.last_name, 'Employee #' || a.employee_id) as employee_name 
      FROM attendance a 
      LEFT JOIN employee e ON a.employee_id = e.employee_id 
      ORDER BY a.attendance_id DESC
    `);
    
    const formatted = result.rows.map(row => {
      const dateStr = row.attendance_date ? new Date(row.attendance_date).toISOString().slice(0, 10) : "";
      return {
        ...row,
        date: dateStr,
        attendance_date: dateStr,
        total_hours: `${Number(row.total_hours || 8)} hrs`
      };
    });

    res.json(formatted);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch data" });
  }
});

router.post("/", async (req, res) => {
  try {
    const { employee_id, attendance_date, date, attendance_status, status, check_in_time, check_out_time, total_hours } = req.body;
    const empId = parseInt(employee_id || 1, 10);
    const attDate = attendance_date || date || new Date().toISOString().slice(0,10);
    const attStatus = attendance_status || status || "Present";
    let hrs = parseFloat(String(total_hours || "8").replace(/[^0-9.]/g, ""));
    if (isNaN(hrs)) hrs = 8;

    const result = await pool.query(
      "INSERT INTO attendance (employee_id, attendance_date, check_in_time, check_out_time, total_hours, attendance_status) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
      [empId, attDate, check_in_time || "09:00:00", check_out_time || "17:00:00", hrs, attStatus]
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
    const { attendance_date, date, attendance_status, status, check_in_time, check_out_time, total_hours } = req.body;
    const attDate = attendance_date || date || new Date().toISOString().slice(0,10);
    const attStatus = attendance_status || status || "Present";
    let hrs = parseFloat(String(total_hours || "8").replace(/[^0-9.]/g, ""));
    if (isNaN(hrs)) hrs = 8;

    const result = await pool.query(
      "UPDATE attendance SET attendance_date = $1, check_in_time = $2, check_out_time = $3, total_hours = $4, attendance_status = $5 WHERE attendance_id = $6 RETURNING *",
      [attDate, check_in_time || "09:00:00", check_out_time || "17:00:00", hrs, attStatus, id]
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
    await pool.query("DELETE FROM attendance WHERE attendance_id = $1", [id]);
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete data" });
  }
});

module.exports = router;
