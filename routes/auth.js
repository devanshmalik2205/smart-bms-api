const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../db/connection');
const router = express.Router();

// Maps your database role IDs to the Frontend RBAC codes
const roleMapping = {
  1: 'SA',  // Super Admin
  2: 'CEO', // Company Admin
  3: 'DM',  // Manager
  4: 'EMP', // Employee
  5: 'SS',  // Security Staff
  6: 'MM'   // Maintenance
};

router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  try {
    // 1. Find user by email
    const result = await pool.query(
      `SELECT e.*, r.role_name 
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

    // 3. Send successful response with mapped role
    res.json({
      name: `${user.first_name} ${user.last_name}`,
      roleCode: roleMapping[user.role_id] || 'EMP',
      roleName: user.role_name
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;