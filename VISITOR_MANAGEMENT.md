# Visitor Management System (10th Authorized Feature)

This module adds a complete **Visitor Management System** to the Smart BMS
backend, following the exact same conventions already used across the
codebase (self-migrating tables, `pool.query` with parameterized SQL,
header-based auth context, Socket.IO real-time push).

## What was added

| File | Purpose |
|---|---|
| `routes/visitor.js` | All visitor management endpoints + RBAC + Socket.IO events |
| `db/visitor_schema.sql` | Reference copy of the auto-created schema (documentation only) |
| `server.js` | Mounts the new route at `/api/visitors` |
| `routes/roles.js` | `Visitor Management` added to the auto-seed list for newly created roles |

No manual migration is required — the three tables (`visitor`, `visitor_log`,
`visitor_blacklist`) and the RBAC defaults are created automatically the
first time the server boots, exactly like the existing `roles.js` module
does for `role_workforce_permission`.

## Feature list (now 10 total)

The existing 9 authorized/permission-controlled features (Employee
Management, RBAC, Attendance, Leave, Payroll, and the others wired through
`role_workforce_permission`) are joined by a 10th:

**`Visitor Management`**

Default access per role:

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
`Visitor Management` just shows up as another row/feature there, no frontend
change required for the permission matrix itself.

## Headers expected (same convention as the rest of the API)

- `x-user-id` — logged-in employee id (used for approvals / check-in / check-out / audit log)
- `x-user-role` — role code, e.g. `SS`, `HR`, `SA` (used for RBAC checks)
- `x-org-id` — organisation id (used to scope visitor lists per tenant)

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
| GET | `/api/visitors/permissions/me` | Returns `{ can_read, can_write }` for the calling role — handy for the frontend to show/hide buttons |

## Workflow

1. **Pre-registration** — an employee (the host) or reception schedules a
   visit ahead of time. Status starts as `pending`.
2. **Approval** — the host, or an admin/manager role, approves or rejects
   it. The host gets a real-time Socket.IO notification either way
   (`visitor_approval_requested` is emitted immediately on pre-registration
   too, so hosts see the request live).
3. **Check-in** — security scans/enters the visitor at the gate. A badge
   number is generated automatically, and the host is notified
   (`visitor_arrived`) in real time.
4. **Check-out** — security marks the visitor as departed
   (`visitor_departed` notification to host).
5. **Walk-ins** — for visitors who show up without pre-registration,
   `/walk-in` creates and checks them in within a single call.
6. **Blacklist screening** — every pre-registration and walk-in is checked
   against `visitor_blacklist` by phone number and/or ID proof number. A
   match sets `is_blacklisted = true` and returns a `warning` field in the
   API response so the UI can flag it to the security desk, without
   blocking the action outright (final call stays with the security team).

## Socket.IO events emitted

| Event | Sent to | When |
|---|---|---|
| `visitor_approval_requested` | host employee | on pre-registration |
| `visitor_pending_update` | broadcast | on pre-registration |
| `visitor_approved` | broadcast | on approval |
| `visitor_rejected` | broadcast | on rejection |
| `visitor_arrived` | host employee | on check-in (incl. walk-ins) |
| `visitor_departed` | host employee | on check-out |

These reuse the exact same `connectedUsers` map / `socketio` instance that
`routes/message.js` and `server.js` already set up — no new socket wiring
needed on the server side.

## Suggested next steps for the frontend team

- Add a "Visitor Management" tile to the dashboard/sidebar, gated by
  `GET /api/visitors/permissions/me`.
- A front-desk view for security (`SS`/`SM`) driven by
  `GET /api/visitors?status=pending` (approvals queue) and
  `GET /api/visitors?status=approved` (arrivals expected today).
- A "Currently Inside" board from `GET /api/visitors/dashboard` →
  `currently_inside_list`.
- Listen for `visitor_arrived` / `visitor_approval_requested` on the socket
  client to pop live toast notifications for hosts.
