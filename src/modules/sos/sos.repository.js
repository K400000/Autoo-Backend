import pool, { withTransaction } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';

export async function createSosRequest({
  requesterId,
  hazardTypeCode,
  description,
  longitude,
  latitude,
}) {
  try {
    return await withTransaction(async (client) => {
      const requester = await client.query(
        `SELECT id FROM users
         WHERE id = $1 AND deleted_at IS NULL`,
        [requesterId]
      );
      if (!requester.rows[0]) {
        throw new AppError(401, 'USER_NOT_FOUND', 'User account is unavailable');
      }

      const hazardResult = await client.query(
        'SELECT id FROM hazard_types WHERE code = $1',
        [hazardTypeCode]
      );
      if (!hazardResult.rows[0]) {
        throw new AppError(400, 'HAZARD_TYPE_INVALID', 'Unknown hazard type');
      }

      const result = await client.query(
        `INSERT INTO sos_requests
           (requester_id, hazard_type_id, description, location)
         VALUES
           ($1, $2, $3,
            ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography)
         RETURNING id, requester_id, hazard_type_id, description, status,
                   location, created_at`,
        [
          requesterId,
          hazardResult.rows[0].id,
          description || null,
          longitude,
          latitude,
        ]
      );
      return result.rows[0];
    });
  } catch (error) {
    if (error.code === '23505') {
      throw new AppError(409, 'SOS_ALREADY_ACTIVE', 'An active SOS request already exists');
    }
    throw error;
  }
}

export async function findActiveSosRequests({ limit, offset }) {
  const result = await pool.query(
    `SELECT request.id, hazard.code AS hazard_type, request.description, request.status,
            ST_AsGeoJSON(location::geometry)::json AS geometry,
            request.created_at, request.accepted_at
     FROM sos_requests AS request
     JOIN hazard_types AS hazard ON hazard.id = request.hazard_type_id
     WHERE request.status IN ('PENDING', 'INVESTIGATING')
     ORDER BY request.created_at ASC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
  return result.rows;
}

export async function findSosRequestsByRequester({ requesterId, limit, offset }) {
  const result = await pool.query(
    `SELECT request.id, hazard.code AS hazard_type, request.description,
            request.status,
            ST_AsGeoJSON(request.location::geometry)::json AS geometry,
            request.created_at, request.accepted_at, request.resolved_at
     FROM sos_requests AS request
     JOIN hazard_types AS hazard ON hazard.id = request.hazard_type_id
     WHERE request.requester_id = $1
     ORDER BY request.created_at DESC
     LIMIT $2 OFFSET $3`,
    [requesterId, limit, offset]
  );
  return result.rows;
}

export async function cancelSosRequest({ requestId, requesterId }) {
  const result = await pool.query(
    `UPDATE sos_requests
     SET status = 'CANCELLED'
     WHERE id = $1
       AND requester_id = $2
       AND status IN ('PENDING', 'INVESTIGATING')
     RETURNING id, status`,
    [requestId, requesterId]
  );
  return result.rows[0] || null;
}

export async function acceptSosRequest({ requestId, rescueId }) {
  const result = await pool.query(
    `UPDATE sos_requests AS request
     SET status = 'INVESTIGATING',
         rescue_id = $2,
         accepted_at = NOW()
     FROM users AS rescuer
     WHERE request.id = $1
       AND rescuer.id = $2
       AND rescuer.role = 'RESCUE'
       AND rescuer.deleted_at IS NULL
       AND request.status = 'PENDING'
       AND request.rescue_id IS NULL
     RETURNING request.id, request.status, request.rescue_id,
               request.accepted_at`,
    [requestId, rescueId]
  );
  return result.rows[0] || null;
}

export async function resolveSosRequest({ requestId, rescueId }) {
  const result = await pool.query(
    `UPDATE sos_requests
     SET status = 'RESOLVED',
         resolved_at = NOW()
     WHERE id = $1
       AND rescue_id = $2
       AND status = 'INVESTIGATING'
     RETURNING id, status, resolved_at`,
    [requestId, rescueId]
  );
  return result.rows[0] || null;
}

export async function findSosRequestDetailForRescue({ requestId, rescueId }) {
  const result = await pool.query(
    `SELECT request.id, hazard.code AS hazard_type, request.description,
            request.status,
            ST_AsGeoJSON(request.location::geometry)::json AS geometry,
            request.created_at, request.accepted_at, request.resolved_at,
            requester.id AS requester_id,
            requester.full_name AS requester_name,
            requester.phone_num AS requester_phone
     FROM sos_requests AS request
     JOIN users AS requester ON requester.id = request.requester_id
     JOIN hazard_types AS hazard ON hazard.id = request.hazard_type_id
     WHERE request.id = $1
       AND request.rescue_id = $2
       AND request.status IN ('INVESTIGATING', 'RESOLVED')`,
    [requestId, rescueId]
  );
  return result.rows[0] || null;
}
