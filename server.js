require('dotenv').config();
const express = require('express');
const cors = require("cors");

const healthRoute = require("./routes/health");
const authRoute = require("./routes/auth");
const organizationRoute = require("./routes/organization");
const branchRoute = require("./routes/branch");
const messageRoute = require("./routes/message"); // Added Message Route

const app = express();

app.use(cors());
app.use(express.json());

app.use("/api/health", healthRoute);
app.use("/api/auth", authRoute);
app.use("/api/organizations", organizationRoute);
app.use("/api/branches", branchRoute);
app.use("/api/messages", messageRoute); // Registered Message Route

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`Smart BMS Backend running on port ${PORT}`);
});