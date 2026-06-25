const express = require("express");
const router = express.Router();
const pool = require('../db/connection');
console.log("parkingReservations route loaded");

router.get("/", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT *
      FROM parking_reservation
      ORDER BY reservation_id;
    `);

    res.json(result.rows);
  } catch (error) {
    console.error("Error fetching reservations:", error);
    res.status(500).json({ error: "Failed to fetch reservations" });
  }
});



// CREATE reservation

router.post("/", async (req, res) => {

});

// UPDATE reservation

router.put("/:id", async (req, res) => {

});

// DELETE reservation

router.delete("/:id", async (req, res) => {

});

module.exports = router;