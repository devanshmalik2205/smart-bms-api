const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../db/connection');
const router = express.Router();

// Helper function to map generic DB data to the highly specific RBAC feature matrix
function getRBACRole(user) {
  const designation = (user.designation || '').toLowerCase();
  const roleId = user.role_id;

  // 1. Smart mapping based on designation strings
  if (designation.includes('hr')) return 'HR';
  
  if (designation.includes('engineering') || designation.includes('tech') || designation.includes('software')) {
    if (roleId === 2 || roleId === 3) return 'IT'; // Engineering Head, Tech Lead
    return 'EMP'; // Software Engineers
  }
  
  if (designation.includes('facilities') || designation.includes('maintenance')) {
    if (designation.includes('manager') || designation.includes('head')) return 'MM'; // Maintenance Manager
    return 'MS'; // Maintenance Tech/Staff
  }
  
  if (designation.includes('security')) {
    if (designation.includes('manager')) return 'SM'; // Security Manager
    return 'SS'; // Security Officer/Staff
  }

  if (designation.includes('ops') || designation.includes('residential') || designation.includes('branch')) {
    return 'BM'; // Branch / Ops Managers
  }

  if (designation.includes('finance') && roleId === 2) {
    return 'CEO'; // Treat Finance Head as an executive role for this matrix
  }

  // 2. Fallback to broad generic mapping if designation doesn't match above rules
  const fallbackMapping = {
    1: 'SA',  // Super Admin
    2: 'CEO', // Company Admin Fallback
    3: 'DM',  // General Department Manager
    4: 'EMP', // General Employee
    5: 'SS',  // General Security
    6: 'MS'   // General Maintenance
  };

  return fallbackMapping[roleId] || 'EMP';
}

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

    // 3. Send successful response with precise mapped role
    const preciseRoleCode = getRBACRole(user);

    res.json({
      name: `${user.first_name} ${user.last_name}`,
      roleCode: preciseRoleCode,
      // Using designation as the roleName looks much better in the UI!
      roleName: user.designation || user.role_name 
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;