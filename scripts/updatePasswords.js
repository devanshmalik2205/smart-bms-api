// RUN THIS ONCE TO SET PASSWORDS FOR ALL YOUR CURRENT USERS
require('dotenv').config();
const bcrypt = require('bcrypt');
const pool = require('../db/connection');

async function seedPasswords() {
  const defaultPassword = 'password123';
  const saltRounds = 10;
  
  console.log('Hashing password...');
  const hashedPassword = await bcrypt.hash(defaultPassword, saltRounds);

  try {
    console.log('Updating database...');
    // Updates any user who currently has a null password_hash
    const result = await pool.query(
      'UPDATE employee SET password_hash = $1 WHERE password_hash IS NULL',
      [hashedPassword]
    );
    console.log(`Successfully set "password123" for ${result.rowCount} employees!`);
  } catch (err) {
    console.error('Error updating passwords:', err);
  } finally {
    pool.end();
  }
}

seedPasswords();