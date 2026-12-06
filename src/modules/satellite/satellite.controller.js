import { findSatelliteObservations } from './satellite.repository.js';

export async function listObservations(req, res) {
  const { source, hazardTypeCode, limit, offset } = req.validated.query;
  const observations = await findSatelliteObservations({
    source,
    hazardTypeCode,
    limit,
    offset,
  });
  res.json({ observations });
}
