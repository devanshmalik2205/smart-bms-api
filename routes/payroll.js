const express = require("express");
const router = express.Router();
const pool = require("../db/connection");

const parseNum = (val) => parseFloat(String(val || "0").replace(/[^0-9.]/g, "")) || 0;

router.get("/", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT p.*, COALESCE(e.first_name || ' ' || e.last_name, 'Employee #' || p.employee_id) as employee_name 
      FROM payroll p 
      LEFT JOIN employee e ON p.employee_id = e.employee_id 
      ORDER BY p.payroll_id DESC
    `);
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch data" });
  }
});

router.post("/", async (req, res) => {
  try {
    const { employee_id, month, basic_salary, bonus, deductions, net_salary, net_pay } = req.body;
    const empId = parseInt(employee_id || 1, 10);
    
    let mDate = month || new Date().toISOString().slice(0,10);
    if (/^\d{4}-\d{2}$/.test(mDate)) mDate += "-01";
    if (isNaN(new Date(mDate).getTime())) mDate = new Date().toISOString().slice(0,10);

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
    
    let mDate = month || new Date().toISOString().slice(0,10);
    if (/^\d{4}-\d{2}$/.test(mDate)) mDate += "-01";
    if (isNaN(new Date(mDate).getTime())) mDate = new Date().toISOString().slice(0,10);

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
