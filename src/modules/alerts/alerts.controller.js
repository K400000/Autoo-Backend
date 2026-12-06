import { randomUUID } from 'node:crypto';
import {
  createPrivateFileUrl,
  removePrivateFiles,
  uploadPrivateFile,
} from '../../integrations/storage.client.js';
import { verifyAgainstSatellite } from '../../services/satelliteVerification.service.js';
import { AppError } from '../../utils/AppError.js';
import { validateThailandCoordinates } from '../../utils/geo.js';
import {
  findActiveVolunteerById,
  findVerifiedAlertById,
  findVerifiedAlertEvidencePaths,
  findVerifiedAlerts,
  saveAlertReport,
} from './alerts.repository.js';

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

async function submitVolunteerReport(input) {
  if (!Number.isInteger(input.severityLevel) || input.severityLevel < 1 || input.severityLevel > 10) {
    throw new AppError(400, 'SEVERITY_INVALID', 'Severity must be an integer from 1 to 10');
  }
  const coordinates = validateThailandCoordinates(input.lat, input.lng);
  const files = input.files || [];
  if ((!input.alertId && (files.length < 3 || files.length > 5)) || files.length > 5) {
    throw new AppError(400, 'EVIDENCE_COUNT_INVALID', 'New reports require 3 to 5 evidence images');
  }

  const volunteer = await findActiveVolunteerById(input.volunteerId);
  if (!volunteer) {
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
    return await saveAlertReport(input, coordinates, paths, satellite);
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
  const { items, total } = await findVerifiedAlerts({ conditions, values });
  res.json({
    items,
    pagination: { limit, offset, total },
  });
}

export async function getAlert(req, res) {
  const alert = await findVerifiedAlertById(req.validated.params.alertId);
  if (!alert) {
    throw new AppError(404, 'ALERT_NOT_FOUND', 'Verified alert was not found');
  }
  res.json({ alert });
}

export async function getAlertEvidence(req, res) {
  const paths = await findVerifiedAlertEvidencePaths(req.validated.params.alertId);
  if (!paths) {
    throw new AppError(404, 'ALERT_NOT_FOUND', 'Verified alert was not found');
  }

  const urls = await Promise.all(
    paths.map((path) =>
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
