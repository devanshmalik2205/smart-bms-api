const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

// GET all permissions (with employee + room names)
router.get("/", async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT ap.*, e.first_name, e.last_name, r.room_name
       FROM access_permission ap
       JOIN employee e ON ap.employee_id = e.employee_id
       JOIN room r ON ap.room_id = r.room_id
       ORDER BY ap.permission_id DESC`
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch access permissions" });
  }
});

// GET permissions for a specific employee
router.get("/employee/:employeeId", async (req, res) => {
  try {
    const { employeeId } = req.params;
    const result = await pool.query(
      `SELECT ap.*, r.room_name
       FROM access_permission ap
       JOIN room r ON ap.room_id = r.room_id
       WHERE ap.employee_id = $1
       ORDER BY ap.valid_from DESC`,
      [employeeId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch employee permissions" });
  }
});

// GET permissions for a specific room
router.get("/room/:roomId", async (req, res) => {
  try {
    const { roomId } = req.params;
    const result = await pool.query(
      `SELECT ap.*, e.first_name, e.last_name
       FROM access_permission ap
       JOIN employee e ON ap.employee_id = e.employee_id
       WHERE ap.room_id = $1
       ORDER BY ap.valid_from DESC`,
      [roomId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch room permissions" });
  }
});

// GET check if an employee currently has valid access to a room
router.get("/check", async (req, res) => {
  try {
    const { employee_id, room_id } = req.query;
    if (!employee_id || !room_id) {
      return res.status(400).json({ error: "employee_id and room_id are required" });
    }
    const result = await pool.query(
      `SELECT * FROM access_permission
       WHERE employee_id = $1 AND room_id = $2
       AND valid_from <= now()
       AND (valid_to IS NULL OR valid_to >= now())`,
      [employee_id, room_id]
    );
    res.json({ hasAccess: result.rows.length > 0, permission: result.rows[0] || null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to check access" });
  }
});

// POST grant a new permission
router.post("/", async (req, res) => {
  try {
    const { employee_id, room_id, access_level, valid_from, valid_to } = req.body;
    if (!employee_id || !room_id) {
      return res.status(400).json({ error: "employee_id and room_id are required" });
    }
    const result = await pool.query(
      `INSERT INTO access_permission (employee_id, room_id, access_level, valid_from, valid_to)
       VALUES ($1, $2, $3, COALESCE($4, now()), $5) RETURNING *`,
      [employee_id, room_id, access_level || "write", valid_from || null, valid_to || null]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to grant access permission" });
  }
});

// PUT update a permission
router.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { access_level, valid_from, valid_to } = req.body;
    const result = await pool.query(
      `UPDATE access_permission
       SET access_level = COALESCE($1, access_level),
           valid_from = COALESCE($2, valid_from),
           valid_to = $3
       WHERE permission_id = $4 RETURNING *`,
      [access_level, valid_from, valid_to, id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Permission not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update permission" });
  }
});

// PATCH revoke access immediately (sets valid_to = now, keeps history)
router.patch("/:id/revoke", async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      `UPDATE access_permission SET valid_to = now() WHERE permission_id = $1 RETURNING *`,
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Permission not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to revoke permission" });
  }
});

// DELETE a permission record entirely
router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query("DELETE FROM access_permission WHERE permission_id = $1", [id]);
    res.json({ message: "Permission deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete permission" });
  }
});

module.exports = router;
