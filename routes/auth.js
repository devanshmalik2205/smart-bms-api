const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../db/connection');
const { syncEmployeeStatuses } = require('../services/workforceSync');
const router = express.Router();

router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  try {
    const result = await pool.query(
      `SELECT e.*, r.role_name, r.role_code, b.organisation_id
       FROM employee e 
       JOIN role r ON e.role_id = r.role_id 
       LEFT JOIN department d ON e.department_id = d.department_id
       LEFT JOIN branch b ON d.branch_id = b.branch_id
       WHERE e.email = $1`,
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = result.rows[0];

    const validPassword = await bcrypt.compare(password, user.password_hash);
    if (!validPassword) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    await syncEmployeeStatuses(pool, user.employee_id);
    const updatedUserRes = await pool.query("SELECT status FROM employee WHERE employee_id = $1", [user.employee_id]);
    const liveStatus = updatedUserRes.rows[0]?.status || user.status || "active";

    // ✅ FIXED: Added employee_id & liveStatus so system knows who is logged in, if on leave, or if terminated
    res.json({
      employeeId: user.employee_id,
      name: `${user.first_name} ${user.last_name}`,
      roleCode: user.role_code,
      roleName: user.role_name || user.designation,
      designation: user.designation || "",
      status: liveStatus,
      orgId: user.organisation_id,
      branch_id: user.branch_id
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;