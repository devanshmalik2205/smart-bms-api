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

router.get("/db-info", async (req, res) => {
  try {
    const versionRes = await pool.query("SELECT version(), current_database(), current_user");
    let isNeon = false;
    let timelineId = null;
    try {
      const neonRes = await pool.query("SHOW neon.timeline_id");
      isNeon = true;
      timelineId = neonRes.rows[0]?.neon_timeline_id || "yes";
    } catch (e) {
      if (versionRes.rows[0]?.version?.toLowerCase().includes("neon")) {
        isNeon = true;
      }
    }
    res.json({
      ...versionRes.rows[0],
      isNeon,
      timelineId
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;