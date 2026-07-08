// routes/visitor.js
// ─────────────────────────────────────────────────────────────────────────────
// VISITOR MANAGEMENT SYSTEM  (10th Authorized Feature)
// Handles: pre-registration, host approval workflow, security check-in/out,
// walk-in visitors, blacklist screening, live dashboard analytics, full audit
// log, and real-time Socket.IO notifications to hosts & security staff.
//
// Follows the same self-migrating pattern used across this codebase
// (see routes/roles.js) — all tables are created automatically on boot,
// no separate migration step required.
// ─────────────────────────────────────────────────────────────────────────────

const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

const FEATURE_NAME = "Visitor Management";

// ─── Default RBAC matrix for the Visitor Management feature ──────────────────
// Added as the 10th entry alongside the existing 9 authorized features
// (Employee Management, RBAC, Attendance, Leave, Payroll, Booking, Asset,
// Utility, Knowledge Base) inside the shared role_workforce_permission table.
const visitorPermissionDefaults = [
  // role_code, can_read, can_write
  ["SA", true, true],   // Super Admin      - full control
  ["PA", true, true],   // Platform Admin   - full control
  ["HR", true, true],   // HR               - manages visitor policy & records
  ["SS", true, true],   // Security Staff   - checks visitors in / out at gate
  ["SM", true, true],   // Security Manager - full front-desk control
  ["BM", true, true],   // Branch Manager   - approves visitors for their branch
  ["CEO", true, false], // CEO              - read-only oversight
  ["DM", true, false],  // Department Mgr   - can view / approve own dept visitors
  ["EMP", true, false], // Employee         - can request visits for themselves as host
  ["MM", false, false], // Maintenance Mgr  - no access
  ["MS", false, false], // Maintenance Staff- no access
  ["IT", false, false], // IT               - no access
];

// ─── Auto-migrate: create all visitor tables + seed RBAC defaults ────────────
const ensureVisitorSchemaReady = async () => {
  // Reuse the same permission table the rest of the app already relies on
  await pool.query(`
    CREATE TABLE IF NOT EXISTS role_workforce_permission (
      permission_id SERIAL PRIMARY KEY,
      role_code VARCHAR(50) NOT NULL,
      feature_name VARCHAR(100) NOT NULL,
      can_read BOOLEAN DEFAULT true,
      can_write BOOLEAN DEFAULT false,
      UNIQUE(role_code, feature_name)
    );
  `);

  for (const [roleCode, canRead, canWrite] of visitorPermissionDefaults) {
    await pool.query(
      `INSERT INTO role_workforce_permission (role_code, feature_name, can_read, can_write)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [roleCode, FEATURE_NAME, canRead, canWrite]
    );
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS visitor (
      visitor_id SERIAL PRIMARY KEY,
      first_name VARCHAR(100) NOT NULL,
      last_name VARCHAR(100) DEFAULT '',
      phone VARCHAR(20) NOT NULL,
      email VARCHAR(150),
      company_name VARCHAR(150),
      id_proof_type VARCHAR(50),
      id_proof_number VARCHAR(100),
      photo_url TEXT,
      vehicle_number VARCHAR(50),
      purpose_of_visit TEXT,
      host_employee_id INTEGER REFERENCES employee(employee_id) ON DELETE SET NULL,
      branch_id INTEGER,
      building_id INTEGER,
      floor_id INTEGER,
      organisation_id INTEGER,
      expected_arrival TIMESTAMP,
      expected_departure TIMESTAMP,
      actual_check_in TIMESTAMP,
      actual_check_out TIMESTAMP,
      status VARCHAR(30) DEFAULT 'pending',
      entry_type VARCHAR(20) DEFAULT 'pre_registered',
      badge_number VARCHAR(50),
      approved_by INTEGER REFERENCES employee(employee_id) ON DELETE SET NULL,
      approved_at TIMESTAMP,
      rejection_reason TEXT,
      checked_in_by INTEGER REFERENCES employee(employee_id) ON DELETE SET NULL,
      checked_out_by INTEGER REFERENCES employee(employee_id) ON DELETE SET NULL,
      is_blacklisted BOOLEAN DEFAULT false,
      notes TEXT,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS visitor_log (
      log_id SERIAL PRIMARY KEY,
      visitor_id INTEGER REFERENCES visitor(visitor_id) ON DELETE CASCADE,
      action VARCHAR(30) NOT NULL,
      performed_by INTEGER,
      remarks TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS visitor_blacklist (
      blacklist_id SERIAL PRIMARY KEY,
      full_name VARCHAR(150) NOT NULL,
      phone VARCHAR(20),
      id_proof_number VARCHAR(100),
      reason TEXT,
      blacklisted_by INTEGER,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);
};

(async () => {
  try {
    await ensureVisitorSchemaReady();
    console.log("[visitor] Visitor Management schema ready & RBAC seeded (10th authorized feature).");
  } catch (e) {
    console.error("[visitor] Migration/seed skipped:", e.message);
  }
})();

// ─── Helpers ──────────────────────────────────────────────────────────────────
const generateBadgeNumber = () => {
  const stamp = Date.now().toString(36).toUpperCase().slice(-6);
  const rand = Math.floor(100 + Math.random() * 900);
  return `VIS-${stamp}-${rand}`;
};

const logVisitorEvent = async (visitorId, action, performedBy, remarks = null) => {
  try {
    await pool.query(
      `INSERT INTO visitor_log (visitor_id, action, performed_by, remarks) VALUES ($1, $2, $3, $4)`,
      [visitorId, action, performedBy || null, remarks]
    );
  } catch (err) {
    console.error("Failed to write visitor log:", err.message);
  }
};

const checkBlacklist = async ({ phone, id_proof_number }) => {
  const conditions = [];
  const params = [];
  if (phone) {
    params.push(phone);
    conditions.push(`phone = $${params.length}`);
  }
  if (id_proof_number) {
    params.push(id_proof_number);
    conditions.push(`id_proof_number = $${params.length}`);
  }
  if (conditions.length === 0) return false;

  const result = await pool.query(
    `SELECT 1 FROM visitor_blacklist WHERE ${conditions.join(" OR ")} LIMIT 1`,
    params
  );
  return result.rows.length > 0;
};

const notifyHost = (req, hostEmployeeId, event, payload) => {
  try {
    const io = req.app.get("socketio");
    const connectedUsers = req.app.get("connectedUsers");
    if (!io || !connectedUsers || !hostEmployeeId) return;
    const socketId = connectedUsers.get(String(hostEmployeeId));
    if (socketId) io.to(socketId).emit(event, payload);
  } catch (err) {
    console.error("Socket notification failed:", err.message);
  }
};

const broadcastToAll = (req, event, payload) => {
  try {
    const io = req.app.get("socketio");
    if (io) io.emit(event, payload);
  } catch (err) {
    console.error("Socket broadcast failed:", err.message);
  }
};

// ─── RBAC Middleware ──────────────────────────────────────────────────────────
const normalizeRoleCode = (value) => String(value || "").trim().toUpperCase();

const checkVisitorWritePermission = async (req, res, next) => {
  try {
    await ensureVisitorSchemaReady();
    const roleCode = normalizeRoleCode(req.headers["x-user-role"]);
    if (!roleCode) {
      return res.status(403).json({ error: "Forbidden: Missing user role header." });
    }

    const result = await pool.query(
      `SELECT can_write FROM role_workforce_permission
       WHERE UPPER(role_code) = $1 AND feature_name = $2 LIMIT 1`,
      [roleCode, FEATURE_NAME]
    );

    if (!result.rows.length || !result.rows[0].can_write) {
      return res.status(403).json({ error: "Forbidden: You do not have Visitor Management write access." });
    }

    next();
  } catch (err) {
    return res.status(500).json({ error: "Failed to verify visitor permission: " + err.message });
  }
};

const checkVisitorReadPermission = async (req, res, next) => {
  try {
    await ensureVisitorSchemaReady();
    const roleCode = normalizeRoleCode(req.headers["x-user-role"]);
    if (!roleCode) {
      return res.status(403).json({ error: "Forbidden: Missing user role header." });
    }

    const result = await pool.query(
      `SELECT can_read FROM role_workforce_permission
       WHERE UPPER(role_code) = $1 AND feature_name = $2 LIMIT 1`,
      [roleCode, FEATURE_NAME]
    );

    if (!result.rows.length || !result.rows[0].can_read) {
      return res.status(403).json({ error: "Forbidden: You do not have Visitor Management read access." });
    }

    next();
  } catch (err) {
    return res.status(500).json({ error: "Failed to verify visitor permission: " + err.message });
  }
};

const VISITOR_SELECT = `
  SELECT v.*,
         CONCAT(h.first_name, ' ', h.last_name) AS host_name,
         h.designation AS host_designation,
         d.department_name,
         bldg.building_name,
         f.floor_name,
         br.branch_name,
         CONCAT(ap.first_name, ' ', ap.last_name) AS approved_by_name,
         CONCAT(ci.first_name, ' ', ci.last_name) AS checked_in_by_name,
         CONCAT(co.first_name, ' ', co.last_name) AS checked_out_by_name
  FROM visitor v
  LEFT JOIN employee h ON v.host_employee_id = h.employee_id
  LEFT JOIN department d ON h.department_id = d.department_id
  LEFT JOIN building bldg ON v.building_id = bldg.building_id
  LEFT JOIN floor f ON v.floor_id = f.floor_id
  LEFT JOIN branch br ON v.branch_id = br.branch_id
  LEFT JOIN employee ap ON v.approved_by = ap.employee_id
  LEFT JOIN employee ci ON v.checked_in_by = ci.employee_id
  LEFT JOIN employee co ON v.checked_out_by = co.employee_id
`;

// ══════════════════════════════════════════════════════════════════════════
// GET /api/visitors/permissions/me - quick permission lookup for the frontend
// ══════════════════════════════════════════════════════════════════════════
router.get("/permissions/me", async (req, res) => {
  try {
    await ensureVisitorSchemaReady();
    const roleCode = normalizeRoleCode(req.headers["x-user-role"]);
    const result = await pool.query(
      `SELECT can_read, can_write FROM role_workforce_permission
       WHERE UPPER(role_code) = $1 AND feature_name = $2 LIMIT 1`,
      [roleCode, FEATURE_NAME]
    );
    if (!result.rows.length) {
      return res.json({ can_read: false, can_write: false });
    }
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch permissions: " + err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════
// GET /api/visitors/dashboard - live analytics for the visitor front desk
// ══════════════════════════════════════════════════════════════════════════
router.get("/dashboard", checkVisitorReadPermission, async (req, res) => {
  try {
    const orgId = req.headers["x-org-id"];
    const params = [];
    let orgFilter = "";
    if (orgId) {
      params.push(orgId);
      orgFilter = ` WHERE v.organisation_id = $${params.length}`;
    }

    const listResult = await pool.query(`${VISITOR_SELECT}${orgFilter} ORDER BY v.created_at DESC`, params);
    const visitors = listResult.rows;

    const today = new Date().toISOString().slice(0, 10);
    const isToday = (ts) => ts && new Date(ts).toISOString().slice(0, 10) === today;

    const stats = {
      total_today: visitors.filter((v) => isToday(v.expected_arrival) || isToday(v.actual_check_in)).length,
      currently_inside: visitors.filter((v) => v.status === "checked_in").length,
      pending_approval: visitors.filter((v) => v.status === "pending").length,
      checked_out_today: visitors.filter((v) => v.status === "checked_out" && isToday(v.actual_check_out)).length,
      total_visitors: visitors.length,
      blacklisted_flags: visitors.filter((v) => v.is_blacklisted).length,
    };

    const purposeCount = visitors.reduce((acc, v) => {
      const key = v.purpose_of_visit || "Other";
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});
    const by_purpose = Object.keys(purposeCount).map((key) => ({ purpose: key, count: purposeCount[key] }));

    const statusCount = visitors.reduce((acc, v) => {
      acc[v.status] = (acc[v.status] || 0) + 1;
      return acc;
    }, {});
    const by_status = Object.keys(statusCount).map((key) => ({ status: key, count: statusCount[key] }));

    res.json({
      stats,
      by_purpose,
      by_status,
      recent: visitors.slice(0, 10),
      currently_inside_list: visitors.filter((v) => v.status === "checked_in"),
      pending_list: visitors.filter((v) => v.status === "pending"),
    });
  } catch (err) {
    console.error("Error building visitor dashboard:", err);
    res.status(500).json({ error: "Failed to load visitor dashboard: " + err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════
// GET /api/visitors/blacklist - list blacklist entries
// ══════════════════════════════════════════════════════════════════════════
router.get("/blacklist", checkVisitorReadPermission, async (req, res) => {
  try {
    const result = await pool.query(`SELECT * FROM visitor_blacklist ORDER BY created_at DESC`);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch blacklist: " + err.message });
  }
});

// POST /api/visitors/blacklist - add a person to the blacklist
router.post("/blacklist", checkVisitorWritePermission, async (req, res) => {
  try {
    const { full_name, phone, id_proof_number, reason } = req.body;
    const blacklistedBy = req.headers["x-user-id"] || null;

    if (!full_name || (!phone && !id_proof_number)) {
      return res.status(400).json({ error: "full_name and at least one of phone / id_proof_number are required" });
    }

    const result = await pool.query(
      `INSERT INTO visitor_blacklist (full_name, phone, id_proof_number, reason, blacklisted_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [full_name, phone || null, id_proof_number || null, reason || null, blacklistedBy]
    );

    // Flag any existing visitor records that match
    await pool.query(
      `UPDATE visitor SET is_blacklisted = true
       WHERE (phone = $1 AND $1 IS NOT NULL) OR (id_proof_number = $2 AND $2 IS NOT NULL)`,
      [phone || null, id_proof_number || null]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Failed to add blacklist entry: " + err.message });
  }
});

// DELETE /api/visitors/blacklist/:id - remove a blacklist entry
router.delete("/blacklist/:id", checkVisitorWritePermission, async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      `DELETE FROM visitor_blacklist WHERE blacklist_id = $1 RETURNING blacklist_id`,
      [parseInt(id, 10)]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Blacklist entry not found" });
    }
    res.json({ message: "Blacklist entry removed successfully" });
  } catch (err) {
    res.status(500).json({ error: "Failed to remove blacklist entry: " + err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════
// GET /api/visitors - list all visitors (filterable)
// ══════════════════════════════════════════════════════════════════════════
router.get("/", checkVisitorReadPermission, async (req, res) => {
  try {
    const { status, host_employee_id, date, search } = req.query;
    const orgId = req.headers["x-org-id"];
    const roleCode = normalizeRoleCode(req.headers["x-user-role"]);

    const conditions = [];
    const params = [];

    if (orgId && roleCode !== "PA" && roleCode !== "SA") {
      params.push(orgId);
      conditions.push(`v.organisation_id = $${params.length}`);
    }
    if (status) {
      params.push(status);
      conditions.push(`v.status = $${params.length}`);
    }
    if (host_employee_id) {
      params.push(parseInt(host_employee_id, 10));
      conditions.push(`v.host_employee_id = $${params.length}`);
    }
    if (date) {
      params.push(date);
      conditions.push(`(v.expected_arrival::date = $${params.length}::date OR v.actual_check_in::date = $${params.length}::date)`);
    }
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(v.first_name ILIKE $${params.length} OR v.last_name ILIKE $${params.length} OR v.phone ILIKE $${params.length} OR v.company_name ILIKE $${params.length})`);
    }

    const whereClause = conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
    const result = await pool.query(`${VISITOR_SELECT}${whereClause} ORDER BY v.created_at DESC`, params);
    res.json(result.rows);
  } catch (err) {
    console.error("Error fetching visitors:", err);
    res.status(500).json({ error: "Failed to fetch visitors: " + err.message });
  }
});

// GET /api/visitors/:id - single visitor + full audit trail
router.get("/:id", checkVisitorReadPermission, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid visitor ID is required" });
    }

    const visitorResult = await pool.query(`${VISITOR_SELECT} WHERE v.visitor_id = $1`, [parseInt(id, 10)]);
    if (visitorResult.rows.length === 0) {
      return res.status(404).json({ error: "Visitor not found" });
    }

    const logsResult = await pool.query(
      `SELECT vl.*, CONCAT(e.first_name, ' ', e.last_name) AS performed_by_name
       FROM visitor_log vl
       LEFT JOIN employee e ON vl.performed_by = e.employee_id
       WHERE vl.visitor_id = $1
       ORDER BY vl.created_at ASC`,
      [parseInt(id, 10)]
    );

    res.json({ ...visitorResult.rows[0], logs: logsResult.rows });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch visitor: " + err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════
// POST /api/visitors/pre-register - schedule an upcoming visit (status: pending)
// ══════════════════════════════════════════════════════════════════════════
router.post("/pre-register", checkVisitorWritePermission, async (req, res) => {
  try {
    const {
      first_name, last_name, phone, email, company_name,
      id_proof_type, id_proof_number, photo_url, vehicle_number,
      purpose_of_visit, host_employee_id, branch_id, building_id, floor_id,
      expected_arrival, expected_departure, notes,
    } = req.body;

    if (!first_name || !phone || !host_employee_id || !expected_arrival) {
      return res.status(400).json({
        error: "first_name, phone, host_employee_id and expected_arrival are required",
      });
    }

    const orgId = req.headers["x-org-id"] || null;
    const isBlacklisted = await checkBlacklist({ phone, id_proof_number });

    const result = await pool.query(
      `INSERT INTO visitor (
        first_name, last_name, phone, email, company_name, id_proof_type, id_proof_number,
        photo_url, vehicle_number, purpose_of_visit, host_employee_id, branch_id, building_id,
        floor_id, organisation_id, expected_arrival, expected_departure, notes, status,
        entry_type, is_blacklisted
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'pending','pre_registered',$19)
      RETURNING *`,
      [
        first_name, last_name || "", phone, email || null, company_name || null,
        id_proof_type || null, id_proof_number || null, photo_url || null, vehicle_number || null,
        purpose_of_visit || null, parseInt(host_employee_id, 10), branch_id || null, building_id || null,
        floor_id || null, orgId, expected_arrival, expected_departure || null, notes || null, isBlacklisted,
      ]
    );

    const visitor = result.rows[0];
    await logVisitorEvent(visitor.visitor_id, "created", req.headers["x-user-id"], "Visitor pre-registered");

    notifyHost(req, host_employee_id, "visitor_approval_requested", visitor);
    broadcastToAll(req, "visitor_pending_update", { visitor_id: visitor.visitor_id, status: "pending" });

    res.status(201).json({
      ...visitor,
      warning: isBlacklisted ? "This visitor matches an entry on the blacklist." : undefined,
    });
  } catch (err) {
    console.error("Error pre-registering visitor:", err);
    res.status(500).json({ error: "Failed to pre-register visitor: " + err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════
// POST /api/visitors/walk-in - immediate, unscheduled arrival (checked in on the spot)
// ══════════════════════════════════════════════════════════════════════════
router.post("/walk-in", checkVisitorWritePermission, async (req, res) => {
  try {
    const {
      first_name, last_name, phone, email, company_name,
      id_proof_type, id_proof_number, photo_url, vehicle_number,
      purpose_of_visit, host_employee_id, branch_id, building_id, floor_id, notes,
    } = req.body;

    if (!first_name || !phone || !host_employee_id) {
      return res.status(400).json({ error: "first_name, phone and host_employee_id are required" });
    }

    const orgId = req.headers["x-org-id"] || null;
    const checkedInBy = req.headers["x-user-id"] || null;
    const isBlacklisted = await checkBlacklist({ phone, id_proof_number });
    const badgeNumber = generateBadgeNumber();

    const result = await pool.query(
      `INSERT INTO visitor (
        first_name, last_name, phone, email, company_name, id_proof_type, id_proof_number,
        photo_url, vehicle_number, purpose_of_visit, host_employee_id, branch_id, building_id,
        floor_id, organisation_id, expected_arrival, actual_check_in, notes, status,
        entry_type, badge_number, checked_in_by, is_blacklisted
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW(),NOW(),$16,'checked_in','walk_in',$17,$18,$19)
      RETURNING *`,
      [
        first_name, last_name || "", phone, email || null, company_name || null,
        id_proof_type || null, id_proof_number || null, photo_url || null, vehicle_number || null,
        purpose_of_visit || null, parseInt(host_employee_id, 10), branch_id || null, building_id || null,
        floor_id || null, orgId, notes || null, badgeNumber,
        checkedInBy ? parseInt(checkedInBy, 10) : null, isBlacklisted,
      ]
    );

    const visitor = result.rows[0];
    await logVisitorEvent(visitor.visitor_id, "checked_in", checkedInBy, "Walk-in visitor checked in directly at the gate");

    notifyHost(req, host_employee_id, "visitor_arrived", visitor);

    res.status(201).json({
      ...visitor,
      warning: isBlacklisted ? "Warning: this visitor matches an entry on the blacklist." : undefined,
    });
  } catch (err) {
    console.error("Error registering walk-in visitor:", err);
    res.status(500).json({ error: "Failed to register walk-in visitor: " + err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════
// PUT /api/visitors/:id - edit a pre-registered visitor (before check-in)
// ══════════════════════════════════════════════════════════════════════════
router.put("/:id", checkVisitorWritePermission, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid visitor ID is required" });
    }

    const existing = await pool.query(`SELECT status FROM visitor WHERE visitor_id = $1`, [parseInt(id, 10)]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Visitor not found" });
    }
    if (["checked_in", "checked_out", "cancelled"].includes(existing.rows[0].status)) {
      return res.status(409).json({ error: `Cannot edit a visitor that is already ${existing.rows[0].status}` });
    }

    const {
      first_name, last_name, phone, email, company_name, id_proof_type, id_proof_number,
      photo_url, vehicle_number, purpose_of_visit, host_employee_id, branch_id, building_id,
      floor_id, expected_arrival, expected_departure, notes,
    } = req.body;

    const result = await pool.query(
      `UPDATE visitor SET
        first_name = COALESCE($1, first_name),
        last_name = COALESCE($2, last_name),
        phone = COALESCE($3, phone),
        email = COALESCE($4, email),
        company_name = COALESCE($5, company_name),
        id_proof_type = COALESCE($6, id_proof_type),
        id_proof_number = COALESCE($7, id_proof_number),
        photo_url = COALESCE($8, photo_url),
        vehicle_number = COALESCE($9, vehicle_number),
        purpose_of_visit = COALESCE($10, purpose_of_visit),
        host_employee_id = COALESCE($11, host_employee_id),
        branch_id = COALESCE($12, branch_id),
        building_id = COALESCE($13, building_id),
        floor_id = COALESCE($14, floor_id),
        expected_arrival = COALESCE($15, expected_arrival),
        expected_departure = COALESCE($16, expected_departure),
        notes = COALESCE($17, notes),
        updated_at = NOW()
       WHERE visitor_id = $18
       RETURNING *`,
      [
        first_name, last_name, phone, email, company_name, id_proof_type, id_proof_number,
        photo_url, vehicle_number, purpose_of_visit,
        host_employee_id ? parseInt(host_employee_id, 10) : null,
        branch_id, building_id, floor_id, expected_arrival, expected_departure, notes,
        parseInt(id, 10),
      ]
    );

    await logVisitorEvent(parseInt(id, 10), "updated", req.headers["x-user-id"], "Visitor details edited");
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Failed to update visitor: " + err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════
// PUT /api/visitors/:id/approve - host / manager approves a pending visit
// ══════════════════════════════════════════════════════════════════════════
router.put("/:id/approve", checkVisitorWritePermission, async (req, res) => {
  try {
    const { id } = req.params;
    const approverId = req.headers["x-user-id"];

    const existing = await pool.query(`SELECT * FROM visitor WHERE visitor_id = $1`, [parseInt(id, 10)]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Visitor not found" });
    }
    if (existing.rows[0].status !== "pending") {
      return res.status(409).json({ error: `Visitor is already ${existing.rows[0].status}, cannot approve.` });
    }

    const result = await pool.query(
      `UPDATE visitor SET status = 'approved', approved_by = $1, approved_at = NOW(), updated_at = NOW()
       WHERE visitor_id = $2 RETURNING *`,
      [approverId ? parseInt(approverId, 10) : null, parseInt(id, 10)]
    );

    const visitor = result.rows[0];
    await logVisitorEvent(visitor.visitor_id, "approved", approverId, "Visit approved");
    broadcastToAll(req, "visitor_approved", visitor);

    res.json(visitor);
  } catch (err) {
    res.status(500).json({ error: "Failed to approve visitor: " + err.message });
  }
});

// PUT /api/visitors/:id/reject - host / manager rejects a pending visit
router.put("/:id/reject", checkVisitorWritePermission, async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;
    const approverId = req.headers["x-user-id"];

    if (!reason) {
      return res.status(400).json({ error: "A rejection reason is required" });
    }

    const existing = await pool.query(`SELECT * FROM visitor WHERE visitor_id = $1`, [parseInt(id, 10)]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Visitor not found" });
    }
    if (existing.rows[0].status !== "pending") {
      return res.status(409).json({ error: `Visitor is already ${existing.rows[0].status}, cannot reject.` });
    }

    const result = await pool.query(
      `UPDATE visitor SET status = 'rejected', approved_by = $1, approved_at = NOW(),
       rejection_reason = $2, updated_at = NOW()
       WHERE visitor_id = $3 RETURNING *`,
      [approverId ? parseInt(approverId, 10) : null, reason, parseInt(id, 10)]
    );

    const visitor = result.rows[0];
    await logVisitorEvent(visitor.visitor_id, "rejected", approverId, reason);
    broadcastToAll(req, "visitor_rejected", visitor);

    res.json(visitor);
  } catch (err) {
    res.status(500).json({ error: "Failed to reject visitor: " + err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════
// POST /api/visitors/:id/check-in - security marks visitor as physically inside
// ══════════════════════════════════════════════════════════════════════════
router.post("/:id/check-in", checkVisitorWritePermission, async (req, res) => {
  try {
    const { id } = req.params;
    const checkedInBy = req.headers["x-user-id"];

    const existing = await pool.query(`SELECT * FROM visitor WHERE visitor_id = $1`, [parseInt(id, 10)]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Visitor not found" });
    }
    const visitorRow = existing.rows[0];
    if (!["approved", "pending"].includes(visitorRow.status)) {
      return res.status(409).json({ error: `Cannot check in a visitor with status '${visitorRow.status}'.` });
    }

    const badgeNumber = visitorRow.badge_number || generateBadgeNumber();

    const result = await pool.query(
      `UPDATE visitor SET status = 'checked_in', actual_check_in = NOW(), badge_number = $1,
       checked_in_by = $2, updated_at = NOW()
       WHERE visitor_id = $3 RETURNING *`,
      [badgeNumber, checkedInBy ? parseInt(checkedInBy, 10) : null, parseInt(id, 10)]
    );

    const visitor = result.rows[0];
    await logVisitorEvent(visitor.visitor_id, "checked_in", checkedInBy, `Badge ${badgeNumber} issued`);
    notifyHost(req, visitor.host_employee_id, "visitor_arrived", visitor);

    res.json({
      ...visitor,
      warning: visitor.is_blacklisted ? "Warning: this visitor is on the blacklist." : undefined,
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to check in visitor: " + err.message });
  }
});

// POST /api/visitors/:id/check-out - security marks visitor as having left
router.post("/:id/check-out", checkVisitorWritePermission, async (req, res) => {
  try {
    const { id } = req.params;
    const checkedOutBy = req.headers["x-user-id"];

    const existing = await pool.query(`SELECT * FROM visitor WHERE visitor_id = $1`, [parseInt(id, 10)]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Visitor not found" });
    }
    if (existing.rows[0].status !== "checked_in") {
      return res.status(409).json({ error: "Visitor is not currently checked in." });
    }

    const result = await pool.query(
      `UPDATE visitor SET status = 'checked_out', actual_check_out = NOW(),
       checked_out_by = $1, updated_at = NOW()
       WHERE visitor_id = $2 RETURNING *`,
      [checkedOutBy ? parseInt(checkedOutBy, 10) : null, parseInt(id, 10)]
    );

    const visitor = result.rows[0];
    await logVisitorEvent(visitor.visitor_id, "checked_out", checkedOutBy, "Visitor checked out");
    notifyHost(req, visitor.host_employee_id, "visitor_departed", visitor);

    res.json(visitor);
  } catch (err) {
    res.status(500).json({ error: "Failed to check out visitor: " + err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════
// DELETE /api/visitors/:id - cancel a visit (pending/approved only)
// ══════════════════════════════════════════════════════════════════════════
router.delete("/:id", checkVisitorWritePermission, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid visitor ID is required" });
    }

    const existing = await pool.query(`SELECT status FROM visitor WHERE visitor_id = $1`, [parseInt(id, 10)]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Visitor not found" });
    }
    if (["checked_in", "checked_out"].includes(existing.rows[0].status)) {
      return res.status(409).json({ error: "Cannot cancel a visit that is already checked in or checked out." });
    }

    const result = await pool.query(
      `UPDATE visitor SET status = 'cancelled', updated_at = NOW() WHERE visitor_id = $1 RETURNING visitor_id`,
      [parseInt(id, 10)]
    );

    await logVisitorEvent(parseInt(id, 10), "cancelled", req.headers["x-user-id"], "Visit cancelled");
    res.json({ message: "Visit cancelled successfully", visitor_id: result.rows[0].visitor_id });
  } catch (err) {
    res.status(500).json({ error: "Failed to cancel visitor: " + err.message });
  }
});

// GET /api/visitors/:id/logs - full audit trail for a single visitor
router.get("/:id/logs", checkVisitorReadPermission, async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      `SELECT vl.*, CONCAT(e.first_name, ' ', e.last_name) AS performed_by_name
       FROM visitor_log vl
       LEFT JOIN employee e ON vl.performed_by = e.employee_id
       WHERE vl.visitor_id = $1
       ORDER BY vl.created_at ASC`,
      [parseInt(id, 10)]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch visitor logs: " + err.message });
  }
});

module.exports = router;
