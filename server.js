require('dotenv').config();

const express = require('express');
const cors = require("cors");
const http = require('http');
const { Server } = require('socket.io');

const parkingSlotRoute = require("./routes/parking");
const healthRoute = require("./routes/health");
const authRoute = require("./routes/auth");
const organizationRoute = require("./routes/organization");
const branchRoute = require("./routes/branch");
const buildingRoute = require("./routes/building");
const floorRoute = require("./routes/floor");
const spaceRoute = require("./routes/space"); 
const departmentRoute = require("./routes/department");
const roomRoute = require("./routes/room");
const bookingRoute = require("./routes/booking");
const reservationRoutes = require("./routes/parkingReservations");
const messageRoute = require("./routes/message");
const employeeRoute = require("./routes/employees");
const notificationRoute = require("./routes/notification");
const roleRoute = require("./routes/roles");
const leaveRoute = require("./routes/leaves");
const attendanceRoute = require("./routes/attendance");
const payrollRoute = require("./routes/payroll");
const knowledgeBaseRoute = require("./routes/knowledgeBase");
const assetRoute = require("./routes/asset"); // <-- Added Asset Route

const app = express();
const server = http.createServer(app);

// Use a configurable environment variable for CORS (defaults to *)
// This avoids hardcoding allowed origins
const corsOptions = {
    origin: process.env.CLIENT_URL || "*",
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE"]
};

// Socket.IO Setup
const io = new Server(server, {
    cors: corsOptions
});

app.use(cors(corsOptions));
app.use(express.json());

app.use("/api/parking-slots", parkingSlotRoute);

// Make Socket.IO available inside routes
app.set("socketio", io);

// API Routes
app.use("/api/health", healthRoute);
app.use("/api/auth", authRoute);
app.use("/api/organizations", organizationRoute);
app.use("/api/branches", branchRoute);
app.use("/api/buildings", buildingRoute);
app.use("/api/floors", floorRoute);
app.use("/api/spaces", spaceRoute);
app.use("/api/departments", departmentRoute);
app.use("/api/rooms", roomRoute);
app.use("/api/bookings", bookingRoute);
app.use("/api/parking-reservations", reservationRoutes);
app.use("/api/messages", messageRoute);
app.use("/api/employees", employeeRoute);
app.use("/api/departments", (req, res, next) => {
    req.url = "/departments" + (req.url === "/" ? "" : req.url);
    employeeRoute(req, res, next);
});
app.use("/api/notifications", notificationRoute);
app.use("/api/roles", roleRoute);
app.use("/api/leaves", leaveRoute);
app.use("/api/attendance", attendanceRoute);
app.use("/api/payroll", payrollRoute);
app.use("/api/knowledge-base", knowledgeBaseRoute);
app.use("/api/assets", assetRoute); // <-- Registered Asset Route

// Test Route
app.get("/hello", (req, res) => {
    res.send("HELLO FROM MY SERVER");
});

// Store connected users
const connectedUsers = new Map();

io.on("connection", (socket) => {
    console.log(`Connected client session: ${socket.id}`);

    socket.on("register_user", (userId) => {
        if (userId) {
            connectedUsers.set(String(userId), socket.id);
            console.log(
                `Employee mapping complete: User [${userId}] -> Socket [${socket.id}]`
            );
        }
    });

    socket.on("disconnect", () => {
        for (const [userId, socketId] of connectedUsers.entries()) {
            if (socketId === socket.id) {
                connectedUsers.delete(userId);
                console.log(
                    `User connection dropped for employee ID: ${userId}`
                );
                break;
            }
        }
    });
});

// Make connected users accessible inside routes
app.set("connectedUsers", connectedUsers);

const PORT = process.env.PORT || 5000;

// IMPORTANT: Use server.listen() instead of app.listen() for Socket.IO
server.listen(PORT, () => {
    console.log(`Smart BMS Backend running on port ${PORT}`);
});