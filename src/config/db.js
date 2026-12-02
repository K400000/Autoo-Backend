import pg from 'pg';
import { readFileSync } from 'node:fs';

const { Pool } = pg;
const requiredVariables = ['DBHOST', 'DBUSER', 'DBPWD', 'DB'];
const caCertificate = readFileSync(
  new URL('../../certs/prod-ca-2021.crt', import.meta.url),
  'utf8'
);

export function validateDatabaseConfig() {
  const missingVariables = requiredVariables.filter((name) => !process.env[name]);

  if (missingVariables.length > 0) {
    throw new Error(`Missing database environment variables: ${missingVariables.join(', ')}`);
  }
}

const pool = new Pool({
  host: process.env.DBHOST,
  port: Number(process.env.DBPORT),
  user: process.env.DBUSER,
  password: process.env.DBPWD,
  database: process.env.DB,
  max: Number(process.env.DB_POOL_MAX),
  ssl: {
    ca: caCertificate,
    rejectUnauthorized: true,
  },
});

export default pool;