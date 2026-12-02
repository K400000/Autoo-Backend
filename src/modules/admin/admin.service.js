import { withTransaction } from '../../config/db.js';
import pool from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';

const assignableRoles = new Set(['USER', 'VOLUNTEER', 'RESCUE']);

async function assertAdmin(client, adminId) {
  const result = await client.query(
    `SELECT id FROM users
     WHERE id = $1 AND role = 'ADMIN' AND deleted_at IS NULL`,
    [adminId]
  );
  if (!result.rows[0]) {
    throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required');
  }
}

export async function reviewAlert({
  alertId,
  adminId,
  status,
  rejectReason,
}) {
  if (!['VERIFIED', 'REJECTED', 'RESOLVED'].includes(status)) {
    throw new AppError(400, 'ALERT_STATUS_INVALID', 'Unsupported alert review status');
  }
  if (status === 'REJECTED' && !rejectReason?.trim()) {
    throw new AppError(400, 'REJECT_REASON_REQUIRED', 'A rejection reason is required');
  }

  return withTransaction(async (client) => {
    await assertAdmin(client, adminId);
    const result = await client.query(
      `UPDATE disaster_alerts
       SET status = $2,
           reviewed_by = $3,
           reject_reason = $4
       WHERE id = $1 AND status IN ('PENDING', 'VERIFIED')
       RETURNING id, status, reviewed_by, reject_reason, updated_at`,
      [alertId, status, adminId, status === 'REJECTED' ? rejectReason : null]
    );
    if (!result.rows[0]) {
      throw new AppError(404, 'ALERT_NOT_REVIEWABLE', 'Alert was not found or is no longer reviewable');
    }
    return result.rows[0];
  });
}

export async function assignUserRole({ adminId, userId, role }) {
  if (!assignableRoles.has(role)) {
    throw new AppError(400, 'ROLE_INVALID', 'Role must be USER, VOLUNTEER, or RESCUE');
  }
  if (adminId === userId) {
    throw new AppError(403, 'SELF_ROLE_CHANGE', 'Administrators cannot change their own role');
  }

  return withTransaction(async (client) => {
    await assertAdmin(client, adminId);
    const result = await client.query(
      `UPDATE users
       SET role = $2
       WHERE id = $1 AND deleted_at IS NULL AND role <> 'ADMIN'
       RETURNING id, role`,
      [userId, role]
    );
    if (!result.rows[0]) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User was not found or cannot be changed');
    }
    await client.query(
      `UPDATE refresh_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE user_id = $1`,
      [userId]
    );
    return result.rows[0];
  });
}

export async function updateFeedbackStatus({ adminId, feedbackId, status }) {
  if (!['REVIEWED', 'CLOSED'].includes(status)) {
    throw new AppError(400, 'FEEDBACK_STATUS_INVALID', 'Unsupported feedback status');
  }

  return withTransaction(async (client) => {
    await assertAdmin(client, adminId);
    const result = await client.query(
      `UPDATE system_feedbacks
       SET status = $2
       WHERE id = $1
       RETURNING id, status, updated_at`,
      [feedbackId, status]
    );
    if (!result.rows[0]) {
      throw new AppError(404, 'FEEDBACK_NOT_FOUND', 'Feedback was not found');
    }
    return result.rows[0];
  });
}

export async function listPendingVolunteerApplications({
  adminId,
  limit = 50,
  offset = 0,
} = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new AppError(400, 'LIMIT_INVALID', 'Limit must be an integer from 1 to 100');
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new AppError(400, 'OFFSET_INVALID', 'Offset must be a non-negative integer');
  }

  await assertAdmin(pool, adminId);
  const result = await pool.query(
    `SELECT application.id, application.user_id, applicant.full_name, applicant.email,
            application.status, application.created_at
     FROM role_applications AS application
     JOIN users AS applicant ON applicant.id = application.user_id
     WHERE application.status = 'PENDING'
     ORDER BY application.created_at ASC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
  return result.rows;
}

export async function listSystemFeedbacks({
  adminId,
  limit = 50,
  offset = 0,
} = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new AppError(400, 'LIMIT_INVALID', 'Limit must be an integer from 1 to 100');
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new AppError(400, 'OFFSET_INVALID', 'Offset must be a non-negative integer');
  }

  await assertAdmin(pool, adminId);
  const result = await pool.query(
    `SELECT id, user_id, subject, message, status, created_at, updated_at
     FROM system_feedbacks
     ORDER BY created_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
  return result.rows;
}
