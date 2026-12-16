# Smart BMS API

Backend REST API and real-time WebSocket server for the **Smart Building Management System (Smart BMS)**. Built with Node.js, Express 5, PostgreSQL, and Socket.IO, it provides multi-tenant facility management, workforce/HR operations, biometric attendance integration, physical security monitoring, asset/utility tracking, and real-time messaging & notifications.

---

## Tech Stack

- **Runtime:** Node.js (CommonJS)
- **Framework:** Express 5 (`express`)
- **Database:** PostgreSQL (`pg`, SSL-enabled; compatible with Neon Postgres)
- **Real-Time:** Socket.IO (`socket.io`)
- **Security:** `bcrypt` password hashing, Role-Based Access Control (RBAC), header-based tenant isolation
- **Configuration & Dev:** `dotenv`, `cors`, `nodemon`

---

## Project Structure

```text
smart-bms-api/
├── server.js                  # Express + HTTP + Socket.IO entry point & startup sequence sync
├── package.json               # Dependencies and npm scripts
├── db/
│   └── connection.js          # PostgreSQL connection pool (SSL enabled)
├── routes/
│   ├── auth.js                # Employee authentication & live status sync
│   ├── health.js              # API health check & DB schema/version diagnostics
│   ├── organization.js        # Organizations CRUD
│   ├── branch.js              # Branches CRUD (tenant-isolated)
│   ├── building.js            # Buildings listing
│   ├── floor.js               # Floors by building
│   ├── space.js               # Spaces CRUD
│   ├── room.js                # Rooms listing
│   ├── department.js          # Departments listing
│   ├── employees.js           # Employees CRUD & department views
│   ├── roles.js               # Roles & RBAC workforce permission matrix
│   ├── attendance.js          # Check-in/out (IST), attendance records & biometric endpoints
│   ├── leaves.js              # Leave types, requests, approvals & half-day checks
│   ├── payroll.js             # Payroll generation, CRUD & export
│   ├── booking.js             # Room/space bookings
│   ├── parking.js             # Parking slots CRUD
│   ├── parkingReservations.js # Parking reservations CRUD
│   ├── asset.js               # Facility assets dashboard & lifecycle management
│   ├── utility.js             # Utility consumption dashboard & logging
│   ├── tickets.js             # Maintenance/support tickets, comments & asset sync
│   ├── knowledgeBase.js       # Internal knowledge base articles
│   ├── message.js             # Direct messaging & unread tracking
│   ├── notification.js        # User notifications & read states
│   ├── accessPermissions.js   # Room/zone access permissions & revocation
│   ├── accessLogs.js          # Entry/exit logs & real-time access-denied alerts
│   └── securityIncidents.js   # Security incident reporting & tracking
├── services/
│   ├── biometricService.js    # R307/R305 optical fingerprint scanner TCP/UART abstraction
│   └── workforceSync.js       # Automated employee status & attendance sync with approved leaves
└── scripts/
    ├── sync_sequences.js      # Standalone PostgreSQL sequence resynchronization script
    ├── updatePasswords.js     # One-time bcrypt default password seeder for legacy rows
    └── update_roles.js        # Legacy RBAC designation-to-role mapping helper
```

---

## Getting Started

### Prerequisites

- **Node.js** (v18+ recommended)
- **PostgreSQL** database (local or hosted such as Neon)

### Installation

```bash
git clone <repository-url>
cd smart-bms-api
npm install
```

### Environment Variables

Create a `.env` file in the project root:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | — | PostgreSQL connection string (SSL is enabled in `db/connection.js`) |
| `PORT` | No | `5000` | HTTP / Socket.IO server port |
| `CLIENT_URL` | No | `*` | Allowed CORS origin for REST and Socket.IO |
| `BIOMETRIC_SCANNER_HOST` | No | `127.0.0.1` | Host address of the fingerprint scanner daemon |
| `BIOMETRIC_SCANNER_PORT` | No | `9876` | TCP port of the fingerprint scanner daemon |
| `BIOMETRIC_SCANNER_MODEL` | No | `R307` | Fingerprint scanner model identifier |
| `BIOMETRIC_SCANNER_PROTOCOL` | No | `UART` | Scanner protocol (`UART`, `USB_HID`, or `WEBSOCKET`) |
| `BIOMETRIC_SCANNER_BAUD` | No | `57600` | Serial baud rate for UART scanner modules |

Example `.env`:

```env
PORT=5000
CLIENT_URL=http://localhost:5173
DATABASE_URL=postgresql://user:password@host:5432/smart_bms?sslmode=require
```

### Running the Server

```bash
# Development (with auto-reload via nodemon)
npm run dev

# Production
npm start
```

On startup, `server.js` automatically synchronizes PostgreSQL serial sequences for core tables (`employee`, `department`, `role`, `attendance`, `leaves`, `payroll`, `notification`) to prevent primary-key sequence drift after manual seeding.

---

## Authentication, Multi-Tenancy & RBAC

- **Login:** `POST /api/auth/login` verifies credentials using `bcrypt`, synchronizes the employee's live leave/attendance status, and returns `employeeId`, `name`, `roleCode`, `roleName`, `designation`, `status`, `orgId`, and `branch_id`.
- **Request Context Headers:** Endpoints enforce role-based access and organization/branch scoping via request headers:
  - `x-user-id` — Authenticated employee ID
  - `x-user-role` — Role code (`SA`, `PA`, `CEO`, `HR`, `BM`, `DM`, `MM`, `SM`, `IT`, `EMP`, `SS`, `MS`)
  - `x-org-id` — Organization (tenant) ID
  - `x-branch-id` — Branch ID
- **RBAC Matrix:** `routes/roles.js` auto-migrates and seeds `role_workforce_permission` with read/write defaults across Employee Management, RBAC, Attendance, Leave, and Payroll modules.

---

## API Endpoints Overview

### Health & Auth
| Base Path | Endpoints |
| --- | --- |
| `/hello` | `GET /hello` (basic connectivity check) |
| `/api/health` | `GET /`, `GET /db-schema`, `GET /db-info` |
| `/api/auth` | `POST /login` |

### Organization & Facility Hierarchy
| Base Path | Endpoints |
| --- | --- |
| `/api/organizations` | `GET /`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/branches` | `GET /`, `GET /:orgId`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/buildings` | `GET /` |
| `/api/floors` | `GET /building/:buildingId` |
| `/api/spaces` | `GET /`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/rooms` | `GET /` |
| `/api/departments` | `GET /` (also forwards department-scoped employee routes) |

### Workforce & HR Management
| Base Path | Endpoints |
| --- | --- |
| `/api/employees` | `GET /`, `GET /departments`, `GET /:id`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/roles` | `GET /`, `GET /:id`, `POST /`, `PUT /:id`, `DELETE /:id`, `GET /permissions`, `PUT /permissions` |
| `/api/attendance` | `GET /`, `GET /today/:employeeId`, `POST /checkin`, `PUT /checkout/:id`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/attendance/biometric` | `GET /status`, `POST /enroll`, `POST /verify`, `GET /enrollment/:employeeId` |
| `/api/leaves` | `GET /`, `GET /types`, `GET /halfday-today/:employeeId`, `POST /`, `PUT /:id`, `PUT /:id/status`, `DELETE /:id` |
| `/api/payroll` | `GET /`, `GET /export`, `POST /generate`, `POST /`, `PUT /:id`, `DELETE /:id` |

### Facility Operations, Assets & Helpdesk
| Base Path | Endpoints |
| --- | --- |
| `/api/bookings` | `GET /`, `POST /`, `PATCH /:id/status`, `DELETE /:id` |
| `/api/parking-slots` | `GET /`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/parking-reservations` | `GET /`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/assets` | `GET /dashboard`, `POST /`, `PUT /:id`, `PATCH /:id/status`, `DELETE /:id` |
| `/api/utility-consumption` | `GET /dashboard`, `POST /` |
| `/api/tickets` | `GET /`, `GET /support-availability`, `GET /assets`, `GET /employees`, `GET /:id/comments`, `POST /:id/comments`, `POST /`, `PATCH /:id`, `PATCH /asset-sync/:asset_id/resolve` |
| `/api/knowledge-base` | `GET /`, `POST /` |

### Security & Access Control
| Base Path | Endpoints |
| --- | --- |
| `/api/access-permissions` | `GET /`, `GET /employee/:employeeId`, `GET /room/:roomId`, `GET /check`, `POST /`, `PUT /:id`, `PATCH /:id/revoke`, `DELETE /:id` |
| `/api/access-logs` | `GET /`, `GET /:id`, `POST /entry`, `PATCH /:id/exit` |
| `/api/security-incidents` | `GET /`, `GET /:id`, `POST /`, `PUT /:id`, `PATCH /:id/status`, `DELETE /:id` |

### Messaging & Notifications
| Base Path | Endpoints |
| --- | --- |
| `/api/messages` | `GET /members`, `GET /`, `GET /unread`, `PATCH /read`, `POST /send` |
| `/api/notifications` | `GET /`, `GET /unread-count`, `POST /send`, `PATCH /read/:notificationId`, `PATCH /read-all` |

---

## Real-Time Events (Socket.IO)

Clients connect to the same host/port as the HTTP server.

### Client → Server
- `register_user` (`userId`) — Maps an authenticated employee ID to their active socket ID for targeted direct messaging.

### Server → Client
- `receive_message` — Delivered directly to the recipient's socket when a new message is sent via `POST /api/messages/send`.
- `new_notification` — Broadcast when notifications are created (via `/api/notifications/send`, `/api/assets`, or `/api/tickets`).
- `access_denied` — Broadcast when an unauthorized entry attempt is logged via `POST /api/access-logs/entry`.
- `security_incident_created` — Broadcast when a new security incident is reported via `POST /api/security-incidents`.

---

## Services & Utility Scripts

### Services
- **Workforce Synchronization (`services/workforceSync.js`):** Automatically updates employee statuses (`active`, `on_leave`, `half_day`) and syncs daily `attendance` records (in `Asia/Kolkata` timezone) based on approved full-day and half-day leave requests.
- **Biometric Hardware Integration (`services/biometricService.js`):** Provides TCP/UART packet protocol communication for physical fingerprint scanners (e.g., R307/R305). Gracefully falls back to `GPS_ONLY` mode when no scanner daemon is connected.

### Maintenance Scripts
```bash
# Manually resynchronize PostgreSQL serial sequences
node scripts/sync_sequences.js

# Seed default bcrypt password ("password123") for employees with NULL password_hash
node scripts/updatePasswords.js
```

---

## License

ISC
