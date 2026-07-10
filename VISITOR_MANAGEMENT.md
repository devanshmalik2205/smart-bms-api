# Visitor Management System (10th Authorized Feature)

This module adds a complete **Visitor Management System** to the Smart BMS
backend, built to match how the rest of this codebase actually works:

- Tables live in your real **Neon database**, defined by a proper SQL
  migration — nothing is auto-created in JavaScript.
- `routes/visitor.js` only **queries existing tables**, exactly like
  `routes/booking.js`, `routes/asset.js`, and `routes/employees.js` already do.
- `routes/roles.js` is **not modified at all**. RBAC defaults for the new
  feature are inserted directly into the existing `role_workforce_permission`
  table by the SQL migration.
- `server.js` only gets the same two lines every other feature already
  needs (one `require`, one `app.use`) — nothing else in it changes.

## Files in this module

| File | Purpose |
|---|---|
| `db/visitor_migration.sql` | **Run this once against your Neon database first.** Creates `visitor`, `visitor_log`, `visitor_blacklist`, their foreign keys, and seeds RBAC defaults for the "Visitor Management" feature. |
| `routes/visitor.js` | All visitor management endpoints. Assumes the migration above has already been run. |
| `server.js` | Two lines added: imports and mounts `routes/visitor.js` at `/api/visitors`. |

`routes/roles.js` is listed here only to confirm it is **unchanged** —
no diff, no edits.

## Setup — run this before deploying

1. Open the Neon SQL editor for your project's database (the same one your
   `Backup.sql` dump came from), or connect via `psql`.
2. Run the contents of `db/visitor_migration.sql`.
3. Verify it worked:
   ```sql
   SELECT table_name FROM information_schema.tables
   WHERE table_name IN ('visitor', 'visitor_log', 'visitor_blacklist');

   SELECT * FROM role_workforce_permission WHERE feature_name = 'Visitor Management';
   ```
   You should see 3 tables and 12 permission rows (one per role).
4. Deploy the code as normal (`routes/visitor.js` + the two lines in
   `server.js`). No new npm dependencies are required.

## Feature list (now 10 total)

Your Neon dump currently has 5 features seeded in `role_workforce_permission`
(Employee Management, RBAC, Attendance, Leave, Payroll). The migration adds
a 6th row-set there for **`Visitor Management`** — matching the same table,
same pattern, no schema changes needed. (Your frontend's "9 features" list
is a separate, frontend-side concept — see the note at the bottom of this
file.)

Default access per role, seeded by the migration:

| Role | Read | Write |
|---|---|---|
| SA (Super Admin) | ✅ | ✅ |
| PA (Platform Admin) | ✅ | ✅ |
| HR | ✅ | ✅ |
| SS (Security Staff) | ✅ | ✅ |
| SM (Security Manager) | ✅ | ✅ |
| BM (Branch Manager) | ✅ | ✅ |
| CEO | ✅ | ❌ |
| DM (Department Manager) | ✅ | ❌ |
| EMP (Employee) | ✅ | ❌ |
| MM / MS / IT | ❌ | ❌ |

Admins can change any of these at runtime from the existing RBAC screen —
`Visitor Management` just shows up as another row/feature there.

## Headers expected (same convention as the rest of the API)

- `x-user-id` — logged-in employee id (used for approvals / check-in / check-out / audit log)
- `x-user-role` — role code, e.g. `SS`, `HR`, `SA` (used for RBAC checks)
- `x-org-id` — organisation id (used to scope visitor lists per tenant, via the employee → department → branch → organisation chain — same as `routes/employees.js`)

## Endpoints

### Visitors
| Method | Path | Description |
|---|---|---|
| GET | `/api/visitors` | List visitors — filters: `status`, `host_employee_id`, `date`, `search` |
| GET | `/api/visitors/:id` | Single visitor + full audit trail |
| POST | `/api/visitors/pre-register` | Schedule an upcoming visit (`status: pending`) |
| POST | `/api/visitors/walk-in` | Register + immediately check in a walk-in visitor |
| PUT | `/api/visitors/:id` | Edit a visitor before check-in |
| PUT | `/api/visitors/:id/approve` | Host/manager approves a pending visit |
| PUT | `/api/visitors/:id/reject` | Host/manager rejects a pending visit (`reason` required) |
| POST | `/api/visitors/:id/check-in` | Security checks the visitor in, issues a badge number |
| POST | `/api/visitors/:id/check-out` | Security checks the visitor out |
| DELETE | `/api/visitors/:id` | Cancel a pending/approved visit |
| GET | `/api/visitors/:id/logs` | Full audit trail for one visitor |

### Dashboard & Blacklist
| Method | Path | Description |
|---|---|---|
| GET | `/api/visitors/dashboard` | Live stats: currently inside, pending approvals, today's totals, by purpose/status breakdowns |
| GET | `/api/visitors/blacklist` | List blacklist entries |
| POST | `/api/visitors/blacklist` | Add a person to the blacklist (auto-flags any matching existing visitor records) |
| DELETE | `/api/visitors/blacklist/:id` | Remove a blacklist entry |
| GET | `/api/visitors/permissions/me` | Returns `{ can_read, can_write }` for the calling role — for the frontend to show/hide buttons |

## Workflow

1. **Pre-registration** — host or reception schedules a visit ahead of time. Status starts `pending`.
2. **Approval** — host or admin/manager approves or rejects. Host gets a real-time Socket.IO notification.
3. **Check-in** — security checks the visitor in at the gate. A badge number is generated automatically, host is notified in real time.
4. **Check-out** — security marks the visitor as departed; host is notified.
5. **Walk-ins** — for unscheduled visitors, `/walk-in` creates and checks them in within a single call.
6. **Blacklist screening** — every pre-registration and walk-in is checked against `visitor_blacklist` by phone and/or ID proof number. A match sets `is_blacklisted = true` and returns a `warning` field, without blocking the action outright — final call stays with the security team.

## Socket.IO events emitted

| Event | Sent to | When |
|---|---|---|
| `visitor_approval_requested` | host employee | on pre-registration |
| `visitor_pending_update` | broadcast | on pre-registration |
| `visitor_approved` | broadcast | on approval |
| `visitor_rejected` | broadcast | on rejection |
| `visitor_arrived` | host employee | on check-in (incl. walk-ins) |
| `visitor_departed` | host employee | on check-out |

These reuse the same `connectedUsers` map / `socketio` instance that
`routes/message.js` and `server.js` already set up.

## Note on "9 features" vs. this backend

Your Neon database currently only has **5** feature rows in
`role_workforce_permission` (Employee, RBAC, Attendance, Leave, Payroll).
The "9 features" / sidebar module list lives in the **frontend** repo, which
was not included in the backend zip this module was built from. The frontend
UI for Visitor Management (the 10th tile/page) needs to be built separately,
in that frontend codebase, calling the endpoints above.
