const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

// GET all access logs, with optional filters
router.get("/", async (req, res) => {
  try {
    const { employee_id, room_id, access_status, from, to } = req.query;
    const conditions = [];
    const params = [];

    if (employee_id) { params.push(employee_id); conditions.push(`al.employee_id = $${params.length}`); }
    if (room_id) { params.push(room_id); conditions.push(`al.room_id = $${params.length}`); }
    if (access_status) { params.push(access_status); conditions.push(`al.access_status = $${params.length}`); }
    if (from) { params.push(from); conditions.push(`al.entry_time >= $${params.length}`); }
    if (to) { params.push(to); conditions.push(`al.entry_time <= $${params.length}`); }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const result = await pool.query(
      `SELECT al.*, e.first_name, e.last_name, r.room_name
       FROM access_log al
       JOIN employee e ON al.employee_id = e.employee_id
       LEFT JOIN room r ON al.room_id = r.room_id
       ${where}
       ORDER BY al.entry_time DESC
       LIMIT 200`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch access logs" });
  }
});

// GET a single log
router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query("SELECT * FROM access_log WHERE log_id = $1", [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Log not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch log" });
  }
});

// POST record an entry attempt — checks access_permission and logs granted/denied
router.post("/entry", async (req, res) => {
  try {
    const { employee_id, room_id } = req.body;
    if (!employee_id || !room_id) {
      return res.status(400).json({ error: "employee_id and room_id are required" });
    }

    const permCheck = await pool.query(
      `SELECT * FROM access_permission
       WHERE employee_id = $1 AND room_id = $2
       AND valid_from <= now()
       AND (valid_to IS NULL OR valid_to >= now())`,
      [employee_id, room_id]
    );
    const status = permCheck.rows.length > 0 ? "granted" : "denied";

    const result = await pool.query(
      `INSERT INTO access_log (employee_id, room_id, access_status)
       VALUES ($1, $2, $3) RETURNING *`,
      [employee_id, room_id, status]
    );

    // Notify connected clients in real time (e.g. security dashboard) on denial
    if (status === "denied") {
      const io = req.app.get("socketio");
      if (io) io.emit("access_denied", result.rows[0]);
    }

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to record entry" });
  }
});

// PATCH record exit for an existing log
router.patch("/:id/exit", async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      `UPDATE access_log SET exit_time = now() WHERE log_id = $1 RETURNING *`,
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Log not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to record exit" });
  }
});

module.exports = router;
