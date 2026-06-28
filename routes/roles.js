const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

router.get("/", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM role ORDER BY role_id ASC");
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch data" });
  }
});

router.post("/", async (req, res) => {
  try {
    const { role_name, name, description, role_code } = req.body;
    const finalName = role_name || name || "Custom Role";
    const finalCode = role_code || "CUST";
    const result = await pool.query(
      "INSERT INTO role (role_name, description, role_code) VALUES ($1, $2, $3) RETURNING *",
      [finalName, description || "", finalCode]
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
    const { role_name, name, description, role_code } = req.body;
    const finalName = role_name || name || "Custom Role";
    const finalCode = role_code || "CUST";
    const result = await pool.query(
      "UPDATE role SET role_name = $1, description = $2, role_code = $3 WHERE role_id = $4 RETURNING *",
      [finalName, description || "", finalCode, id]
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
    await pool.query("DELETE FROM role WHERE role_id = $1", [id]);
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete data" });
  }
});

module.exports = router;
