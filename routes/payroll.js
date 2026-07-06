const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

const parseNum = (val) => {
  const parsed = parseFloat(String(val || "0").replace(/[^0-9.-]/g, ""));
  return isNaN(parsed) ? 0 : parsed;
};

const monthMap = {
  january: "01", february: "02", march: "03", april: "04", may: "05", june: "06",
  july: "07", august: "08", september: "09", october: "10", november: "11", december: "12"
};

const getMonthDate = (mVal) => {
  if (!mVal) return `${new Date().getFullYear()}-01-01`;
  const str = String(mVal).trim().toLowerCase();
  if (monthMap[str]) {
    return `${new Date().getFullYear()}-${monthMap[str]}-01`;
  }
  if (/^\d{4}-\d{2}$/.test(str)) return `${str}-01`;
  if (!isNaN(new Date(str).getTime())) return new Date(str).toISOString().slice(0, 10);
  return `${new Date().getFullYear()}-01-01`;
};

// ─── Security Middleware: Payroll Admin Check ─────────────────────────────────
const checkPayrollAdmin = (req, res, next) => {
  const roleCode = req.headers['x-user-role'];
  if (!roleCode || ['EMP', 'MS', 'SS'].includes(roleCode)) {
    return res.status(403).json({ error: 'Forbidden: You do not have permission to modify payroll records.' });
  }
  next();
};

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
      const basic = Number(row.basic_salary || 0);
      const bonus = Number(row.bonus || 0);
      const ded = Number(row.deductions || 0);
      const net = Number(row.net_salary || 0);

      return {
        ...row,
        month: monthName,
        basic_salary: `₹${basic.toLocaleString("en-IN")}`,
        bonus: `+₹${bonus.toLocaleString("en-IN")}`,
        deductions: `-₹${ded.toLocaleString("en-IN")}`,
        net_pay: `₹${net.toLocaleString("en-IN")}`,
        net_salary: `₹${net.toLocaleString("en-IN")}`
      };
    });

    res.json(formatted);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch data: " + err.message });
  }
});

router.post("/", checkPayrollAdmin, async (req, res) => {
  try {
    const { employee_id, month, basic_salary, bonus, deductions, net_salary, net_pay } = req.body;
    if (!employee_id || isNaN(parseInt(employee_id, 10))) {
      return res.status(400).json({ error: "Valid employee_id is required" });
    }
    const empId = parseInt(employee_id, 10);
    const mDate = getMonthDate(month);

    const basic = parseNum(basic_salary);
    const bon = parseNum(bonus);
    const ded = parseNum(deductions);
    const providedNet = net_salary !== undefined ? net_salary : net_pay;
    const net = providedNet !== undefined && providedNet !== null && providedNet !== "" ? parseNum(providedNet) : (basic + bon - ded);

    if (basic < 0 || bon < 0 || ded < 0 || net < 0) {
      return res.status(400).json({ error: "Salary components and net pay cannot be negative" });
    }

    const existing = await pool.query("SELECT payroll_id FROM payroll WHERE employee_id = $1 AND month = $2", [empId, mDate]);
    if (existing.rows.length > 0) {
      const pId = existing.rows[0].payroll_id;
      const result = await pool.query(
        "UPDATE payroll SET basic_salary = $1, bonus = $2, deductions = $3, net_salary = $4 WHERE payroll_id = $5 RETURNING *",
        [basic, bon, ded, net, pId]
      );
      return res.status(200).json(result.rows[0]);
    }

    const result = await pool.query(
      "INSERT INTO payroll (employee_id, month, basic_salary, bonus, deductions, net_salary) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
      [empId, mDate, basic, bon, ded, net]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create payroll record: " + err.message });
  }
});

router.put("/:id", checkPayrollAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid payroll ID is required" });
    }
    const { month, basic_salary, bonus, deductions, net_salary, net_pay } = req.body;
    const mDate = getMonthDate(month);

    const basic = parseNum(basic_salary);
    const bon = parseNum(bonus);
    const ded = parseNum(deductions);
    const providedNet = net_salary !== undefined ? net_salary : net_pay;
    const net = providedNet !== undefined && providedNet !== null && providedNet !== "" ? parseNum(providedNet) : (basic + bon - ded);

    if (basic < 0 || bon < 0 || ded < 0 || net < 0) {
      return res.status(400).json({ error: "Salary components and net pay cannot be negative" });
    }

    const result = await pool.query(
      "UPDATE payroll SET month = $1, basic_salary = $2, bonus = $3, deductions = $4, net_salary = $5 WHERE payroll_id = $6 RETURNING *",
      [mDate, basic, bon, ded, net, parseInt(id, 10)]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Payroll record not found" });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update payroll record: " + err.message });
  }
});

router.delete("/:id", checkPayrollAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || isNaN(parseInt(id, 10))) {
      return res.status(400).json({ error: "Valid payroll ID is required" });
    }
    const result = await pool.query("DELETE FROM payroll WHERE payroll_id = $1 RETURNING payroll_id", [parseInt(id, 10)]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Payroll record not found" });
    }
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete data" });
  }
});

module.exports = router;
