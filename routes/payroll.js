const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

// Helper: round floating point to 2 decimal places safely against precision issues (Bug #34)
const round2 = (num) => Math.round((Number(num || 0) + Number.EPSILON) * 100) / 100;

const parseNum = (val, allowNegative = false) => {
  const parsed = parseFloat(String(val || "0").replace(/[^0-9.-]/g, ""));
  const res = isNaN(parsed) ? 0 : parsed;
  return allowNegative ? round2(res) : round2(Math.max(0, res));
};

const monthMap = {
  january: "01", february: "02", march: "03", april: "04", may: "05", june: "06",
  july: "07", august: "08", september: "09", october: "10", november: "11", december: "12"
};

// Bug #36: Month (1-12) and Year (2000-2100) validation and normalization
const getMonthDate = (mVal) => {
  const now = new Date();
  if (!mVal) return `${now.getFullYear()}-01-01`;
  const str = String(mVal).trim().toLowerCase();
  if (monthMap[str]) {
    return `${now.getFullYear()}-${monthMap[str]}-01`;
  }
  if (/^\d{1,2}$/.test(str)) {
    const mNum = parseInt(str, 10);
    if (mNum >= 1 && mNum <= 12) {
      return `${now.getFullYear()}-${String(mNum).padStart(2, "0")}-01`;
    }
    throw new Error("Month must be 1-12");
  }
  if (/^\d{4}-\d{2}$/.test(str)) {
    const [y, m] = str.split("-").map(Number);
    if (y < 2000 || y > 2100 || m < 1 || m > 12) {
      throw new Error("Year must be 2000-2100 and Month must be 1-12");
    }
    return `${str}-01`;
  }
  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    if (y < 2000 || y > 2100 || m < 1 || m > 12) {
      throw new Error("Year must be 2000-2100 and Month must be 1-12");
    }
    return d.toISOString().slice(0, 10);
  }
  return `${now.getFullYear()}-01-01`;
};

// ─── Auto-migrate schema: status, timestamps ──────────────────────────────────
(async () => {
  try {
    await pool.query(`
      ALTER TABLE payroll
        ADD COLUMN IF NOT EXISTS status VARCHAR(50) DEFAULT 'pending',
        ADD COLUMN IF NOT EXISTS paid_at TIMESTAMP,
        ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
    `);
  } catch (e) {
    console.error("[payroll] Migration skipped:", e.message);
  }
})();

// ─── Security Middleware: Payroll Admin Check ─────────────────────────────────
const checkPayrollAdmin = (req, res, next) => {
  const roleCode = req.headers['x-user-role'];
  if (!roleCode || ['EMP', 'MS', 'SS'].includes(roleCode)) {
    return res.status(403).json({ error: 'Forbidden: You do not have permission to modify payroll records.' });
  }
  next();
};

// Bug #38: GET /api/payroll/export CSV with special character escaping & tenant isolation
router.get("/export", checkPayrollAdmin, async (req, res) => {
  const orgId = req.headers['x-org-id'];
  const roleCode = req.headers['x-user-role'];
  try {
    let query = `
      SELECT p.*, COALESCE(e.first_name || ' ' || e.last_name, 'Employee #' || p.employee_id) as employee_name 
      FROM payroll p 
      LEFT JOIN employee e ON p.employee_id = e.employee_id 
      LEFT JOIN department d ON e.department_id = d.department_id
      LEFT JOIN branch b ON d.branch_id = b.branch_id
    `;
    const params = [];
    const whereClauses = [];
    if (roleCode !== 'PA' && orgId) {
      params.push(orgId);
      whereClauses.push(`(b.organisation_id = $${params.length} OR b.organisation_id IS NULL)`);
    }
    if (whereClauses.length > 0) {
      query += ` WHERE ` + whereClauses.join(' AND ');
    }
    query += ` ORDER BY p.payroll_id DESC`;

    const result = await pool.query(query, params);
    
    const escapeCsv = (val) => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    let csv = 'Payroll ID,Employee ID,Employee Name,Month,Basic Salary,Bonus,Deductions,Net Salary,Status,Paid At\n';
    for (const row of result.rows) {
      csv += [
        escapeCsv(row.payroll_id),
        escapeCsv(row.employee_id),
        escapeCsv(row.employee_name),
        escapeCsv(row.month ? new Date(row.month).toISOString().slice(0, 10) : ""),
        escapeCsv(round2(row.basic_salary)),
        escapeCsv(round2(row.bonus)),
        escapeCsv(round2(row.deductions)),
        escapeCsv(round2(row.net_salary)),
        escapeCsv(row.status || 'pending'),
        escapeCsv(row.paid_at ? new Date(row.paid_at).toISOString() : ""),
      ].join(',') + '\n';
    }

    res.header('Content-Type', 'text/csv');
    res.header('Content-Disposition', 'attachment; filename="payroll_export.csv"');
    res.send(csv);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to export payroll CSV: " + err.message });
  }
});

// ─── GET all (Filtered by Tenant Isolation & Employee Ownership) ──────────────
router.get("/", async (req, res) => {
  const roleCode = req.headers['x-user-role'];
  const orgId = req.headers['x-org-id'];
  const currentUserId = req.headers['x-user-id'];
  try {
    let query = `
      SELECT p.*, COALESCE(e.first_name || ' ' || e.last_name, 'Employee #' || p.employee_id) as employee_name 
      FROM payroll p 
      LEFT JOIN employee e ON p.employee_id = e.employee_id 
      LEFT JOIN department d ON e.department_id = d.department_id
      LEFT JOIN branch b ON d.branch_id = b.branch_id
    `;
    const params = [];
    const whereClauses = [];
    if (roleCode === 'EMP' && currentUserId) {
      params.push(currentUserId);
      whereClauses.push(`p.employee_id = $${params.length}`);
    } else if (roleCode !== 'PA' && orgId) {
      params.push(orgId);
      whereClauses.push(`(b.organisation_id = $${params.length} OR b.organisation_id IS NULL)`);
    }
    if (whereClauses.length > 0) {
      query += ` WHERE ` + whereClauses.join(' AND ');
    }
    query += ` ORDER BY p.payroll_id DESC`;

    const result = await pool.query(query, params);
    
    const formatted = result.rows.map(row => {
      const d = new Date(row.month || new Date());
      const monthName = isNaN(d.getTime()) ? "January" : d.toLocaleString("en-US", { month: "long", timeZone: "UTC" });
      const basic = round2(row.basic_salary);
      const bonus = round2(row.bonus);
      const ded = round2(row.deductions);
      const net = round2(row.net_salary);

      return {
        ...row,
        month: monthName,
        basic_salary: `₹${basic.toLocaleString("en-IN")}`,
        bonus: `+₹${bonus.toLocaleString("en-IN")}`,
        deductions: `-₹${ded.toLocaleString("en-IN")}`,
        net_pay: `₹${net.toLocaleString("en-IN")}`,
        net_salary: `₹${net.toLocaleString("en-IN")}`,
        status: row.status || 'pending',
      };
    });

    res.json(formatted);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch data: " + err.message });
  }
});

const isGeneratedColumnError = (err) =>
  err && (err.code === '428C9' || (err.message && (err.message.includes('non-DEFAULT value') || err.message.includes('GENERATED ALWAYS'))));

// Bug #35 & #31 & #32: POST /api/payroll/generate with duplicate check, safe per-day rate & deduction capping
router.post("/generate", checkPayrollAdmin, async (req, res) => {
  try {
    const { employee_id, month, working_days, unpaid_leave_days, bonus, overwrite } = req.body;
    if (!employee_id || isNaN(parseInt(employee_id, 10))) {
      return res.status(400).json({ error: "Valid employee_id is required" });
    }
    const empId = parseInt(employee_id, 10);
    let mDate;
    try { mDate = getMonthDate(month); } catch (e) { return res.status(400).json({ error: e.message }); }

    // Check duplicate
    const existing = await pool.query("SELECT payroll_id FROM payroll WHERE employee_id = $1 AND month = $2", [empId, mDate]);
    if (existing.rows.length > 0 && !overwrite) {
      return res.status(409).json({ error: "Conflict: Payroll record already exists for this employee and month. Set overwrite=true to update." });
    }

    // Fetch employee salary
    const empRes = await pool.query("SELECT base_salary FROM employee WHERE employee_id = $1", [empId]);
    if (empRes.rows.length === 0) {
      return res.status(404).json({ error: "Employee not found" });
    }
    const basic = round2(empRes.rows[0].base_salary || 0);
    
    // Bug #31: Division by zero safety
    const totalDays = Math.max(1, parseNum(working_days || 30));
    const perDayRate = round2(basic / totalDays);

    const unpaidDays = Math.max(0, parseNum(unpaid_leave_days));
    // Bug #32: Unpaid leave deductions capped at total base salary
    const ded = round2(Math.min(basic, unpaidDays * perDayRate));
    const bon = parseNum(bonus, false);
    const net = round2(Math.max(0, basic + bon - ded));

    let ins;
    if (existing.rows.length > 0 && overwrite) {
      const pId = existing.rows[0].payroll_id;
      try {
        ins = await pool.query(
          "UPDATE payroll SET basic_salary = $1, bonus = $2, deductions = $3, net_salary = $4, updated_at = CURRENT_TIMESTAMP WHERE payroll_id = $5 RETURNING *",
          [basic, bon, ded, net, pId]
        );
      } catch (dbErr) {
        if (isGeneratedColumnError(dbErr)) {
          ins = await pool.query(
            "UPDATE payroll SET basic_salary = $1, bonus = $2, deductions = $3, updated_at = CURRENT_TIMESTAMP WHERE payroll_id = $4 RETURNING *",
            [basic, bon, ded, pId]
          );
        } else { throw dbErr; }
      }
      return res.status(200).json(ins.rows[0]);
    }

    try {
      ins = await pool.query(
        "INSERT INTO payroll (employee_id, month, basic_salary, bonus, deductions, net_salary, status) VALUES ($1, $2, $3, $4, $5, $6, 'pending') RETURNING *",
        [empId, mDate, basic, bon, ded, net]
      );
    } catch (dbErr) {
      if (isGeneratedColumnError(dbErr)) {
        ins = await pool.query(
          "INSERT INTO payroll (employee_id, month, basic_salary, bonus, deductions, status) VALUES ($1, $2, $3, $4, $5, 'pending') RETURNING *",
          [empId, mDate, basic, bon, ded]
        );
      } else { throw dbErr; }
    }
    res.status(201).json(ins.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to generate payroll: " + err.message });
  }
});

router.post("/", checkPayrollAdmin, async (req, res) => {
  try {
    const { employee_id, month, basic_salary, bonus, deductions, net_salary, net_pay, status } = req.body;
    if (!employee_id || isNaN(parseInt(employee_id, 10))) {
      return res.status(400).json({ error: "Valid employee_id is required" });
    }
    const empId = parseInt(employee_id, 10);
    let mDate;
    try { mDate = getMonthDate(month); } catch (e) { return res.status(400).json({ error: e.message }); }

    const basic = parseNum(basic_salary, false);
    const bon = parseNum(bonus, false);
    const ded = parseNum(deductions, false);
    const providedNet = net_salary !== undefined ? net_salary : net_pay;
    const net = providedNet !== undefined && providedNet !== null && providedNet !== "" ? parseNum(providedNet, false) : round2(basic + bon - ded);

    if (basic < 0 || bon < 0 || ded < 0 || net < 0) {
      return res.status(400).json({ error: "Salary components and net pay cannot be negative" });
    }

    const st = status || 'pending';
    const paidAt = st === 'paid' ? new Date() : null;

    const existing = await pool.query("SELECT payroll_id FROM payroll WHERE employee_id = $1 AND month = $2", [empId, mDate]);
    let result;
    try {
      if (existing.rows.length > 0) {
        const pId = existing.rows[0].payroll_id;
        result = await pool.query(
          "UPDATE payroll SET basic_salary = $1, bonus = $2, deductions = $3, net_salary = $4, status = $5, paid_at = COALESCE($6, paid_at), updated_at = CURRENT_TIMESTAMP WHERE payroll_id = $7 RETURNING *",
          [basic, bon, ded, net, st, paidAt, pId]
        );
      } else {
        result = await pool.query(
          "INSERT INTO payroll (employee_id, month, basic_salary, bonus, deductions, net_salary, status, paid_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *",
          [empId, mDate, basic, bon, ded, net, st, paidAt]
        );
      }
    } catch (dbErr) {
      if (isGeneratedColumnError(dbErr)) {
        if (existing.rows.length > 0) {
          const pId = existing.rows[0].payroll_id;
          result = await pool.query(
            "UPDATE payroll SET basic_salary = $1, bonus = $2, deductions = $3, status = $4, paid_at = COALESCE($5, paid_at), updated_at = CURRENT_TIMESTAMP WHERE payroll_id = $6 RETURNING *",
            [basic, bon, ded, st, paidAt, pId]
          );
        } else {
          result = await pool.query(
            "INSERT INTO payroll (employee_id, month, basic_salary, bonus, deductions, status, paid_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *",
            [empId, mDate, basic, bon, ded, st, paidAt]
          );
        }
      } else {
        throw dbErr;
      }
    }

    res.status(existing.rows.length > 0 ? 200 : 201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create payroll record: " + err.message });
  }
});

// Bug #37 & #39 & #40: PUT /:id with existence check, tenant check, and audit timestamps
router.put("/:id", checkPayrollAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid payroll ID is required" });
    }

    const existing = await pool.query("SELECT * FROM payroll WHERE payroll_id = $1", [parseInt(id, 10)]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Payroll record not found" });
    }
    const cur = existing.rows[0];

    // Bug #39: Tenant isolation verification
    const roleCode = req.headers['x-user-role'];
    const orgId = req.headers['x-org-id'];
    if (roleCode !== 'PA' && orgId) {
      const tenantCheck = await pool.query(
        `SELECT e.employee_id FROM employee e
         LEFT JOIN department d ON e.department_id = d.department_id
         LEFT JOIN branch b ON d.branch_id = b.branch_id
         WHERE e.employee_id = $1 AND (b.organisation_id = $2 OR (e.department_id IS NULL AND NOT EXISTS (SELECT 1 FROM department d2 JOIN branch b2 ON d2.branch_id = b2.branch_id WHERE b2.organisation_id != $2)))`,
        [cur.employee_id, orgId]
      );
      if (tenantCheck.rows.length === 0) {
        return res.status(403).json({ error: "Forbidden: You do not have permission to modify payroll outside your organization." });
      }
    }

    const { month, basic_salary, bonus, deductions, net_salary, net_pay, status } = req.body;
    let mDate = cur.month;
    if (month !== undefined) {
      try { mDate = getMonthDate(month); } catch (e) { return res.status(400).json({ error: e.message }); }
    }

    const basic = basic_salary !== undefined ? parseNum(basic_salary, false) : round2(cur.basic_salary);
    const bon   = bonus !== undefined ? parseNum(bonus, false) : round2(cur.bonus);
    const ded   = deductions !== undefined ? parseNum(deductions, false) : round2(cur.deductions);
    const providedNet = net_salary !== undefined ? net_salary : net_pay;
    const net   = providedNet !== undefined && providedNet !== null && providedNet !== "" ? parseNum(providedNet, false) : round2(basic + bon - ded);

    if (basic < 0 || bon < 0 || ded < 0 || net < 0) {
      return res.status(400).json({ error: "Salary components and net pay cannot be negative" });
    }

    const st = status || cur.status || 'pending';
    const paidAt = (st === 'paid' && cur.status !== 'paid') ? new Date() : cur.paid_at;

    let result;
    try {
      result = await pool.query(
        "UPDATE payroll SET month = $1, basic_salary = $2, bonus = $3, deductions = $4, net_salary = $5, status = $6, paid_at = $7, updated_at = CURRENT_TIMESTAMP WHERE payroll_id = $8 RETURNING *",
        [mDate, basic, bon, ded, net, st, paidAt, parseInt(id, 10)]
      );
    } catch (dbErr) {
      if (isGeneratedColumnError(dbErr)) {
        result = await pool.query(
          "UPDATE payroll SET month = $1, basic_salary = $2, bonus = $3, deductions = $4, status = $5, paid_at = $6, updated_at = CURRENT_TIMESTAMP WHERE payroll_id = $7 RETURNING *",
          [mDate, basic, bon, ded, st, paidAt, parseInt(id, 10)]
        );
      } else {
        throw dbErr;
      }
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update payroll record: " + err.message });
  }
});

// Bug #39: DELETE /:id with existence verification & tenant isolation
router.delete("/:id", checkPayrollAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid payroll ID is required" });
    }

    const existing = await pool.query("SELECT employee_id FROM payroll WHERE payroll_id = $1", [parseInt(id, 10)]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: "Payroll record not found" });
    }

    const roleCode = req.headers['x-user-role'];
    const orgId = req.headers['x-org-id'];
    if (roleCode !== 'PA' && orgId) {
      const tenantCheck = await pool.query(
        `SELECT e.employee_id FROM employee e
         LEFT JOIN department d ON e.department_id = d.department_id
         LEFT JOIN branch b ON d.branch_id = b.branch_id
         WHERE e.employee_id = $1 AND (b.organisation_id = $2 OR (e.department_id IS NULL AND NOT EXISTS (SELECT 1 FROM department d2 JOIN branch b2 ON d2.branch_id = b2.branch_id WHERE b2.organisation_id != $2)))`,
        [existing.rows[0].employee_id, orgId]
      );
      if (tenantCheck.rows.length === 0) {
        return res.status(403).json({ error: "Forbidden: You do not have permission to delete payroll outside your organization." });
      }
    }

    await pool.query("DELETE FROM payroll WHERE payroll_id = $1", [parseInt(id, 10)]);
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete data: " + err.message });
  }
});

module.exports = router;
