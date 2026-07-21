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
const assetRoute = require("./routes/asset");
const utilityRoute = require("./routes/utility");
const ticketRoute = require("./routes/tickets");

const accessPermissionRoute = require("./routes/accessPermissions");
const accessLogRoute = require("./routes/accessLogs");
const securityIncidentRoute = require("./routes/securityIncidents");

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
app.use("/api/assets", assetRoute);
app.use("/api/utility-consumption", utilityRoute);
app.use("/api/tickets", ticketRoute);

app.use("/api/access-permissions", accessPermissionRoute);
app.use("/api/access-logs", accessLogRoute);
app.use("/api/security-incidents", securityIncidentRoute);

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

// Automatically sync database sequences on startup to prevent "duplicate key value violates unique constraint" after manual data seeding
const syncAllSequences = async () => {
  const tables = [
    { table: 'employee', col: 'employee_id', seq: 'employee_employee_id_seq' },
    { table: 'department', col: 'department_id', seq: 'department_department_id_seq' },
    { table: 'role', col: 'role_id', seq: 'role_role_id_seq' },
    { table: 'attendance', col: 'attendance_id', seq: 'attendance_attendance_id_seq' },
    { table: 'leaves', col: 'leave_id', seq: 'leaves_leave_id_seq' },
    { table: 'payroll', col: 'payroll_id', seq: 'payroll_payroll_id_seq' },
    { table: 'notification', col: 'notification_id', seq: 'notification_notification_id_seq' }
  ];
  const pool = require('./db/connection');
  for (const { table, col, seq } of tables) {
    try {
      await pool.query(
        `SELECT setval(
           COALESCE(pg_get_serial_sequence($1, $2), $3),
           GREATEST(COALESCE((SELECT MAX(${col}) FROM ${table}), 0) + 1, 1),
           false
         );`,
        [table, col, seq]
      );
    } catch (err) {
      // Ignore tables or sequences that don't exist
    }
  }
  console.log("Database sequences synchronized successfully.");
};
syncAllSequences();

const PORT = process.env.PORT || 5000;

// IMPORTANT: Use server.listen() instead of app.listen() for Socket.IO
server.listen(PORT, () => {
    console.log(`Smart BMS Backend running on port ${PORT}`);
});
