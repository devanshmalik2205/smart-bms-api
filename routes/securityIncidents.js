const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

// GET all incidents, optional filters
router.get("/", async (req, res) => {
  try {
    const { status, severity, room_id } = req.query;
    const conditions = [];
    const params = [];

    if (status) { params.push(status); conditions.push(`si.status = $${params.length}`); }
    if (severity) { params.push(severity); conditions.push(`si.severity = $${params.length}`); }
    if (room_id) { params.push(room_id); conditions.push(`si.room_id = $${params.length}`); }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const result = await pool.query(
      `SELECT si.*, e.first_name, e.last_name, r.room_name
       FROM security_incident si
       JOIN employee e ON si.reported_by = e.employee_id
       LEFT JOIN room r ON si.room_id = r.room_id
       ${where}
       ORDER BY si.reported_at DESC`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch security incidents" });
  }
});

// GET single incident
router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query("SELECT * FROM security_incident WHERE incident_id = $1", [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Incident not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch incident" });
  }
});

// POST report a new incident
router.post("/", async (req, res) => {
  try {
    const { reported_by, room_id, description, severity } = req.body;
    if (!reported_by || !description) {
      return res.status(400).json({ error: "reported_by and description are required" });
    }
    const result = await pool.query(
      `INSERT INTO security_incident (reported_by, room_id, description, severity)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [reported_by, room_id || null, description, severity || "medium"]
    );

    const io = req.app.get("socketio");
    if (io) io.emit("security_incident_created", result.rows[0]);

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to report incident" });
  }
});

// PUT update incident details
router.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { description, severity, room_id } = req.body;
    const result = await pool.query(
      `UPDATE security_incident
       SET description = COALESCE($1, description),
           severity = COALESCE($2, severity),
           room_id = COALESCE($3, room_id)
       WHERE incident_id = $4 RETURNING *`,
      [description, severity, room_id, id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Incident not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update incident" });
  }
});

// PATCH update status only (open -> investigating -> resolved -> closed)
router.patch("/:id/status", async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    if (!status) {
      return res.status(400).json({ error: "status is required" });
    }
    const result = await pool.query(
      `UPDATE security_incident SET status = $1 WHERE incident_id = $2 RETURNING *`,
      [status, id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Incident not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update status" });
  }
});

// DELETE an incident
router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query("DELETE FROM security_incident WHERE incident_id = $1", [id]);
    res.json({ message: "Incident deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete incident" });
  }
});

module.exports = router;
