import pool from '../config/db.js';
import { validateThailandCoordinates } from '../utils/geo.js';

const allowedSources = new Set(['NASA_FIRMS', 'GISTDA']);
const satelliteHazards = new Set(['WILDFIRE', 'FLOOD']);

function getPositiveIntegerEnv(name, defaultValue) {
  const rawValue = process.env[name];
  if (rawValue === undefined || rawValue.trim() === '') {
    return defaultValue;
  }

  const value = Number(rawValue);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer`);
  }

  return value;
}

export async function findRecentSatelliteMatch({
  hazardTypeCode,
  lat,
  lng,
}) {
  if (!satelliteHazards.has(hazardTypeCode)) {
    throw new Error('Satellite matching supports only WILDFIRE and FLOOD');
  }

  const { latitude, longitude } = validateThailandCoordinates(lat, lng);
  const firmsWindowHours = getPositiveIntegerEnv('FIRMS_WINDOW_HOURS', 24);
  const viirsWindowHours = getPositiveIntegerEnv('VIIRS_WINDOW_HOURS', 24);
  const floodWindowDays = getPositiveIntegerEnv('FLOOD_WINDOW_DAYS', 3);

  if (floodWindowDays > 7) {
    throw new RangeError('FLOOD_WINDOW_DAYS must not exceed 7');
  }

  const result = await pool.query(
    `SELECT observation.id,
            observation.source,
            observation.external_id,
            observation.observed_at,
            observation.frp,
            observation.confidence,
            ST_Distance(
              observation.geom::geography,
              report_point.geom::geography
            ) AS distance_m,
            CASE
              WHEN ST_Dimension(observation.geom) = 2
                THEN ST_Area(observation.geom::geography)
              ELSE NULL
            END AS area_m2,
            ST_Covers(observation.geom, report_point.geom) AS covers_point
     FROM satellite_observations AS observation
     JOIN hazard_types AS hazard
       ON hazard.id = observation.hazard_type_id
     CROSS JOIN LATERAL (
       SELECT ST_SetSRID(ST_MakePoint($2, $3), 4326) AS geom,
              $7 / (110000.0 * cos(radians($3))) AS wildfire_padding_degrees,
              $8 / (110000.0 * cos(radians($3))) AS flood_padding_degrees
     ) AS report_point
     WHERE hazard.code = $1
       AND (
         (
           hazard.code = 'WILDFIRE'
           AND ST_GeometryType(observation.geom) = 'ST_Point'
           AND observation.geom
             && ST_Expand(report_point.geom, report_point.wildfire_padding_degrees)
           AND ST_DWithin(
             observation.geom::geography,
             report_point.geom::geography,
             $7
           )
           AND (
             (
               observation.source = 'NASA_FIRMS'
               AND observation.observed_at >= NOW() - ($4 * INTERVAL '1 hour')
             )
             OR
             (
               observation.source = 'GISTDA'
               AND observation.observed_at >= NOW() - ($5 * INTERVAL '1 hour')
             )
           )
         )
         OR
         (
           hazard.code = 'FLOOD'
           AND observation.source = 'GISTDA'
           AND ST_GeometryType(observation.geom) IN ('ST_Polygon', 'ST_MultiPolygon')
           AND observation.observed_at >= NOW() - ($6 * INTERVAL '1 day')
           AND observation.geom
             && ST_Expand(report_point.geom, report_point.flood_padding_degrees)
           AND ST_DWithin(
             observation.geom::geography,
             report_point.geom::geography,
             $8
           )
         )
       )
     ORDER BY
       CASE
         WHEN hazard.code = 'FLOOD'
           AND ST_Covers(observation.geom, report_point.geom)
           THEN 0
         ELSE 1
       END,
       distance_m ASC,
       observation.observed_at DESC
     LIMIT 1`,
    [
      hazardTypeCode,
      longitude,
      latitude,
      firmsWindowHours,
      viirsWindowHours,
      floodWindowDays,
      1000,
      500,
    ]
  );

  return result.rows[0] || null;
}

export async function listSatelliteObservations({
  source,
  hazardTypeCode,
  limit = 50,
  offset = 0,
} = {}) {
  if (source && !allowedSources.has(source)) {
    throw new Error('Invalid satellite observation source');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('Limit must be an integer between 1 and 100');
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new Error('Offset must be a non-negative integer');
  }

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

  return result.rows;
}

export async function insertSatelliteObservations(observations) {
  if (observations.length === 0) {
    return 0;
  }

  const sources = [...new Set(observations.map((item) => item.source))];
  if (sources.some((source) => !allowedSources.has(source))) {
    throw new Error('Invalid satellite observation source');
  }

  const hazardCodes = [...new Set(observations.map((item) => item.hazardTypeCode))];
  const hazardResult = await pool.query(
    'SELECT id, code FROM hazard_types WHERE code = ANY($1::text[])',
    [hazardCodes]
  );
  const hazardIds = new Map(
    hazardResult.rows.map((row) => [row.code, row.id])
  );
  const missingHazards = hazardCodes.filter((code) => !hazardIds.has(code));

  if (missingHazards.length > 0) {
    throw new Error(`Missing hazard types: ${missingHazards.join(', ')}`);
  }

  let insertedCount = 0;
  const batchSize = 200;

  for (let start = 0; start < observations.length; start += batchSize) {
    const batch = observations.slice(start, start + batchSize);
    const values = [];
    const rows = batch.map((item, index) => {
      const parameter = index * 8;
      values.push(
        item.source,
        hazardIds.get(item.hazardTypeCode),
        item.externalId,
        JSON.stringify(item.geometry),
        item.observedAt,
        item.frp,
        item.confidence,
        JSON.stringify(item.raw)
      );

      return `(
        $${parameter + 1},
        $${parameter + 2},
        $${parameter + 3},
        ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($${parameter + 4}), 4326)),
        $${parameter + 5},
        $${parameter + 6},
        $${parameter + 7},
        $${parameter + 8}::jsonb
      )`;
    });

    const result = await pool.query(
      `INSERT INTO satellite_observations
        (source, hazard_type_id, external_id, geom, observed_at, frp, confidence, raw)
       VALUES ${rows.join(',')}
       ON CONFLICT (source, external_id) DO NOTHING`,
      values
    );
    insertedCount += result.rowCount;
  }

  return insertedCount;
}

export async function deleteSatelliteObservationsOlderThan(days) {
  if (!Number.isInteger(days) || days < 1) {
    throw new Error('Retention days must be a positive integer');
  }

  const result = await pool.query(
    `DELETE FROM satellite_observations
     WHERE observed_at < NOW() - ($1 * INTERVAL '1 day')`,
    [days]
  );

  return result.rowCount;
}
