const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

router.get("/", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM attendance");
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch data" });
  }
});

router.post("/", async (req, res) => {
  try {
    const { employee_id, date, status } = req.body;
    const result = await pool.query(
      "INSERT INTO attendance (employee_id, date, status) VALUES ($1, $2, $3) RETURNING *",
      [employee_id, date, status]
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
    const { date, status } = req.body;
    const result = await pool.query(
      "UPDATE attendance SET date = $1, status = $2 WHERE id = $3 RETURNING *",
      [date, status, id]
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
    await pool.query("DELETE FROM attendance WHERE id = $1", [id]);
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete data" });
  }
});

module.exports = router;
