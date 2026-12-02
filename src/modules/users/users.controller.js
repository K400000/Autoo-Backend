import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import pool, { withTransaction } from '../../config/db.js';
import {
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

export async function getProfile(req, res) {
  const result = await pool.query(
    `SELECT id, full_name, nickname, username, email, phone_num, birthdate,
            role, (pin_hash IS NOT NULL) AS has_pin, created_at
     FROM users
     WHERE id = $1 AND deleted_at IS NULL`,
    [req.user.id]
  );
  if (!result.rows[0]) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User was not found');
  }
  res.json({ profile: result.rows[0] });
}

export async function updateProfile(req, res) {
  const entries = Object.entries(req.validated.body);
  if (
    entries.length === 0 ||
    entries.some(([field]) => !profileFields.has(field))
  ) {
    throw new AppError(400, 'PROFILE_FIELDS_INVALID', 'Profile fields are invalid');
  }

  const values = [req.user.id];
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
    res.json({ profile: result.rows[0] });
  } catch (error) {
    if (error.code === '23505') {
      throw new AppError(409, 'PROFILE_CONFLICT', 'Email, username, or phone is already used');
    }
    throw error;
  }
}

export async function updatePassword(req, res) {
  const { currentPassword, newPassword, currentRefreshToken } = req.validated.body;
  if (typeof currentRefreshToken !== 'string' || currentRefreshToken.length < 32) {
    throw new AppError(400, 'REFRESH_TOKEN_REQUIRED', 'Current refresh token is required');
  }
  const newPasswordHash = await hashPassword(newPassword);
  const result = await withTransaction(async (client) => {
    const userResult = await client.query(
      `SELECT password_hash FROM users
       WHERE id = $1 AND deleted_at IS NULL
       FOR UPDATE`,
      [req.user.id]
    );
    const user = userResult.rows[0];
    if (!user || !(await verifyPassword(currentPassword, user.password_hash))) {
      throw new AppError(400, 'CURRENT_PASSWORD_INVALID', 'Current password is incorrect');
    }

    await client.query(
      `UPDATE users
       SET password_hash = $2, failed_attempts = 0, locked_until = NULL
       WHERE id = $1`,
      [req.user.id, newPasswordHash]
    );
    await client.query(
      `UPDATE refresh_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE user_id = $1 AND token_hash <> $2`,
      [req.user.id, hashToken(currentRefreshToken)]
    );
    return { changed: true };
  });
  res.json(result);
}

export async function updatePin(req, res) {
  const { currentPin, newPin } = req.validated.body;
  if (!/^\d{4,6}$/.test(newPin)) {
    throw new AppError(400, 'PIN_INVALID', 'PIN must contain 4 to 6 digits');
  }
  const newPinHash = await bcrypt.hash(newPin, 12);

  const outcome = await withTransaction(async (client) => {
    const result = await client.query(
      `SELECT pin_hash, pin_failed_attempts, pin_locked_until FROM users
       WHERE id = $1 AND deleted_at IS NULL
       FOR UPDATE`,
      [req.user.id]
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
        [req.user.id]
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
        [req.user.id, attempts, lockedUntil]
      );
      return { failure: 'INVALID' };
    }

    await client.query(
      `UPDATE users
       SET pin_hash = $2, pin_failed_attempts = 0, pin_locked_until = NULL
       WHERE id = $1`,
      [req.user.id, newPinHash]
    );
    return { changed: true };
  });

  if (outcome.failure === 'LOCKED') {
    throw new AppError(429, 'PIN_LOCKED', 'PIN is temporarily locked');
  }
  if (outcome.failure) {
    throw new AppError(400, 'CURRENT_PIN_INVALID', 'Current PIN is incorrect');
  }
  res.json(outcome);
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

export async function applyForVolunteer(req, res) {
  const documentPaths = await uploadApplicationDocuments(req.user.id, req.files || {});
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
        req.user.id,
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
    res.status(201).json({ application: result.rows[0] });
  } catch (error) {
    await removePrivateFiles(documentBucket, Object.values(documentPaths));
    if (error.code === '23505') {
      throw new AppError(409, 'APPLICATION_PENDING', 'A pending application already exists');
    }
    throw error;
  }
}

export async function getVolunteerApplication(req, res) {
  const result = await pool.query(
    `SELECT id, status, reject_reason, created_at, reviewed_at
     FROM role_applications
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT 1`,
    [req.user.id]
  );
  res.json({ application: result.rows[0] || null });
}

export async function createFeedback(req, res) {
  const { subject, message } = req.validated.body;
  const result = await pool.query(
    `INSERT INTO system_feedbacks (user_id, subject, message)
     SELECT id, $2, $3 FROM users
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING id, subject, status, created_at`,
    [req.user.id, subject, message]
  );
  if (!result.rows[0]) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User was not found');
  }
  res.status(201).json({ feedback: result.rows[0] });
}

export async function deleteAccount(req, res) {
  const { password } = req.validated.body;
  await withTransaction(async (client) => {
    const result = await client.query(
      `SELECT password_hash FROM users
       WHERE id = $1 AND deleted_at IS NULL
       FOR UPDATE`,
      [req.user.id]
    );
    const user = result.rows[0];
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      throw new AppError(400, 'PASSWORD_INVALID', 'Password is incorrect');
    }

    const activeSos = await client.query(
      `SELECT 1 FROM sos_requests
       WHERE requester_id = $1 AND status IN ('PENDING', 'INVESTIGATING')
       LIMIT 1`,
      [req.user.id]
    );
    if (activeSos.rows[0]) {
      throw new AppError(409, 'ACTIVE_SOS_EXISTS', 'Resolve or cancel active SOS requests first');
    }

    await client.query(
      'UPDATE users SET deleted_at = NOW() WHERE id = $1',
      [req.user.id]
    );
    await client.query(
      `UPDATE refresh_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE user_id = $1`,
      [req.user.id]
    );
  });
  res.json({ deleted: true });
}
