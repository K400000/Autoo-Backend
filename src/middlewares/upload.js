import multer from 'multer';
import { AppError } from '../utils/AppError.js';

const imageMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const documentMimeTypes = new Set([
  ...imageMimeTypes,
  'application/pdf',
]);

function createUpload(mimeTypes, maxFileSize) {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxFileSize,
      files: 5,
    },
    fileFilter(req, file, callback) {
      if (!mimeTypes.has(file.mimetype)) {
        return callback(
          new AppError(400, 'FILE_TYPE_INVALID', 'File type is not allowed')
        );
      }
      return callback(null, true);
    },
  });
}

export const uploadEvidenceImages = createUpload(imageMimeTypes, 5 * 1024 * 1024);
export const uploadIdentityDocuments = createUpload(
  documentMimeTypes,
  10 * 1024 * 1024
);

function hasValidSignature(file) {
  const buffer = file.buffer;
  if (file.mimetype === 'image/jpeg') {
    return buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;
  }
  if (file.mimetype === 'image/png') {
    return buffer.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    );
  }
  if (file.mimetype === 'image/webp') {
    return (
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    );
  }
  if (file.mimetype === 'application/pdf') {
    return buffer.toString('ascii', 0, 5) === '%PDF-';
  }
  return false;
}

export function validateUploadedFileSignatures(req, res, next) {
  const uploadedFiles = Array.isArray(req.files)
    ? req.files
    : Object.values(req.files || {}).flat();
  const files = [...uploadedFiles, ...(req.file ? [req.file] : [])];

  const invalidFile = files.find((file) => !hasValidSignature(file));
  if (invalidFile) {
    return next(
      new AppError(400, 'FILE_CONTENT_INVALID', 'File content does not match its type')
    );
  }
  return next();
}