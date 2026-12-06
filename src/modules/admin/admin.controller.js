import { createPrivateFileUrl } from '../../integrations/storage.client.js';
import { AppError } from '../../utils/AppError.js';
import {
  findAllFeedback,
  findPendingVolunteerApplications,
  findVolunteerApplicationDocuments,
  reviewAlertByAdmin,
  reviewVolunteerApplication,
  updateFeedbackStatus,
  updateUserRoleByAdmin,
} from './admin.repository.js';

const assignableRoles = new Set(['USER', 'VOLUNTEER', 'RESCUE']);
const applicationDocuments = [
  'id_card_path',
  'house_reg_path',
  'portrait_path',
  'education_cert_path',
  'medical_cert_path',
];

export async function listVolunteerApplications(req, res) {
  const { limit, offset } = req.validated.query;
  const applications = await findPendingVolunteerApplications({
    adminId: req.user.id,
    limit,
    offset,
  });
  res.json({ applications });
}

export async function getVolunteerApplicationDocuments(req, res) {
  const application = await findVolunteerApplicationDocuments({
    applicationId: req.validated.params.applicationId,
    adminId: req.user.id,
  });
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

  const application = await reviewVolunteerApplication({
    applicationId: req.validated.params.applicationId,
    adminId: req.user.id,
    status,
    rejectReason,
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

  const alert = await reviewAlertByAdmin({
    alertId: req.validated.params.alertId,
    adminId: req.user.id,
    status,
    rejectReason,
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

  const user = await updateUserRoleByAdmin({
    userId,
    adminId: req.user.id,
    role,
  });
  res.json({ user });
}

export async function listFeedback(req, res) {
  const { limit, offset } = req.validated.query;
  const feedback = await findAllFeedback({
    adminId: req.user.id,
    limit,
    offset,
  });
  res.json({ feedback });
}

export async function updateFeedback(req, res) {
  const { status } = req.validated.body;
  if (!['REVIEWED', 'CLOSED'].includes(status)) {
    throw new AppError(400, 'FEEDBACK_STATUS_INVALID', 'Unsupported feedback status');
  }

  const feedback = await updateFeedbackStatus({
    feedbackId: req.validated.params.feedbackId,
    adminId: req.user.id,
    status,
  });
  res.json({ feedback });
}
