import pool, { withTransaction } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';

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

export async function findPendingVolunteerApplications({ adminId, limit, offset }) {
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

export async function findVolunteerApplicationDocuments({ applicationId, adminId }) {
  const result = await pool.query(
    `SELECT application.id,
            application.id_card_path,
            application.house_reg_path,
            application.portrait_path,
            application.education_cert_path,
            application.medical_cert_path
     FROM role_applications AS application
     WHERE application.id = $1
       AND EXISTS (
         SELECT 1 FROM users AS admin
         WHERE admin.id = $2 AND admin.role = 'ADMIN' AND admin.deleted_at IS NULL
       )`,
    [applicationId, adminId]
  );
  return result.rows[0] || null;
}

export async function reviewVolunteerApplication({
  applicationId,
  adminId,
  status,
  rejectReason,
}) {
  return withTransaction(async (client) => {
    await assertAdmin(client, adminId);
    const result = await client.query(
      `UPDATE role_applications
       SET status = $2, reviewed_by = $3, reject_reason = $4, reviewed_at = NOW()
       WHERE id = $1 AND status = 'PENDING'
       RETURNING id, user_id, status, reject_reason, reviewed_at`,
      [
        applicationId,
        status,
        adminId,
        status === 'REJECTED' ? rejectReason : null,
      ]
    );
    const reviewed = result.rows[0];
    if (!reviewed) {
      throw new AppError(404, 'APPLICATION_NOT_FOUND', 'Pending application was not found');
    }

    if (status === 'APPROVED') {
      const userUpdate = await client.query(
        `UPDATE users SET role = 'VOLUNTEER'
         WHERE id = $1 AND deleted_at IS NULL AND role = 'USER'`,
        [reviewed.user_id]
      );
      if (userUpdate.rowCount !== 1) {
        throw new AppError(409, 'USER_ROLE_CHANGED', 'User role changed during application review');
      }
    }
    return reviewed;
  });
}

export async function reviewAlertByAdmin({
  alertId,
  adminId,
  status,
  rejectReason,
}) {
  return withTransaction(async (client) => {
    await assertAdmin(client, adminId);
    const result = await client.query(
      `UPDATE disaster_alerts
       SET status = $2,
           reviewed_by = $3,
           reject_reason = $4
       WHERE id = $1 AND status IN ('PENDING', 'VERIFIED')
       RETURNING id, status, reviewed_by, reject_reason, updated_at`,
      [
        alertId,
        status,
        adminId,
        status === 'REJECTED' ? rejectReason : null,
      ]
    );
    if (!result.rows[0]) {
      throw new AppError(404, 'ALERT_NOT_REVIEWABLE', 'Alert was not found or is no longer reviewable');
    }
    return result.rows[0];
  });
}

export async function updateUserRoleByAdmin({ userId, adminId, role }) {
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

export async function findAllFeedback({ adminId, limit, offset }) {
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

export async function updateFeedbackStatus({ feedbackId, adminId, status }) {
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
