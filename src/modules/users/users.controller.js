import { randomUUID } from 'node:crypto';
import bcrypt from 'bcrypt';
import {
  removePrivateFiles,
  uploadPrivateFile,
} from '../../integrations/storage.client.js';
import { AppError } from '../../utils/AppError.js';
import { hashPassword } from '../../utils/password.js';
import { hashToken } from '../../utils/tokens.js';
import {
  changeUserPassword,
  changeUserPin,
  findLatestVolunteerApplication,
  findUserProfileById,
  insertFeedback,
  insertVolunteerApplication,
  softDeleteUserAccount,
  updateUserProfileById,
} from './users.repository.js';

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
  const profile = await findUserProfileById(req.user.id);
  if (!profile) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User was not found');
  }
  res.json({ profile });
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

  const profile = await updateUserProfileById(req.user.id, assignments, values);
  if (!profile) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User was not found');
  }
  res.json({ profile });
}

export async function updatePassword(req, res) {
  const { currentPassword, newPassword, currentRefreshToken } = req.validated.body;
  if (typeof currentRefreshToken !== 'string' || currentRefreshToken.length < 32) {
    throw new AppError(400, 'REFRESH_TOKEN_REQUIRED', 'Current refresh token is required');
  }

  const newPasswordHash = await hashPassword(newPassword);
  const result = await changeUserPassword({
    userId: req.user.id,
    currentPassword,
    newPasswordHash,
    currentRefreshTokenHash: hashToken(currentRefreshToken),
  });
  res.json(result);
}

export async function updatePin(req, res) {
  const { currentPin, newPin } = req.validated.body;
  if (!/^\d{4,6}$/.test(newPin)) {
    throw new AppError(400, 'PIN_INVALID', 'PIN must contain 4 to 6 digits');
  }

  const newPinHash = await bcrypt.hash(newPin, 12);
  const outcome = await changeUserPin({
    userId: req.user.id,
    currentPin,
    newPinHash,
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
    const application = await insertVolunteerApplication(req.user.id, documentPaths);
    if (!application) {
      throw new AppError(403, 'APPLICATION_NOT_ALLOWED', 'User cannot submit this application');
    }
    res.status(201).json({ application });
  } catch (error) {
    await removePrivateFiles(documentBucket, Object.values(documentPaths));
    if (error.code === '23505') {
      throw new AppError(409, 'APPLICATION_PENDING', 'A pending application already exists');
    }
    throw error;
  }
}

export async function getVolunteerApplication(req, res) {
  const application = await findLatestVolunteerApplication(req.user.id);
  res.json({ application });
}

export async function createFeedback(req, res) {
  const { subject, message } = req.validated.body;
  const feedback = await insertFeedback({
    userId: req.user.id,
    subject,
    message,
  });
  if (!feedback) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User was not found');
  }
  res.status(201).json({ feedback });
}

export async function deleteAccount(req, res) {
  await softDeleteUserAccount({
    userId: req.user.id,
    password: req.validated.body.password,
  });
  res.json({ deleted: true });
}
