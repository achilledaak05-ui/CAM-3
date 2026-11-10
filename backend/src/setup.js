import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { migrate, pool } from './db.js';
import { hashPassword } from './passwords.js';

async function setup() {
  const username = String(process.env.ADMIN_USERNAME || '').trim();
  const password = String(process.env.ADMIN_PASSWORD || '');
  if (!username || password.length < 12) {
    throw new Error('Définissez ADMIN_USERNAME et un ADMIN_PASSWORD d’au moins 12 caractères dans backend/.env.');
  }

  await migrate();
  const passwordHash = await hashPassword(password);
  await pool.query(
    `INSERT INTO app_users (id, username, password_hash, role, active)
     VALUES ($1, $2, $3, 'admin_general', true)
     ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, active = true`,
    [randomUUID(), username, passwordHash]
  );
  console.log('Base CAM prête et compte administrateur initialisé.');
}

setup()
  .catch((error) => {
    console.error(`Configuration impossible : ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
