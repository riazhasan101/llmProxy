/**
 * Seed a default admin user for the dashboard.
 *
 * Creates the first admin account via /api/auth/setup (only works when
 * the users table is empty). Subsequent users register via /api/auth/signup
 * and wait for admin approval.
 *
 * Usage:
 *   node server/src/scripts/seed-admin.js
 *   # or with custom credentials:
 *   ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=yourpass node server/src/scripts/seed-admin.js
 */

import crypto from 'node:crypto';

const DEFAULT_EMAIL = 'admin@example.com';

async function main() {
  const email = process.env.ADMIN_EMAIL || DEFAULT_EMAIL;
  const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(12).toString('base64url');

  console.log('Seeding admin user...');
  console.log(`Email: ${email}`);
  if (!process.env.ADMIN_PASSWORD) console.log(`Generated password: ${password}`);
  console.log('');

  // Wait for server to be ready
  await new Promise(resolve => setTimeout(resolve, 2000));

  try {
    const response = await fetch('http://localhost:3005/api/auth/setup', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
    });

    const data = await response.json();

    if (response.status === 201) {
      console.log('✓ Admin user created successfully!');
      console.log(`  Email: ${data.email}`);
      console.log('');
      console.log('You can now login at http://localhost:3005');
      console.log('');
      console.log('IMPORTANT: Save these credentials in a secure location.');
      console.log('The password cannot be recovered if lost - you would need to');
      console.log('delete the database file (server/data/) to reset.');
    } else if (response.status === 409) {
      console.log('⚠ Setup already completed. An admin user already exists.');
      console.log('  Delete server/data/ to reset and create a new admin user.');
    } else {
      console.error('✗ Failed to create admin user:');
      console.error(`  Status: ${response.status}`);
      console.error(`  Error: ${JSON.stringify(data, null, 2)}`);
      process.exit(1);
    }
  } catch (error) {
    console.error('✗ Failed to connect to server:');
    console.error(`  ${error}`);
    console.error('');
    console.error('Make sure the server is running on http://localhost:3005');
    process.exit(1);
  }
}

main();