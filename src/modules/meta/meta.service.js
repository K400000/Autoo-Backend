import pool from '../../config/db.js';

export async function listHazardTypes() {
  const result = await pool.query(
    `SELECT id, code, name_th, default_radius_meters, default_ttl_hours
     FROM hazard_types
     ORDER BY id`
  );
  return result.rows;
}

export async function listProvinces() {
  const result = await pool.query(
    `SELECT id, name_th, name_en, region,
            ST_Y(center_location::geometry) AS latitude,
            ST_X(center_location::geometry) AS longitude
     FROM provinces
     ORDER BY name_th`
  );
  return result.rows;
}

export async function checkDatabaseHealth() {
  await pool.query('SELECT 1');
  return { database: 'ok' };
}
