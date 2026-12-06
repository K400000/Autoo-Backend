import pool, { withTransaction } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';
import { verifyPassword } from '../../utils/password.js';

export async function findUserProfileById(userId) {
  const result = await pool.query(
    `SELECT id, full_name, nickname, username, email, phone_num, birthdate,
            role, (pin_hash IS NOT NULL) AS has_pin, created_at
     FROM users
     WHERE id = $1 AND deleted_at IS NULL`,
    [userId]
  );
  return result.rows[0] || null;
}

export async function updateUserProfileById(userId, assignments, values) {
  try {
    const result = await pool.query(
      `UPDATE users
       SET ${assignments.join(', ')}
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING id, full_name, nickname, username, email, phone_num,
                 birthdate, role`,
      values
    );
    return result.rows[0] || null;
  } catch (error) {
    if (error.code === '23505') {
      throw new AppError(409, 'PROFILE_CONFLICT', 'Email, username, or phone is already used');
    }
    throw error;
  }
}

export async function changeUserPassword({
  userId,
  currentPassword,
  newPasswordHash,
  currentRefreshTokenHash,
}) {
  return withTransaction(async (client) => {
    const userResult = await client.query(
      `SELECT password_hash FROM users
       WHERE id = $1 AND deleted_at IS NULL
       FOR UPDATE`,
      [userId]
    );
    const user = userResult.rows[0];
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
      [userId, currentRefreshTokenHash]
    );
    return { changed: true };
  });
}

export async function changeUserPin({ userId, currentPin, newPinHash }) {
  return withTransaction(async (client) => {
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
}

export async function insertVolunteerApplication(userId, documentPaths) {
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
  return result.rows[0] || null;
}

export async function findLatestVolunteerApplication(userId) {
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

export async function insertFeedback({ userId, subject, message }) {
  const result = await pool.query(
    `INSERT INTO system_feedbacks (user_id, subject, message)
     SELECT id, $2, $3 FROM users
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING id, subject, status, created_at`,
    [userId, subject, message]
  );
  return result.rows[0] || null;
}

export async function softDeleteUserAccount({ userId, password }) {
  await withTransaction(async (client) => {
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
  });
}
