const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../db/connection');
const router = express.Router();

router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  try {
    // 1. Fetch user AND directly fetch the explicit role_code from the DB
    const result = await pool.query(
      `SELECT e.*, r.role_name, r.role_code 
       FROM employee e 
       JOIN role r ON e.role_id = r.role_id 
       WHERE e.email = $1`,
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = result.rows[0];

    // 2. Compare passwords
    const validPassword = await bcrypt.compare(password, user.password_hash);
    if (!validPassword) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // 3. Send successful response mapping directly to the DB role_code
    res.json({
      name: `${user.first_name} ${user.last_name}`,
      roleCode: user.role_code, 
      roleName: user.designation || user.role_name // Still show their cool job title in the UI
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;