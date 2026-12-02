import { createPrivateFileUrl } from '../../integrations/storage.client.js';
import pool, { withTransaction } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';

const assignableRoles = new Set(['USER', 'VOLUNTEER', 'RESCUE']);
const applicationDocuments = [
  'id_card_path',
  'house_reg_path',
  'portrait_path',
  'education_cert_path',
  'medical_cert_path',
];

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

export async function listVolunteerApplications(req, res) {
  const { limit, offset } = req.validated.query;
  await assertAdmin(pool, req.user.id);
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
  res.json({ applications: result.rows });
}

export async function getVolunteerApplicationDocuments(req, res) {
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
    [req.validated.params.applicationId, req.user.id]
  );
  const application = result.rows[0];
  if (!application) {
    throw new AppError(404, 'APPLICATION_NOT_FOUND', 'Volunteer application was not found');
  }

  const documentBucket =
    process.env.SUPABASE_DOCUMENT_BUCKET ||
    process.env.SUPABASE_BUCKET ||
    'volunteer-documents';
  const documents = await Promise.all(
    applicationDocuments.map(async (field) => ({
      field,
      url: await createPrivateFileUrl({
        bucket: documentBucket,
        path: application[field],
        expiresIn: 300,
      }),
    }))
  );
  res.json({ documents });
}

export async function reviewApplication(req, res) {
  const { status, rejectReason } = req.validated.body;
  if (!['APPROVED', 'REJECTED'].includes(status)) {
    throw new AppError(400, 'REVIEW_STATUS_INVALID', 'Review status must be APPROVED or REJECTED');
  }
  if (status === 'REJECTED' && !rejectReason?.trim()) {
    throw new AppError(400, 'REJECT_REASON_REQUIRED', 'A rejection reason is required');
  }

  const application = await withTransaction(async (client) => {
    await assertAdmin(client, req.user.id);
    const result = await client.query(
      `UPDATE role_applications
       SET status = $2, reviewed_by = $3, reject_reason = $4, reviewed_at = NOW()
       WHERE id = $1 AND status = 'PENDING'
       RETURNING id, user_id, status, reject_reason, reviewed_at`,
      [
        req.validated.params.applicationId,
        status,
        req.user.id,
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
  res.json({ application });
}

export async function reviewDisasterAlert(req, res) {
  const { status, rejectReason } = req.validated.body;
  if (!['VERIFIED', 'REJECTED', 'RESOLVED'].includes(status)) {
    throw new AppError(400, 'ALERT_STATUS_INVALID', 'Unsupported alert review status');
  }
  if (status === 'REJECTED' && !rejectReason?.trim()) {
    throw new AppError(400, 'REJECT_REASON_REQUIRED', 'A rejection reason is required');
  }

  const alert = await withTransaction(async (client) => {
    await assertAdmin(client, req.user.id);
    const result = await client.query(
      `UPDATE disaster_alerts
       SET status = $2,
           reviewed_by = $3,
           reject_reason = $4
       WHERE id = $1 AND status IN ('PENDING', 'VERIFIED')
       RETURNING id, status, reviewed_by, reject_reason, updated_at`,
      [
        req.validated.params.alertId,
        status,
        req.user.id,
        status === 'REJECTED' ? rejectReason : null,
      ]
    );
    if (!result.rows[0]) {
      throw new AppError(404, 'ALERT_NOT_REVIEWABLE', 'Alert was not found or is no longer reviewable');
    }
    return result.rows[0];
  });
  res.json({ alert });
}

export async function changeUserRole(req, res) {
  const { userId } = req.validated.params;
  const { role } = req.validated.body;
  if (!assignableRoles.has(role)) {
    throw new AppError(400, 'ROLE_INVALID', 'Role must be USER, VOLUNTEER, or RESCUE');
  }
  if (req.user.id === userId) {
    throw new AppError(403, 'SELF_ROLE_CHANGE', 'Administrators cannot change their own role');
  }

  const user = await withTransaction(async (client) => {
    await assertAdmin(client, req.user.id);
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
  res.json({ user });
}

export async function listFeedback(req, res) {
  const { limit, offset } = req.validated.query;
  await assertAdmin(pool, req.user.id);
  const result = await pool.query(
    `SELECT id, user_id, subject, message, status, created_at, updated_at
     FROM system_feedbacks
     ORDER BY created_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
  res.json({ feedback: result.rows });
}

export async function updateFeedback(req, res) {
  const { status } = req.validated.body;
  if (!['REVIEWED', 'CLOSED'].includes(status)) {
    throw new AppError(400, 'FEEDBACK_STATUS_INVALID', 'Unsupported feedback status');
  }

  const feedback = await withTransaction(async (client) => {
    await assertAdmin(client, req.user.id);
    const result = await client.query(
      `UPDATE system_feedbacks
       SET status = $2
       WHERE id = $1
       RETURNING id, status, updated_at`,
      [req.validated.params.feedbackId, status]
    );
    if (!result.rows[0]) {
      throw new AppError(404, 'FEEDBACK_NOT_FOUND', 'Feedback was not found');
    }
    return result.rows[0];
  });
  res.json({ feedback });
}
