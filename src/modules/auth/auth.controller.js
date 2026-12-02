import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcrypt';
import pool, { withTransaction } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';
import {
  createAccessToken,
  createRefreshToken,
  createStepUpToken,
  hashToken,
} from '../../utils/tokens.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';

const accessLockThreshold = 5;
const lockMinutes = 15;
const refreshDays = 30;
const absoluteSessionDays = 90;
const dummyHashPromise = bcrypt.hash('autoo-invalid-user-password', 12);

function addDays(date, days) {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function toSafeUser(user) {
  return {
    id: user.id,
    full_name: user.full_name,
    nickname: user.nickname,
    username: user.username,
    email: user.email,
    phone_num: user.phone_num,
    birthdate: user.birthdate,
    role: user.role,
  };
}

async function createSession(client, user, familyId = randomUUID(), absoluteExpiry) {
  const rawToken = createRefreshToken();
  const now = new Date();
  const absoluteExpiresAt = absoluteExpiry || addDays(now, absoluteSessionDays);
  const expiresAt = new Date(
    Math.min(addDays(now, refreshDays).getTime(), absoluteExpiresAt.getTime())
  );
  const inserted = await client.query(
    `INSERT INTO refresh_tokens
       (user_id, token_hash, family_id, expires_at, absolute_expires_at)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [user.id, hashToken(rawToken), familyId, expiresAt, absoluteExpiresAt]
  );

  return {
    accessToken: createAccessToken(user),
    refreshToken: rawToken,
    refreshTokenId: inserted.rows[0].id,
    expiresAt,
  };
}

export async function register(req, res) {
  const input = req.validated.body;
  if (!/^\d{4,6}$/.test(input.pin)) {
    throw new AppError(400, 'PIN_INVALID', 'PIN must contain 4 to 6 digits');
  }
  const passwordHash = await hashPassword(input.password);
  const pinHash = await bcrypt.hash(input.pin, 12);

  try {
    const user = await withTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO users
           (full_name, nickname, username, email, phone_num, birthdate,
            password_hash, pin_hash)
         VALUES ($1, $2, $3, LOWER($4), $5, $6, $7, $8)
         RETURNING id, full_name, nickname, username, email, phone_num,
                   birthdate, role`,
        [
          input.full_name,
          input.nickname,
          input.username,
          input.email,
          input.phone_num,
          input.birthdate,
          passwordHash,
          pinHash,
        ]
      );
      return toSafeUser(result.rows[0]);
    });
    res.status(201).json({ user });
  } catch (error) {
    if (error.code === '23505') {
      throw new AppError(409, 'ACCOUNT_EXISTS', 'An account already uses this email, username, or phone');
    }
    throw error;
  }
}

export async function login(req, res) {
  const { email, password } = req.validated.body;
  const outcome = await withTransaction(async (client) => {
    const result = await client.query(
      `SELECT id, full_name, nickname, username, email, phone_num, birthdate,
              role, password_hash, failed_attempts, locked_until
       FROM users
       WHERE LOWER(email) = LOWER($1) AND deleted_at IS NULL
       FOR UPDATE`,
      [email]
    );
    const user = result.rows[0];

    if (!user) {
      await verifyPassword(password, await dummyHashPromise);
      return { failure: 'INVALID_CREDENTIALS' };
    }
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      return { failure: 'ACCOUNT_LOCKED' };
    }
    if (user.locked_until) {
      await client.query(
        'UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = $1',
        [user.id]
      );
      user.failed_attempts = 0;
      user.locked_until = null;
    }

    const validPassword = await verifyPassword(password, user.password_hash);
    if (!validPassword) {
      const failedAttempts = user.failed_attempts + 1;
      const lockedUntil =
        failedAttempts >= accessLockThreshold
          ? new Date(Date.now() + lockMinutes * 60 * 1000)
          : null;
      await client.query(
        `UPDATE users
         SET failed_attempts = $2, locked_until = $3
         WHERE id = $1`,
        [user.id, failedAttempts, lockedUntil]
      );
      return { failure: 'INVALID_CREDENTIALS' };
    }

    await client.query(
      'UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = $1',
      [user.id]
    );
    const session = await createSession(client, user);
    return { user: toSafeUser(user), ...session };
  });

  if (outcome.failure === 'ACCOUNT_LOCKED') {
    throw new AppError(429, 'ACCOUNT_LOCKED', 'Account is temporarily locked');
  }
  if (outcome.failure) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  }
  res.json(outcome);
}

export async function refresh(req, res) {
  const tokenHash = hashToken(req.validated.body.refreshToken);
  const outcome = await withTransaction(async (client) => {
    const tokenResult = await client.query(
      `SELECT id, user_id, family_id, expires_at, absolute_expires_at, revoked_at
       FROM refresh_tokens
       WHERE token_hash = $1
       FOR UPDATE`,
      [tokenHash]
    );
    const current = tokenResult.rows[0];
    if (!current) return { failure: 'INVALID' };

    if (current.revoked_at) {
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, NOW())
         WHERE family_id = $1`,
        [current.family_id]
      );
      return { failure: 'REUSED' };
    }

    const now = new Date();
    if (
      new Date(current.expires_at) <= now ||
      new Date(current.absolute_expires_at) <= now
    ) {
      await client.query(
        'UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1',
        [current.id]
      );
      return { failure: 'EXPIRED' };
    }

    const userResult = await client.query(
      `SELECT id, full_name, nickname, username, email, phone_num, birthdate, role
       FROM users
       WHERE id = $1 AND deleted_at IS NULL`,
      [current.user_id]
    );
    const user = userResult.rows[0];
    if (!user) {
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, NOW())
         WHERE family_id = $1`,
        [current.family_id]
      );
      return { failure: 'INVALID' };
    }

    const session = await createSession(
      client,
      user,
      current.family_id,
      new Date(current.absolute_expires_at)
    );
    await client.query(
      `UPDATE refresh_tokens
       SET revoked_at = NOW(), replaced_by = $2
       WHERE id = $1`,
      [current.id, session.refreshTokenId]
    );
    return { user: toSafeUser(user), ...session };
  });

  if (outcome.failure) {
    throw new AppError(401, 'REFRESH_INVALID', 'Refresh token is invalid or expired');
  }
  delete outcome.refreshTokenId;
  res.json(outcome);
}

export async function logout(req, res) {
  await pool.query(
    `UPDATE refresh_tokens
     SET revoked_at = COALESCE(revoked_at, NOW())
     WHERE token_hash = $1`,
    [hashToken(req.validated.body.refreshToken)]
  );
  res.status(204).end();
}

export async function sendPasswordResetCode(req, res) {
  const deliverCode = req.app.locals.deliverPasswordResetCode;
  if (typeof deliverCode !== 'function') {
    throw new AppError(
      503,
      'RESET_DELIVERY_UNAVAILABLE',
      'Password reset delivery is not configured'
    );
  }

  const { identifier } = req.validated.body;
  const userResult = await pool.query(
    `SELECT id, email, phone_num FROM users
     WHERE (LOWER(email) = LOWER($1) OR phone_num = $1)
       AND deleted_at IS NULL`,
    [identifier]
  );
  const user = userResult.rows[0];
  if (!user) {
    res.status(202).json({ accepted: true });
    return;
  }

  const code = String(randomInt(100000, 1000000));
  const codeHash = hashToken(code);
  const resetResult = await pool.query(
    `INSERT INTO password_resets (user_id, code_hash, expires_at)
     VALUES ($1, $2, NOW() + INTERVAL '10 minutes')
     RETURNING id`,
    [user.id, codeHash]
  );
  try {
    await deliverCode({ email: user.email, phone: user.phone_num, code });
  } catch (error) {
    await pool.query(
      'UPDATE password_resets SET used_at = NOW() WHERE id = $1',
      [resetResult.rows[0].id]
    );
    throw error;
  }
  res.status(202).json({ accepted: true });
}

export async function completePasswordReset(req, res) {
  const { identifier, code, newPassword } = req.validated.body;
  const newPasswordHash = await hashPassword(newPassword);
  const codeHash = hashToken(code);
  const outcome = await withTransaction(async (client) => {
    const result = await client.query(
      `SELECT reset.id, reset.user_id, reset.code_hash, reset.expires_at, reset.attempts
       FROM password_resets AS reset
       JOIN users ON users.id = reset.user_id
       WHERE (LOWER(users.email) = LOWER($1) OR users.phone_num = $1)
         AND users.deleted_at IS NULL
         AND reset.used_at IS NULL
       ORDER BY reset.created_at DESC
       LIMIT 1
       FOR UPDATE OF reset`,
      [identifier]
    );
    const reset = result.rows[0];
    if (!reset) return false;

    const expected = Buffer.from(reset.code_hash, 'hex');
    const supplied = Buffer.from(codeHash, 'hex');
    const matches =
      expected.length === supplied.length &&
      timingSafeEqual(expected, supplied);
    if (
      !matches ||
      reset.attempts >= 5 ||
      new Date(reset.expires_at) <= new Date()
    ) {
      const attempts = reset.attempts + 1;
      await client.query(
        `UPDATE password_resets
         SET attempts = $2,
             used_at = CASE WHEN $2 >= 5 OR expires_at <= NOW()
                            THEN NOW() ELSE used_at END
         WHERE id = $1`,
        [reset.id, attempts]
      );
      return false;
    }

    await client.query(
      `UPDATE password_resets
       SET used_at = COALESCE(used_at, NOW())
       WHERE user_id = $1 AND used_at IS NULL`,
      [reset.user_id]
    );
    await client.query(
      `UPDATE users SET password_hash = $2, failed_attempts = 0, locked_until = NULL
       WHERE id = $1`,
      [reset.user_id, newPasswordHash]
    );
    await client.query(
      `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE user_id = $1`,
      [reset.user_id]
    );
    return true;
  });

  if (!outcome) {
    throw new AppError(400, 'RESET_INVALID', 'Reset code is invalid or expired');
  }
  res.json({ reset: true });
}

export async function verifyUserPin(req, res) {
  const userId = req.user.id;
  const { pin } = req.validated.body;
  const outcome = await withTransaction(async (client) => {
    const result = await client.query(
      `SELECT pin_hash, pin_failed_attempts, pin_locked_until
       FROM users
       WHERE id = $1 AND deleted_at IS NULL
       FOR UPDATE`,
      [userId]
    );
    const user = result.rows[0];
    if (!user || !user.pin_hash) return { failure: 'INVALID' };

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

    const validPin = await verifyPassword(pin, user.pin_hash);
    if (!validPin) {
      const failedAttempts = user.pin_failed_attempts + 1;
      const lockedUntil =
        failedAttempts >= accessLockThreshold
          ? new Date(Date.now() + lockMinutes * 60 * 1000)
          : null;
      await client.query(
        `UPDATE users
         SET pin_failed_attempts = $2, pin_locked_until = $3
         WHERE id = $1`,
        [userId, failedAttempts, lockedUntil]
      );
      return { failure: 'INVALID' };
    }

    await client.query(
      `UPDATE users
       SET pin_failed_attempts = 0, pin_locked_until = NULL
       WHERE id = $1`,
      [userId]
    );
    return { verified: true };
  });

  if (outcome.failure === 'LOCKED') {
    throw new AppError(429, 'PIN_LOCKED', 'PIN is temporarily locked');
  }
  if (outcome.failure) {
    throw new AppError(401, 'PIN_INVALID', 'PIN is incorrect');
  }
  res.json({ stepUpToken: createStepUpToken(userId, 'sos:create') });
}
