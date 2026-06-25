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

// CREATE reservation

router.post("/", async (req, res) => {

  console.log("POST reservation hit");
  console.log(req.body);

  const {
    employee_id,
    slot_id,
    reservation_date,
    start_time,
    end_time,
    reservation_type,
    vehicle_number
  } = req.body;

  try {

    console.log("Before INSERT");

    const result = await pool.query(
      `
      INSERT INTO parking_reservation
      (
        employee_id,
        slot_id,
        reservation_date,
        start_time,
        end_time,
        reservation_type,
        vehicle_number
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7)
      RETURNING *;
      `,
      [
        employee_id,
        slot_id,
        reservation_date,
        start_time,
        end_time,
        reservation_type,
        vehicle_number
      ]
    );

    console.log("After INSERT");

    res.status(201).json(result.rows[0]);

  } catch (error) {

    console.log("INSERT FAILED");
    console.error(error);

    res.status(500).json({
      error: error.message
    });

  }

});

// UPDATE reservation

router.put("/:id", async (req, res) => {

});

// DELETE reservation

router.delete("/:id", async (req, res) => {

});

module.exports = router;