-- ─────────────────────────────────────────────────────────────────────────────
-- Visitor Management System — reference schema
-- NOTE: These tables are created automatically at server boot by
-- routes/visitor.js (same self-migrating pattern as routes/roles.js).
-- This file is provided purely for documentation / manual DB review —
-- you do NOT need to run it by hand.
-- ─────────────────────────────────────────────────────────────────────────────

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
  status VARCHAR(30) DEFAULT 'pending',        -- pending | approved | rejected | checked_in | checked_out | cancelled
  entry_type VARCHAR(20) DEFAULT 'pre_registered', -- pre_registered | walk_in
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

CREATE TABLE IF NOT EXISTS visitor_log (
  log_id SERIAL PRIMARY KEY,
  visitor_id INTEGER REFERENCES visitor(visitor_id) ON DELETE CASCADE,
  action VARCHAR(30) NOT NULL,   -- created | updated | approved | rejected | checked_in | checked_out | cancelled
  performed_by INTEGER,
  remarks TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS visitor_blacklist (
  blacklist_id SERIAL PRIMARY KEY,
  full_name VARCHAR(150) NOT NULL,
  phone VARCHAR(20),
  id_proof_number VARCHAR(100),
  reason TEXT,
  blacklisted_by INTEGER,
  created_at TIMESTAMP DEFAULT NOW()
);

-- RBAC: "Visitor Management" is added to the existing shared table
-- role_workforce_permission as the 10th authorized feature.
-- Defaults seeded automatically (see routes/visitor.js):
--   SA  -> read+write   PA -> read+write   HR -> read+write
--   SS  -> read+write   SM -> read+write   BM -> read+write
--   CEO -> read only    DM -> read only    EMP -> read only
--   MM / MS / IT -> no access
