require('dotenv').config();
const express = require('express');
const cors = require("cors");

const healthRoute = require("./routes/health");
const authRoute = require("./routes/auth");
const organizationRoute = require("./routes/organization");
const parkingRoute = require("./routes/parking");
const branchRoute = require("./routes/branch");
const reservationRoutes = require("./routes/parkingReservations");

const app = express();

app.use(cors());
app.use(express.json());

app.use("/api/health", healthRoute);
app.use("/api/auth", authRoute);
app.use("/api/organizations", organizationRoute);
app.use("/api/parking-slots", parkingRoute);
app.use("/api/branches", branchRoute);
app.use("/api/parking-reservations", reservationRoutes);

const PORT = process.env.PORT || 5000;
app.get("/hello", (req, res) => {
  res.send("HELLO FROM MY SERVER");
});
app.listen(PORT, () => {
  console.log(`Smart BMS Backend running on port ${PORT}`);
});