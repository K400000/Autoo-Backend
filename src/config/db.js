import pg from 'pg';
import { readFileSync } from 'node:fs';

const { Pool } = pg;
const requiredVariables = ['DBHOST', 'DBUSER', 'DBPWD', 'DB'];
const databasePort = Number(process.env.DBPORT || 5432);
const poolMax = Number(process.env.DB_POOL_MAX || 10);
const caCertificate = readFileSync(
  new URL('../../certs/prod-ca-2021.crt', import.meta.url),
  'utf8'
);

export function validateDatabaseConfig() {
  const missingVariables = requiredVariables.filter((name) => !process.env[name]);

  if (missingVariables.length > 0) {
    throw new Error(`Missing database environment variables: ${missingVariables.join(', ')}`);
  }
  if (!Number.isInteger(databasePort) || databasePort < 1 || databasePort > 65535) {
    throw new Error('DBPORT must be an integer between 1 and 65535');
  }
  if (!Number.isInteger(poolMax) || poolMax < 1 || poolMax > 100) {
    throw new Error('DB_POOL_MAX must be an integer between 1 and 100');
  }
}

const pool = new Pool({
  host: process.env.DBHOST,
  port: databasePort,
  user: process.env.DBUSER,
  password: process.env.DBPWD,
  database: process.env.DB,
  max: poolMax,
  ssl: {
    ca: caCertificate,
    rejectUnauthorized: true,
  },
});

export async function withTransaction(callback) {
  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query('BEGIN');
    transactionStarted = true;
    const result = await callback(client);
    await client.query('COMMIT');
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        if (error instanceof Error) {
          error.rollbackError = rollbackError;
        }
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

export default pool;