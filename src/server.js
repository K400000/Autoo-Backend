import app from './app.js';
import pool, { validateDatabaseConfig } from './config/db.js';

export async function startServer() {
  validateDatabaseConfig();
  await pool.query('SELECT 1');
  console.log('Connected to Supabase PostgreSQL');

  const port = Number(process.env.PORT) || 3000;
  return app.listen(port, () => {
    console.log(`AuToo API is listening on port ${port}`);
  });
}