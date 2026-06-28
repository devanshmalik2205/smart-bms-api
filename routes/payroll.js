const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

const parseNum = (val) => parseFloat(String(val || "0").replace(/[^0-9.]/g, "")) || 0;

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

router.get("/", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT p.*, COALESCE(e.first_name || ' ' || e.last_name, 'Employee #' || p.employee_id) as employee_name 
      FROM payroll p 
      LEFT JOIN employee e ON p.employee_id = e.employee_id 
      ORDER BY p.payroll_id DESC
    `);
    
    const formatted = result.rows.map(row => {
      const d = new Date(row.month || new Date());
      const monthName = isNaN(d.getTime()) ? "January" : d.toLocaleString("en-US", { month: "long" });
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
    res.status(500).json({ error: "Failed to fetch data" });
  }
});

router.post("/", async (req, res) => {
  try {
    const { employee_id, month, basic_salary, bonus, deductions, net_salary, net_pay } = req.body;
    const empId = parseInt(employee_id || 1, 10);
    const mDate = getMonthDate(month);

    const basic = parseNum(basic_salary);
    const bon = parseNum(bonus);
    const ded = parseNum(deductions);
    const net = parseNum(net_salary || net_pay) || (basic + bon - ded);

    const result = await pool.query(
      "INSERT INTO payroll (employee_id, month, basic_salary, bonus, deductions, net_salary) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
      [empId, mDate, basic, bon, ded, net]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create data" });
  }
});

router.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { month, basic_salary, bonus, deductions, net_salary, net_pay } = req.body;
    const mDate = getMonthDate(month);

    const basic = parseNum(basic_salary);
    const bon = parseNum(bonus);
    const ded = parseNum(deductions);
    const net = parseNum(net_salary || net_pay) || (basic + bon - ded);

    const result = await pool.query(
      "UPDATE payroll SET month = $1, basic_salary = $2, bonus = $3, deductions = $4, net_salary = $5 WHERE payroll_id = $6 RETURNING *",
      [mDate, basic, bon, ded, net, id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update data" });
  }
});

router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query("DELETE FROM payroll WHERE payroll_id = $1", [id]);
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to delete data" });
  }
});

module.exports = router;
