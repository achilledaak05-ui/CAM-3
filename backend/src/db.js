import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL || '';
const sslMode = process.env.DB_SSL_MODE || (databaseUrl ? 'verify-full' : 'disable');
const sslModes = {
  disable: undefined,
  require: { rejectUnauthorized: false },
  'verify-full': { rejectUnauthorized: true }
};

if (!Object.prototype.hasOwnProperty.call(sslModes, sslMode)) {
  throw new Error('DB_SSL_MODE doit être disable, require ou verify-full.');
}

const pool = new Pool({
  ...(databaseUrl
    ? { connectionString: databaseUrl }
    : {
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 5432),
        database: process.env.DB_NAME || 'cam_app',
        user: process.env.DB_USER || process.env.USER,
        password: process.env.DB_PASSWORD || undefined
      }),
  ssl: sslModes[sslMode],
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000
});

export async function migrate() {
  const filename = fileURLToPath(new URL('./schema.sql', import.meta.url));
  const sql = await readFile(filename, 'utf8');
  await pool.query(sql);
}

export { pool };
