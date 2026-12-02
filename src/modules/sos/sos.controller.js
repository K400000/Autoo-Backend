import pool, { withTransaction } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';
import { validateThailandCoordinates } from '../../utils/geo.js';

export async function createRequest(req, res) {
  const { hazardTypeCode, description, lat, lng } = req.validated.body;
  const coordinates = validateThailandCoordinates(lat, lng);

  try {
    const request = await withTransaction(async (client) => {
      const requester = await client.query(
        `SELECT id FROM users
         WHERE id = $1 AND deleted_at IS NULL`,
        [req.user.id]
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
          req.user.id,
          hazardResult.rows[0].id,
          description || null,
          coordinates.longitude,
          coordinates.latitude,
        ]
      );
      return result.rows[0];
    });
    res.status(201).json({ request });
  } catch (error) {
    if (error.code === '23505') {
      throw new AppError(409, 'SOS_ALREADY_ACTIVE', 'An active SOS request already exists');
    }
    throw error;
  }
}

export async function listRequests(req, res) {
  const { limit, offset } = req.validated.query;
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
  res.json({ requests: result.rows });
}

export async function listMyRequests(req, res) {
  const { limit, offset } = req.validated.query;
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
    [req.user.id, limit, offset]
  );
  res.json({ requests: result.rows });
}

export async function cancelRequest(req, res) {
  const result = await pool.query(
    `UPDATE sos_requests
     SET status = 'CANCELLED'
     WHERE id = $1
       AND requester_id = $2
       AND status IN ('PENDING', 'INVESTIGATING')
     RETURNING id, status`,
    [req.validated.params.requestId, req.user.id]
  );
  if (!result.rows[0]) {
    throw new AppError(404, 'SOS_NOT_FOUND', 'Active SOS request was not found');
  }
  res.json({ request: result.rows[0] });
}

export async function acceptRequest(req, res) {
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
    [req.validated.params.requestId, req.user.id]
  );
  if (!result.rows[0]) {
    throw new AppError(409, 'SOS_UNAVAILABLE', 'SOS is unavailable or already accepted');
  }
  res.json({ request: result.rows[0] });
}

export async function resolveRequest(req, res) {
  const result = await pool.query(
    `UPDATE sos_requests
     SET status = 'RESOLVED',
         resolved_at = NOW()
     WHERE id = $1
       AND rescue_id = $2
       AND status = 'INVESTIGATING'
     RETURNING id, status, resolved_at`,
    [req.validated.params.requestId, req.user.id]
  );
  if (!result.rows[0]) {
    throw new AppError(409, 'SOS_NOT_OWNED', 'SOS is not assigned to this rescue user');
  }
  res.json({ request: result.rows[0] });
}

export async function getRequestDetail(req, res) {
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
    [req.validated.params.requestId, req.user.id]
  );
  if (!result.rows[0]) {
    throw new AppError(404, 'SOS_NOT_ASSIGNED', 'SOS is not assigned to this rescue user');
  }
  res.json({ request: result.rows[0] });
}
