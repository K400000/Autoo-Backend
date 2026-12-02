import pool from '../../config/db.js';

export async function getHealth(req, res) {
  await pool.query('SELECT 1');
  res.json({ status: 'ok', database: 'ok' });
}

export async function getHazards(req, res) {
  const result = await pool.query(
    `SELECT id, code, name_th, default_radius_meters, default_ttl_hours
     FROM hazard_types
     ORDER BY id`
  );
  res.json({ hazardTypes: result.rows });
}

export async function getProvinces(req, res) {
  const result = await pool.query(
    `SELECT id, name_th, name_en, region,
            ST_Y(center_location::geometry) AS latitude,
            ST_X(center_location::geometry) AS longitude
     FROM provinces
     ORDER BY name_th`
  );
  res.json({ provinces: result.rows });
}
