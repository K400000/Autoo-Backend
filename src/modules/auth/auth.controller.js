import { randomInt } from 'node:crypto';
import bcrypt from 'bcrypt';
import { AppError } from '../../utils/AppError.js';
import { hashPassword } from '../../utils/password.js';
import { createStepUpToken, hashToken } from '../../utils/tokens.js';
import {
  authenticateUserWithPassword,
  findActiveUserByIdentifier,
  insertPasswordResetCode,
  insertUserAccount,
  markPasswordResetUsed,
  resetPasswordWithCode,
  revokeRefreshTokenByHash,
  rotateRefreshToken,
  verifyUserPinInDb,
} from './auth.repository.js';

export async function register(req, res) {
  const input = req.validated.body;
  if (!/^\d{4,6}$/.test(input.pin)) {
    throw new AppError(400, 'PIN_INVALID', 'PIN must contain 4 to 6 digits');
  }

  const passwordHash = await hashPassword(input.password);
  const pinHash = await bcrypt.hash(input.pin, 12);
  const user = await insertUserAccount(input, passwordHash, pinHash);
  res.status(201).json({ user });
}

export async function login(req, res) {
  const outcome = await authenticateUserWithPassword(req.validated.body);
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
  const outcome = await rotateRefreshToken(tokenHash);
  if (outcome.failure) {
    throw new AppError(401, 'REFRESH_INVALID', 'Refresh token is invalid or expired');
  }
  delete outcome.refreshTokenId;
  res.json(outcome);
}

export async function logout(req, res) {
  await revokeRefreshTokenByHash(hashToken(req.validated.body.refreshToken));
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

  const user = await findActiveUserByIdentifier(req.validated.body.identifier);
  if (!user) {
    res.status(202).json({ accepted: true });
    return;
  }

  const code = String(randomInt(100000, 1000000));
  const resetId = await insertPasswordResetCode({
    userId: user.id,
    codeHash: hashToken(code),
  });

  try {
    await deliverCode({ email: user.email, phone: user.phone_num, code });
  } catch (error) {
    await markPasswordResetUsed(resetId);
    throw error;
  }
  res.status(202).json({ accepted: true });
}

export async function completePasswordReset(req, res) {
  const { identifier, code, newPassword } = req.validated.body;
  const newPasswordHash = await hashPassword(newPassword);
  const ok = await resetPasswordWithCode({
    identifier,
    codeHash: hashToken(code),
    newPasswordHash,
  });

  if (!ok) {
    throw new AppError(400, 'RESET_INVALID', 'Reset code is invalid or expired');
  }
  res.json({ reset: true });
}

export async function verifyUserPin(req, res) {
  const userId = req.user.id;
  const outcome = await verifyUserPinInDb({
    userId,
    pin: req.validated.body.pin,
  });

  if (outcome.failure === 'LOCKED') {
    throw new AppError(429, 'PIN_LOCKED', 'PIN is temporarily locked');
  }
  if (outcome.failure) {
    throw new AppError(401, 'PIN_INVALID', 'PIN is incorrect');
  }
  res.json({ stepUpToken: createStepUpToken(userId, 'sos:create') });
}
