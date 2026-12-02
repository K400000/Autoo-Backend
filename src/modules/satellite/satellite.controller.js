import pool from '../../config/db.js';

export async function listObservations(req, res) {
  const { source, hazardTypeCode, limit, offset } = req.validated.query;
  const conditions = [];
  const values = [];

  if (source) {
    values.push(source);
    conditions.push(`observation.source = $${values.length}`);
  }
  if (hazardTypeCode) {
    values.push(hazardTypeCode);
    conditions.push(`hazard.code = $${values.length}`);
  }

  const whereClause = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';
  values.push(limit, offset);

  const result = await pool.query(
    `SELECT observation.id,
            observation.source,
            hazard.code AS hazard_type,
            observation.external_id,
            ST_AsGeoJSON(observation.geom)::json AS geometry,
            CASE
              WHEN ST_Dimension(observation.geom) = 2
                THEN ST_Area(observation.geom::geography)
              ELSE NULL
            END AS area_m2,
            observation.observed_at,
            observation.frp,
            observation.confidence,
            observation.raw,
            observation.fetched_at
     FROM satellite_observations AS observation
     JOIN hazard_types AS hazard
       ON hazard.id = observation.hazard_type_id
     ${whereClause}
     ORDER BY observation.observed_at DESC
     LIMIT $${values.length - 1}
     OFFSET $${values.length}`,
    values
  );
  res.json({ observations: result.rows });
}
