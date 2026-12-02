import 'dotenv/config';
import pool from './src/config/db.js';
import { startServer } from './src/server.js';

try {
  const server = await startServer();
  let shuttingDown = false;

  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close(async (error) => {
      if (error) {
        console.error('Failed to close AuToo API:', error.message);
        process.exitCode = 1;
      }

      try {
        await pool.end();
      } catch (poolError) {
        console.error('Failed to close database pool:', poolError.message);
        process.exitCode = 1;
      }
    });
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  console.error('Failed to start AuToo API:', error);
  process.exitCode = 1;
  try {
    await pool.end();
  } catch (poolError) {
    console.error('Failed to close database pool:', poolError.message);
  }
}