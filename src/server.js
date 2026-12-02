import app from './app.js';
import pool, { validateDatabaseConfig } from './config/db.js';
import { startMaintenanceJobs } from './jobs/maintenance.job.js';
import { startSatelliteSyncJobs } from './jobs/satelliteSync.job.js';

export async function startServer() {
  validateDatabaseConfig();
  await pool.query('SELECT 1');
  console.log('Connected to Supabase PostgreSQL');

  const port = Number(process.env.PORT) || 3000;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(port, () => resolve(listener));
    listener.once('error', reject);
  });
  console.log(`AuToo API is listening on port ${port}`);

  const jobs = [
    ...startSatelliteSyncJobs(),
    ...startMaintenanceJobs(),
  ];
  server.once('close', () => {
    jobs.forEach((task) => task.stop());
  });
  return server;
}