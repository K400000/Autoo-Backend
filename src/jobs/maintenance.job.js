import cron from 'node-cron';
import pool from '../config/db.js';

const activeJobs = new Set();

function runJob(name, task) {
  if (activeJobs.has(name)) {
    console.warn(`${name} skipped because the previous run is still active`);
    return;
  }

  activeJobs.add(name);
  Promise.resolve()
    .then(task)
    .catch((error) => {
      console.error(`${name} failed: ${error.message}`);
    })
    .finally(() => activeJobs.delete(name));
}

export async function expireAlerts() {
  const result = await pool.query(
    `UPDATE disaster_alerts
     SET status = 'EXPIRED'
     WHERE status IN ('PENDING', 'VERIFIED')
       AND expires_at <= NOW()`
  );
  return result.rowCount;
}

export async function cleanExpiredAuthRecords() {
  const resets = await pool.query(
    `DELETE FROM password_resets
     WHERE expires_at < NOW() - INTERVAL '30 days'
        OR (used_at IS NOT NULL AND used_at < NOW() - INTERVAL '30 days')`
  );
  const tokens = await pool.query(
    `DELETE FROM refresh_tokens
     WHERE absolute_expires_at < NOW() - INTERVAL '30 days'`
  );
  return {
    passwordResets: resets.rowCount,
    refreshTokens: tokens.rowCount,
  };
}

export function startMaintenanceJobs() {
  const tasks = [
    cron.schedule('*/15 * * * *', () =>
      runJob('Alert expiration', expireAlerts)
    ),
    cron.schedule('30 2 * * *', () =>
      runJob('Auth record cleanup', cleanExpiredAuthRecords)
    ),
  ];

  runJob('Alert expiration', expireAlerts);
  runJob('Auth record cleanup', cleanExpiredAuthRecords);
  return tasks;
}
