// routes/health.js

const express = require("express");
const router = express.Router();

router.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Smart BMS API Running"
  });
});

module.exports = router;