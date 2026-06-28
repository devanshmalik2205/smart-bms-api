// routes/health.js

const express = require("express");
const router = express.Router();

const pool = require("../db/connection");

router.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Smart BMS API Running"
  });
});

router.get("/db-schema", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT table_name, column_name, data_type 
      FROM information_schema.columns 
      WHERE table_schema = 'public' 
      ORDER BY table_name, ordinal_position
    `);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;