import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import pool, { withTransaction } from '../../config/db.js';
import {
  createPrivateFileUrl,
  removePrivateFiles,
  uploadPrivateFile,
} from '../../integrations/storage.client.js';
import { AppError } from '../../utils/AppError.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';
import { hashToken } from '../../utils/tokens.js';

const documentBucket =
  process.env.SUPABASE_DOCUMENT_BUCKET ||
  process.env.SUPABASE_BUCKET ||
  'volunteer-documents';
const profileFields = new Set([
  'full_name',
  'nickname',
  'username',
  'email',
  'phone_num',
  'birthdate',
]);
const applicationDocuments = [
  'id_card_path',
  'house_reg_path',
  'portrait_path',
  'education_cert_path',
  'medical_cert_path',
];

export async function getOwnProfile(userId) {
  const result = await pool.query(
    `SELECT id, full_name, nickname, username, email, phone_num, birthdate,
            role, (pin_hash IS NOT NULL) AS has_pin, created_at
     FROM users
     WHERE id = $1 AND deleted_at IS NULL`,
    [userId]
  );
  if (!result.rows[0]) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User was not found');
  }
  return result.rows[0];
}

export async function updateOwnProfile(userId, changes) {
  const entries = Object.entries(changes);
  if (
    entries.length === 0 ||
    entries.some(([field]) => !profileFields.has(field))
  ) {
    throw new AppError(400, 'PROFILE_FIELDS_INVALID', 'Profile fields are invalid');
  }

  const values = [userId];
  const assignments = entries.map(([field, value]) => {
    values.push(field === 'email' ? String(value).trim().toLowerCase() : value);
    return `${field} = $${values.length}`;
  });

  try {
    const result = await pool.query(
      `UPDATE users
       SET ${assignments.join(', ')}
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING id, full_name, nickname, username, email, phone_num,
                 birthdate, role`,
      values
    );
    if (!result.rows[0]) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User was not found');
    }
    return result.rows[0];
  } catch (error) {
    if (error.code === '23505') {
      throw new AppError(409, 'PROFILE_CONFLICT', 'Email, username, or phone is already used');
    }
    throw error;
  }
}

export async function changeOwnPassword({
  userId,
  currentPassword,
  newPassword,
  currentRefreshToken,
}) {
  if (typeof currentRefreshToken !== 'string' || currentRefreshToken.length < 32) {
    throw new AppError(400, 'REFRESH_TOKEN_REQUIRED', 'Current refresh token is required');
  }
  const newPasswordHash = await hashPassword(newPassword);
  return withTransaction(async (client) => {
    const result = await client.query(
      `SELECT password_hash FROM users
       WHERE id = $1 AND deleted_at IS NULL
       FOR UPDATE`,
      [userId]
    );
    const user = result.rows[0];
    if (!user || !(await verifyPassword(currentPassword, user.password_hash))) {
      throw new AppError(400, 'CURRENT_PASSWORD_INVALID', 'Current password is incorrect');
    }

    await client.query(
      `UPDATE users
       SET password_hash = $2, failed_attempts = 0, locked_until = NULL
       WHERE id = $1`,
      [userId, newPasswordHash]
    );
    await client.query(
      `UPDATE refresh_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE user_id = $1 AND token_hash <> $2`,
      [userId, hashToken(currentRefreshToken)]
    );
    return { changed: true };
  });
}

export async function changeOwnPin({ userId, currentPin, newPin }) {
  if (!/^\d{4,6}$/.test(newPin)) {
    throw new AppError(400, 'PIN_INVALID', 'PIN must contain 4 to 6 digits');
  }
  const newPinHash = await bcrypt.hash(newPin, 12);

  const outcome = await withTransaction(async (client) => {
    const result = await client.query(
      `SELECT pin_hash, pin_failed_attempts, pin_locked_until FROM users
       WHERE id = $1 AND deleted_at IS NULL
       FOR UPDATE`,
      [userId]
    );
    const user = result.rows[0];
    if (!user || !user.pin_hash) {
      return { failure: 'INVALID' };
    }
    if (user.pin_locked_until && new Date(user.pin_locked_until) > new Date()) {
      return { failure: 'LOCKED' };
    }
    if (user.pin_locked_until) {
      await client.query(
        `UPDATE users
         SET pin_failed_attempts = 0, pin_locked_until = NULL
         WHERE id = $1`,
        [userId]
      );
      user.pin_failed_attempts = 0;
      user.pin_locked_until = null;
    }
    if (!(await verifyPassword(currentPin, user.pin_hash))) {
      const attempts = user.pin_failed_attempts + 1;
      const lockedUntil =
        attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null;
      await client.query(
        `UPDATE users
         SET pin_failed_attempts = $2, pin_locked_until = $3
         WHERE id = $1`,
        [userId, attempts, lockedUntil]
      );
      return { failure: 'INVALID' };
    }

    await client.query(
      `UPDATE users
       SET pin_hash = $2, pin_failed_attempts = 0, pin_locked_until = NULL
       WHERE id = $1`,
      [userId, newPinHash]
    );
    return { changed: true };
  });

  if (outcome.failure === 'LOCKED') {
    throw new AppError(429, 'PIN_LOCKED', 'PIN is temporarily locked');
  }
  if (outcome.failure) {
    throw new AppError(400, 'CURRENT_PIN_INVALID', 'Current PIN is incorrect');
  }
  return outcome;
}

async function uploadApplicationDocuments(userId, files) {
  const paths = [];
  try {
    for (const name of applicationDocuments) {
      const file = Array.isArray(files[name]) ? files[name][0] : files[name];
      if (!file || !Buffer.isBuffer(file.buffer)) {
        throw new AppError(400, 'DOCUMENT_REQUIRED', `Missing document: ${name}`);
      }

      const extension = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
        'application/pdf': 'pdf',
      }[file.mimetype];
      if (!extension) {
        throw new AppError(400, 'DOCUMENT_TYPE_INVALID', 'Document type is not allowed');
      }

      const path = `applications/${userId}/${randomUUID()}.${extension}`;
      await uploadPrivateFile({
        bucket: documentBucket,
        path,
        file: file.buffer,
        contentType: file.mimetype,
      });
      paths.push(path);
    }
    return Object.fromEntries(
      applicationDocuments.map((field, index) => [field, paths[index]])
    );
  } catch (error) {
    if (paths.length > 0) {
      await removePrivateFiles(documentBucket, paths);
    }
    throw error;
  }
}

export async function submitVolunteerApplication(userId, files) {
  const documentPaths = await uploadApplicationDocuments(userId, files);
  try {
    const result = await pool.query(
      `INSERT INTO role_applications
         (user_id, id_card_path, house_reg_path, portrait_path,
          education_cert_path, medical_cert_path)
       SELECT id, $2, $3, $4, $5, $6
       FROM users
       WHERE id = $1 AND deleted_at IS NULL AND role = 'USER'
       RETURNING id, status, created_at`,
      [
        userId,
        documentPaths.id_card_path,
        documentPaths.house_reg_path,
        documentPaths.portrait_path,
        documentPaths.education_cert_path,
        documentPaths.medical_cert_path,
      ]
    );
    if (!result.rows[0]) {
      throw new AppError(403, 'APPLICATION_NOT_ALLOWED', 'User cannot submit this application');
    }
    return result.rows[0];
  } catch (error) {
    await removePrivateFiles(documentBucket, Object.values(documentPaths));
    if (error.code === '23505') {
      throw new AppError(409, 'APPLICATION_PENDING', 'A pending application already exists');
    }
    throw error;
  }
}

export async function reviewVolunteerApplication({
  applicationId,
  reviewerId,
  status,
  rejectReason,
}) {
  if (!['APPROVED', 'REJECTED'].includes(status)) {
    throw new AppError(400, 'REVIEW_STATUS_INVALID', 'Review status must be APPROVED or REJECTED');
  }
  if (status === 'REJECTED' && !rejectReason?.trim()) {
    throw new AppError(400, 'REJECT_REASON_REQUIRED', 'A rejection reason is required');
  }

  return withTransaction(async (client) => {
    const reviewer = await client.query(
      `SELECT id FROM users
       WHERE id = $1 AND role = 'ADMIN' AND deleted_at IS NULL`,
      [reviewerId]
    );
    if (!reviewer.rows[0]) {
      throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required');
    }

    const application = await client.query(
      `UPDATE role_applications
       SET status = $2, reviewed_by = $3, reject_reason = $4, reviewed_at = NOW()
       WHERE id = $1 AND status = 'PENDING'
       RETURNING id, user_id, status, reject_reason, reviewed_at`,
      [applicationId, status, reviewerId, status === 'REJECTED' ? rejectReason : null]
    );
    const reviewed = application.rows[0];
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

export async function submitFeedback(userId, { subject, message }) {
  const result = await pool.query(
    `INSERT INTO system_feedbacks (user_id, subject, message)
     SELECT id, $2, $3 FROM users
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING id, subject, status, created_at`,
    [userId, subject, message]
  );
  if (!result.rows[0]) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User was not found');
  }
  return result.rows[0];
}

export async function softDeleteOwnAccount({ userId, password }) {
  return withTransaction(async (client) => {
    const result = await client.query(
      `SELECT password_hash FROM users
       WHERE id = $1 AND deleted_at IS NULL
       FOR UPDATE`,
      [userId]
    );
    const user = result.rows[0];
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      throw new AppError(400, 'PASSWORD_INVALID', 'Password is incorrect');
    }

    const activeSos = await client.query(
      `SELECT 1 FROM sos_requests
       WHERE requester_id = $1 AND status IN ('PENDING', 'INVESTIGATING')
       LIMIT 1`,
      [userId]
    );
    if (activeSos.rows[0]) {
      throw new AppError(409, 'ACTIVE_SOS_EXISTS', 'Resolve or cancel active SOS requests first');
    }

    await client.query(
      'UPDATE users SET deleted_at = NOW() WHERE id = $1',
      [userId]
    );
    await client.query(
      `UPDATE refresh_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE user_id = $1`,
      [userId]
    );
    return { deleted: true };
  });
}

export async function getVolunteerApplicationDocumentUrls({
  applicationId,
  adminId,
}) {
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
  const application = result.rows[0];
  if (!application) {
    throw new AppError(404, 'APPLICATION_NOT_FOUND', 'Volunteer application was not found');
  }

  return Promise.all(
    applicationDocuments.map(async (field) => ({
      field,
      url: await createPrivateFileUrl({
        bucket: documentBucket,
        path: application[field],
        expiresIn: 300,
      }),
    }))
  );
}

export async function getOwnVolunteerApplication(userId) {
  const result = await pool.query(
    `SELECT id, status, reject_reason, created_at, reviewed_at
     FROM role_applications
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId]
  );
  return result.rows[0] || null;
}
