import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';

function getSecret(name) {
  const secret = process.env[name];
  if (!secret) {
    throw new Error(`${name} is required`);
  }
  if (Buffer.byteLength(secret) < 32) {
    throw new Error(`${name} must contain at least 32 bytes`);
  }
  return secret;
}

export function createAccessToken(user) {
  return jwt.sign(
    { role: user.role },
    getSecret('ACCESS_TOKEN_SECRET'),
    {
      subject: user.id,
      expiresIn: '15m',
      issuer: 'autoo-api',
      audience: 'autoo-client',
    }
  );
}

export function verifyAccessToken(token) {
  return jwt.verify(token, getSecret('ACCESS_TOKEN_SECRET'), {
    issuer: 'autoo-api',
    audience: 'autoo-client',
  });
}

export function createStepUpToken(userId, scope) {
  return jwt.sign(
    { scope },
    getSecret('STEP_UP_TOKEN_SECRET'),
    {
      subject: userId,
      expiresIn: '5m',
      issuer: 'autoo-api',
      audience: 'autoo-client',
    }
  );
}

export function verifyStepUpToken(token) {
  return jwt.verify(token, getSecret('STEP_UP_TOKEN_SECRET'), {
    issuer: 'autoo-api',
    audience: 'autoo-client',
  });
}

export function createRefreshToken() {
  return randomBytes(64).toString('base64url');
}

export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}