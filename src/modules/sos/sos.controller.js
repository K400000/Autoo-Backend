import { AppError } from '../../utils/AppError.js';
import { validateThailandCoordinates } from '../../utils/geo.js';
import {
  acceptSosRequest,
  cancelSosRequest,
  createSosRequest,
  findActiveSosRequests,
  findSosRequestDetailForRescue,
  findSosRequestsByRequester,
  resolveSosRequest,
} from './sos.repository.js';

export async function createRequest(req, res) {
  const { hazardTypeCode, description, lat, lng } = req.validated.body;
  const coordinates = validateThailandCoordinates(lat, lng);

  const request = await createSosRequest({
    requesterId: req.user.id,
    hazardTypeCode,
    description,
    longitude: coordinates.longitude,
    latitude: coordinates.latitude,
  });

  res.status(201).json({ request });
}

export async function listRequests(req, res) {
  const { limit, offset } = req.validated.query;
  const requests = await findActiveSosRequests({ limit, offset });
  res.json({ requests });
}

export async function listMyRequests(req, res) {
  const { limit, offset } = req.validated.query;
  const requests = await findSosRequestsByRequester({
    requesterId: req.user.id,
    limit,
    offset,
  });
  res.json({ requests });
}

export async function cancelRequest(req, res) {
  const request = await cancelSosRequest({
    requestId: req.validated.params.requestId,
    requesterId: req.user.id,
  });
  if (!request) {
    throw new AppError(404, 'SOS_NOT_FOUND', 'Active SOS request was not found');
  }
  res.json({ request });
}

export async function acceptRequest(req, res) {
  const request = await acceptSosRequest({
    requestId: req.validated.params.requestId,
    rescueId: req.user.id,
  });
  if (!request) {
    throw new AppError(409, 'SOS_UNAVAILABLE', 'SOS is unavailable or already accepted');
  }
  res.json({ request });
}

export async function resolveRequest(req, res) {
  const request = await resolveSosRequest({
    requestId: req.validated.params.requestId,
    rescueId: req.user.id,
  });
  if (!request) {
    throw new AppError(409, 'SOS_NOT_OWNED', 'SOS is not assigned to this rescue user');
  }
  res.json({ request });
}

export async function getRequestDetail(req, res) {
  const request = await findSosRequestDetailForRescue({
    requestId: req.validated.params.requestId,
    rescueId: req.user.id,
  });
  if (!request) {
    throw new AppError(404, 'SOS_NOT_ASSIGNED', 'SOS is not assigned to this rescue user');
  }
  res.json({ request });
}
