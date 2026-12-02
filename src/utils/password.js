import bcrypt from 'bcrypt';

const bcryptRounds = 12;

export async function hashPassword(password) {
  validatePassword(password);
  return bcrypt.hash(password, bcryptRounds);
}

export async function verifyPassword(password, passwordHash) {
  if (typeof password !== 'string' || typeof passwordHash !== 'string') {
    return false;
  }
  return bcrypt.compare(password, passwordHash);
}

export function validatePassword(password) {
  if (
    typeof password !== 'string' ||
    password.length < 8 ||
    password.length > 128 ||
    password.trim().length === 0
  ) {
    throw new RangeError('Password must contain 8 to 128 characters');
  }
}