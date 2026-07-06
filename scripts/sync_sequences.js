require('dotenv').config();
const pool = require('../db/connection');

const syncSequences = async () => {
  console.log("Checking existing sequences in database...");
  try {
    const seqs = await pool.query("SELECT relname FROM pg_class WHERE relkind = 'S';");
    console.log("Found sequences:", seqs.rows.map(r => r.relname));
  } catch (err) {
    console.error("Error listing sequences:", err);
  }

  console.log("Synchronizing database sequences with current MAX IDs...");
  const tables = [
    { table: 'employee', col: 'employee_id' },
    { table: 'department', col: 'department_id' },
    { table: 'role', col: 'role_id' },
    { table: 'attendance', col: 'attendance_id' },
    { table: 'leaves', col: 'leave_id' },
    { table: 'payroll', col: 'payroll_id' },
    { table: 'notification', col: 'notification_id' }
  ];

  for (const { table, col } of tables) {
    try {
      // Find the exact sequence for this table/column
      const seqQuery = await pool.query(`SELECT pg_get_serial_sequence($1, $2) as seq_name;`, [table, col]);
      const seqName = seqQuery.rows[0]?.seq_name;
      if (!seqName) {
        console.warn(`! No sequence attached to [${table}.${col}]`);
        continue;
      }
      const res = await pool.query(
        `SELECT setval($1, GREATEST(COALESCE((SELECT MAX(${col}) FROM ${table}), 0) + 1, 1), false) as next_val;`,
        [seqName]
      );
      console.log(`✓ Synchronized [${table}.${col}] (${seqName}): next ID will be ${res.rows[0].next_val}`);
    } catch (err) {
      console.warn(`! Skipped [${table}]:`, err.message || err);
    }
  }

  await pool.end();
  console.log("All sequences synchronized successfully!");
};

syncSequences();
