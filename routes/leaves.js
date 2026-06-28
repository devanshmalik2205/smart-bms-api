const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

router.get("/", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT lr.*, COALESCE(e.first_name || ' ' || e.last_name, 'Employee #' || lr.employee_id) as employee_name 
      FROM leave_request lr 
      LEFT JOIN employee e ON lr.employee_id = e.employee_id 
      ORDER BY lr.leave_id DESC
    `);
    
    const formatted = result.rows.map(row => ({
      ...row,
      start_date: row.start_date ? new Date(row.start_date).toISOString().slice(0, 10) : "",
      end_date: row.end_date ? new Date(row.end_date).toISOString().slice(0, 10) : ""
    }));

    res.json(formatted);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch data" });
  }
});

router.post("/", async (req, res) => {
  try {
    const { employee_id, leave_type, start_date, end_date, reason, status } = req.body;
    const empId = parseInt(employee_id || 1, 10);
    const result = await pool.query(
      "INSERT INTO leave_request (employee_id, approver_id, leave_type, start_date, end_date, reason, status) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *",
      [empId, 1, leave_type || "Annual", start_date || new Date().toISOString().slice(0,10), end_date || new Date().toISOString().slice(0,10), reason || "", status || "pending"]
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
    const { leave_type, start_date, end_date, reason, status } = req.body;
    const result = await pool.query(
      "UPDATE leave_request SET leave_type = $1, start_date = $2, end_date = $3, reason = $4, status = $5 WHERE leave_id = $6 RETURNING *",
      [leave_type || "Annual", start_date || new Date().toISOString().slice(0,10), end_date || new Date().toISOString().slice(0,10), reason || "", status || "pending", id]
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
    await pool.query("DELETE FROM leave_request WHERE leave_id = $1", [id]);
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete data" });
  }
});

module.exports = router;
