require('dotenv').config();
const express = require('express');
const cors = require("cors");

const healthRoute = require("./routes/health");
const authRoute = require("./routes/auth");
const organizationRoute = require("./routes/organization");
const branchRoute = require("./routes/branch");
const buildingRoute = require("./routes/building");
const floorRoute = require("./routes/floor"); // New Floor Route injected
const reservationRoutes = require("./routes/parkingReservations");
const messageRoute = require("./routes/message");

const app = express();

app.use(cors());
app.use(express.json());

app.use("/api/health", healthRoute);
app.use("/api/auth", authRoute);
app.use("/api/organizations", organizationRoute);
app.use("/api/branches", branchRoute);
app.use("/api/buildings", buildingRoute);
app.use("/api/floors", floorRoute); // Floor Route Mounted
app.use("/api/parking-reservations", reservationRoutes);
app.use("/api/messages", messageRoute);

const PORT = process.env.PORT || 5000;
app.get("/hello", (req, res) => {
  res.send("HELLO FROM MY SERVER");
});
app.listen(PORT, () => {
    console.log(`Smart BMS Backend running on port ${PORT}`);
});