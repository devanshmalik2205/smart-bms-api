const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

router.get("/", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        employee_id,
        first_name,
        last_name
      FROM employee
      ORDER BY employee_id;
    `);

    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({
      error: "Failed to fetch employees"
    });
  }
});

module.exports = router;