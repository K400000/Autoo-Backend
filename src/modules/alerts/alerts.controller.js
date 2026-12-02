import { randomUUID } from 'node:crypto';
import pool, { withTransaction } from '../../config/db.js';
import {
  createPrivateFileUrl,
  removePrivateFiles,
  uploadPrivateFile,
} from '../../integrations/storage.client.js';
import { verifyAgainstSatellite } from '../../services/satelliteVerification.service.js';
import { AppError } from '../../utils/AppError.js';
import { calculateConfidenceScore } from '../../utils/confidence.js';
import { validateThailandCoordinates } from '../../utils/geo.js';
import {
  calculateSatelliteSeverity,
  combineSeverity,
  severityFromVolunteerLevel,
} from '../../utils/severity.js';

const evidenceBucket =
  process.env.SUPABASE_EVIDENCE_BUCKET ||
  process.env.SUPABASE_BUCKET ||
  'alert-evidence';
const satelliteHazards = new Set(['WILDFIRE', 'FLOOD']);

async function uploadEvidence(userId, files) {
  const paths = [];
  try {
    for (const file of files) {
      if (!Buffer.isBuffer(file.buffer) || !file.mimetype) {
        throw new AppError(400, 'FILE_INVALID', 'Evidence file is invalid');
      }

      const extension = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
      }[file.mimetype];
      if (!extension) {
        throw new AppError(400, 'FILE_TYPE_INVALID', 'Evidence must be JPEG, PNG, or WebP');
      }

      const path = `alerts/${userId}/${randomUUID()}.${extension}`;
      await uploadPrivateFile({
        bucket: evidenceBucket,
        path,
        file: file.buffer,
        contentType: file.mimetype,
      });
      paths.push(path);
    }
    return paths;
  } catch (error) {
    if (paths.length > 0) {
      await removePrivateFiles(evidenceBucket, paths);
    }
    throw error;
  }
}

async function findExistingAlert(client, hazardTypeId, alertId, lat, lng) {
  if (alertId) {
    const pointSql = 'ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography';
    const result = await client.query(
      `SELECT id
       FROM disaster_alerts
       WHERE id = $1
         AND hazard_type_id = $2
         AND status IN ('PENDING', 'VERIFIED')
         AND ST_DWithin(location, ${pointSql}, 500)
       FOR UPDATE`,
      [alertId, hazardTypeId, lng, lat]
    );
    if (!result.rows[0]) {
      throw new AppError(404, 'ALERT_NOT_FOUND', 'No active alert is within 500 meters');
    }
    return result.rows[0].id;
  }

  const pointSql = 'ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography';
  const result = await client.query(
    `SELECT id
     FROM disaster_alerts
     WHERE hazard_type_id = $1
       AND status IN ('PENDING', 'VERIFIED')
       AND detected_at >= NOW() - INTERVAL '2 hours'
       AND expires_at > NOW()
       AND ST_DWithin(location, ${pointSql}, 500)
     ORDER BY ST_Distance(location, ${pointSql}) ASC
     LIMIT 1
     FOR UPDATE`,
    [hazardTypeId, lng, lat]
  );
  return result.rows[0]?.id || null;
}

async function findNearestProvince(client, lng, lat) {
  const result = await client.query(
    `SELECT id
     FROM provinces
     ORDER BY center_location <->
       ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
     LIMIT 1`,
    [lng, lat]
  );
  return result.rows[0]?.id || null;
}

async function getAlertMetrics(client, alertId) {
  const result = await client.query(
    `SELECT
       COUNT(DISTINCT report.volunteer_id)::INTEGER AS volunteer_count,
       COALESCE(MAX(report.severity_level), 1)::INTEGER AS max_severity_level,
       COALESCE((
         SELECT MAX(image_count)
         FROM (
           SELECT COUNT(image.id)::INTEGER AS image_count
           FROM alert_reports AS evidence_report
           LEFT JOIN alert_report_images AS image
             ON image.report_id = evidence_report.id
           WHERE evidence_report.alert_id = $1
             AND evidence_report.created_at >= NOW() - INTERVAL '2 hours'
           GROUP BY evidence_report.id
         ) AS evidence_counts
       ), 0)::INTEGER AS max_image_count,
       (SELECT is_satellite_verified
        FROM disaster_alerts
        WHERE id = $1) AS previously_satellite_verified
     FROM alert_reports AS report
     WHERE report.alert_id = $1
       AND report.created_at >= NOW() - INTERVAL '2 hours'`,
    [alertId]
  );
  return result.rows[0];
}

async function saveReport(input, coordinates, paths, satellite) {
  return withTransaction(async (client) => {
    const userResult = await client.query(
      `SELECT id FROM users
       WHERE id = $1 AND role = 'VOLUNTEER' AND deleted_at IS NULL`,
      [input.volunteerId]
    );
    if (!userResult.rows[0]) {
      throw new AppError(403, 'VOLUNTEER_REQUIRED', 'An active volunteer account is required');
    }

    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [input.hazardTypeCode]
    );
    const hazardResult = await client.query(
      `SELECT id, name_th, default_radius_meters, default_ttl_hours
       FROM hazard_types
       WHERE code = $1`,
      [input.hazardTypeCode]
    );
    const hazard = hazardResult.rows[0];
    if (!hazard) {
      throw new AppError(400, 'HAZARD_TYPE_INVALID', 'Unknown hazard type');
    }

    let alertId = await findExistingAlert(
      client,
      hazard.id,
      input.alertId,
      coordinates.latitude,
      coordinates.longitude
    );
    if (!alertId) {
      const provinceId = await findNearestProvince(
        client,
        coordinates.longitude,
        coordinates.latitude
      );
      const title = input.title || `${hazard.name_th} report`;
      const created = await client.query(
        `INSERT INTO disaster_alerts
           (hazard_type_id, province_id, title, severity, location,
            radius_meters, expires_at)
         VALUES
           ($1, $2, $3, $4,
            ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography,
            $7, NOW() + ($8 * INTERVAL '1 hour'))
         RETURNING id`,
        [
          hazard.id,
          provinceId,
          title,
          severityFromVolunteerLevel(input.severityLevel),
          coordinates.longitude,
          coordinates.latitude,
          hazard.default_radius_meters,
          hazard.default_ttl_hours,
        ]
      );
      alertId = created.rows[0].id;
    }

    const reportResult = await client.query(
      `INSERT INTO alert_reports
         (alert_id, volunteer_id, description, severity_level,
          reported_severity, location)
       VALUES
         ($1, $2, $3, $4, $5,
          ST_SetSRID(ST_MakePoint($6, $7), 4326)::geography)
       RETURNING id, alert_id, volunteer_id, severity_level, created_at`,
      [
        alertId,
        input.volunteerId,
        input.description || null,
        input.severityLevel,
        severityFromVolunteerLevel(input.severityLevel),
        coordinates.longitude,
        coordinates.latitude,
      ]
    );
    const report = reportResult.rows[0];
    for (const [index, path] of paths.entries()) {
      await client.query(
        `INSERT INTO alert_report_images (report_id, path, position)
         VALUES ($1, $2, $3)`,
        [report.id, path, index + 1]
      );
    }

    const metrics = await getAlertMetrics(client, alertId);
    const isSatelliteVerified =
      satellite.isSatelliteVerified || metrics.previously_satellite_verified;
    const confidence = calculateConfidenceScore({
      evidenceImageCount: metrics.max_image_count,
      volunteerCount: metrics.volunteer_count,
      isSatelliteVerified,
    });
    const volunteerSeverity = severityFromVolunteerLevel(
      metrics.max_severity_level
    );
    let satelliteSeverity = null;
    if (
      satellite.observation?.frp !== null &&
      satellite.observation?.frp !== undefined &&
      ['high', 'h', 'nominal', 'n', 'low', 'l'].includes(
        String(satellite.observation.confidence || '').trim().toLowerCase()
      )
    ) {
      satelliteSeverity = calculateSatelliteSeverity({
        frp: Number(satellite.observation.frp),
        confidence: satellite.observation.confidence,
        reportCount: metrics.volunteer_count,
      }).severity;
    }
    const severity = combineSeverity(volunteerSeverity, satelliteSeverity);

    const alertResult = await client.query(
      `UPDATE disaster_alerts
       SET confidence_score = $2,
           report_count = $3,
           is_satellite_verified = $4,
           severity = $5,
           status = $6
       WHERE id = $1
       RETURNING id, title, severity, confidence_score, report_count,
                 is_satellite_verified, status, expires_at`,
      [
        alertId,
        confidence.score,
        metrics.volunteer_count,
        isSatelliteVerified,
        severity,
        confidence.status,
      ]
    );
    return {
      alert: alertResult.rows[0],
      report,
      satelliteMatch: satellite.observation,
    };
  });
}

async function submitVolunteerReport(input) {
  if (!Number.isInteger(input.severityLevel) || input.severityLevel < 1 || input.severityLevel > 10) {
    throw new AppError(400, 'SEVERITY_INVALID', 'Severity must be an integer from 1 to 10');
  }
  const coordinates = validateThailandCoordinates(input.lat, input.lng);
  const files = input.files || [];
  if ((!input.alertId && (files.length < 3 || files.length > 5)) || files.length > 5) {
    throw new AppError(400, 'EVIDENCE_COUNT_INVALID', 'New reports require 3 to 5 evidence images');
  }

  const volunteerResult = await pool.query(
    `SELECT id FROM users
     WHERE id = $1 AND role = 'VOLUNTEER' AND deleted_at IS NULL`,
    [input.volunteerId]
  );
  if (!volunteerResult.rows[0]) {
    throw new AppError(403, 'VOLUNTEER_REQUIRED', 'An active volunteer account is required');
  }

  const satellite = satelliteHazards.has(input.hazardTypeCode)
    ? await verifyAgainstSatellite({
      hazardTypeCode: input.hazardTypeCode,
      lat: coordinates.latitude,
      lng: coordinates.longitude,
    })
    : { isSatelliteVerified: false, satelliteScore: 0, observation: null };
  const paths = await uploadEvidence(input.volunteerId, files);
  try {
    return await saveReport(input, coordinates, paths, satellite);
  } catch (error) {
    if (paths.length > 0) {
      await removePrivateFiles(evidenceBucket, paths);
    }
    if (error.code === '23505') {
      throw new AppError(409, 'DUPLICATE_REPORT', 'This volunteer already reported this alert');
    }
    throw error;
  }
}

export async function listAlerts(req, res) {
  const {
    hazardTypeCode,
    province,
    lat,
    lng,
    radiusMeters,
    limit = 50,
    offset = 0,
  } = req.validated.query;
  const conditions = [
    "alert.status = 'VERIFIED'",
    'alert.expires_at > NOW()',
  ];
  const values = [];
  if (hazardTypeCode) {
    values.push(hazardTypeCode);
    conditions.push(`hazard.code = $${values.length}`);
  }
  if (province) {
    values.push(`%${province}%`);
    conditions.push(`province.name_th ILIKE $${values.length}`);
  }

  if (lat !== undefined || lng !== undefined) {
    const coordinates = validateThailandCoordinates(lat, lng);
    if (!Number.isInteger(radiusMeters) || radiusMeters < 1 || radiusMeters > 100000) {
      throw new AppError(400, 'RADIUS_INVALID', 'Radius must be an integer from 1 to 100000 meters');
    }
    values.push(coordinates.longitude, coordinates.latitude, radiusMeters);
    conditions.push(
      `ST_DWithin(
         alert.location,
         ST_SetSRID(ST_MakePoint($${values.length - 2}, $${values.length - 1}), 4326)::geography,
         $${values.length}
       )`
    );
  } else if (radiusMeters !== undefined) {
    throw new AppError(400, 'COORDINATES_REQUIRED', 'Coordinates are required with a radius');
  }

  values.push(limit, offset);
  const result = await pool.query(
    `SELECT alert.id, hazard.code AS hazard_type, province.name_th AS province,
            alert.title, alert.severity, alert.confidence_score,
            alert.report_count, alert.is_satellite_verified, alert.status,
            ST_AsGeoJSON(alert.location::geometry)::json AS geometry,
            alert.radius_meters, alert.detected_at, alert.expires_at,
            COUNT(*) OVER()::INTEGER AS total_count
     FROM disaster_alerts AS alert
     JOIN hazard_types AS hazard ON hazard.id = alert.hazard_type_id
     LEFT JOIN provinces AS province ON province.id = alert.province_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY
       CASE alert.severity
         WHEN 'CRITICAL' THEN 4
         WHEN 'HIGH' THEN 3
         WHEN 'MEDIUM' THEN 2
         ELSE 1
       END DESC,
       alert.detected_at DESC
     LIMIT $${values.length - 1}
     OFFSET $${values.length}`,
    values
  );
  const total = result.rows[0]?.total_count || 0;
  res.json({
    items: result.rows.map(({ total_count, ...alert }) => alert),
    pagination: { limit, offset, total },
  });
}

export async function getAlert(req, res) {
  const result = await pool.query(
    `SELECT alert.id, hazard.code AS hazard_type, province.name_th AS province,
            alert.title, alert.severity, alert.confidence_score,
            alert.report_count, alert.is_satellite_verified, alert.status,
            ST_AsGeoJSON(alert.location::geometry)::json AS geometry,
            alert.radius_meters, alert.detected_at, alert.expires_at
     FROM disaster_alerts AS alert
     JOIN hazard_types AS hazard ON hazard.id = alert.hazard_type_id
     LEFT JOIN provinces AS province ON province.id = alert.province_id
     WHERE alert.id = $1
       AND alert.status = 'VERIFIED'
       AND alert.expires_at > NOW()`,
    [req.validated.params.alertId]
  );
  if (!result.rows[0]) {
    throw new AppError(404, 'ALERT_NOT_FOUND', 'Verified alert was not found');
  }
  res.json({ alert: result.rows[0] });
}

export async function getAlertEvidence(req, res) {
  const alertId = req.validated.params.alertId;
  const result = await pool.query(
    `SELECT image.path
     FROM disaster_alerts AS alert
     JOIN alert_reports AS report ON report.alert_id = alert.id
     JOIN alert_report_images AS image ON image.report_id = report.id
     WHERE alert.id = $1
       AND alert.status = 'VERIFIED'
       AND alert.expires_at > NOW()
     ORDER BY report.created_at ASC, image.position ASC`,
    [alertId]
  );
  if (result.rowCount === 0) {
    const alertResult = await pool.query(
      `SELECT 1 FROM disaster_alerts
       WHERE id = $1 AND status = 'VERIFIED' AND expires_at > NOW()`,
      [alertId]
    );
    if (!alertResult.rows[0]) {
      throw new AppError(404, 'ALERT_NOT_FOUND', 'Verified alert was not found');
    }
  }

  const urls = await Promise.all(
    result.rows.map(({ path }) =>
      createPrivateFileUrl({ bucket: evidenceBucket, path, expiresIn: 300 })
    )
  );
  res.json({ urls });
}

export async function createReport(req, res) {
  const report = await submitVolunteerReport({
    ...req.validated.body,
    volunteerId: req.user.id,
    files: req.files || [],
  });
  res.status(201).json(report);
}
